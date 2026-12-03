import { ENV } from "./env.server";
import { getGalleryDb } from "./gallery-db.server";
import type { Readable } from "node:stream";
import { isBrowserExcluded } from "./activity-preferences.server";

type DownloadKind = "photo" | "video" | "photos" | "videos" | "all" | "social";
type DownloadDetails = { galleryId: string; kind: DownloadKind; label: string; itemCount: number };

function location(request: Request) {
  if (!ENV.TRUST_PROXY) return { country: null, city: null };
  const country = request.headers.get("CF-IPCountry")?.toUpperCase() || "";
  const city = request.headers.get("CF-IPCity")?.trim();
  return {
    country: /^[A-Z]{2}$/.test(country) && !["XX", "T1"].includes(country) ? country : null,
    city: city && city.length <= 100 && /^[\p{L}\p{M}\p{N} .,'’()-]+$/u.test(city) ? city : null,
  };
}

function record(request: Request, galleryId: string, kind: DownloadKind | "visit", label: string | null, itemCount: number | null) {
  try {
    if (isBrowserExcluded(request)) return undefined;
    const { country, city } = location(request);
    return getGalleryDb().prepare(`INSERT INTO gallery_activity
      (gallery_id, kind, label, item_count, occurred_at, status, country, city)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(galleryId, kind, label, itemCount, Date.now(), kind === "visit" ? "viewed" : "started", country, city).lastInsertRowid;
  } catch {
    console.warn("Impossible d'enregistrer l'activité de la galerie.");
    return undefined;
  }
}

export function recordGalleryVisit(request: Request, galleryId: string) {
  if (request.method !== "GET" || /prefetch/i.test(request.headers.get("Sec-Purpose") || request.headers.get("Purpose") || "")) return;
  record(request, galleryId, "visit", null, null);
}

// Track actual consumption of the response body, preserving streaming and backpressure.
export function trackGalleryDownload(request: Request, source: Readable, details: DownloadDetails, expectedBytes?: number): ReadableStream<Uint8Array> {
  const id = record(request, details.galleryId, details.kind, details.label, details.itemCount);
  const iterator = source[Symbol.asyncIterator]();
  let bytes = 0;
  let finished = false;
  let cancelled = false;
  const finish = (status: "completed" | "interrupted") => {
    if (finished) return;
    finished = true;
    request.signal.removeEventListener("abort", abort);
    if (id === undefined) return;
    try {
      getGalleryDb().prepare("UPDATE gallery_activity SET status = ?, bytes = ?, finished_at = ? WHERE id = ? AND gallery_id = ?")
        .run(status, bytes, Date.now(), id, details.galleryId);
    } catch {
      console.warn("Impossible d'enregistrer la fin du téléchargement.");
    }
  };
  const abort = () => { finish("interrupted"); source.destroy(); };
  request.signal.addEventListener("abort", abort, { once: true });
  if (request.signal.aborted) abort();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const result = await iterator.next();
        if (cancelled) return;
        if (result.done) {
          finish(request.signal.aborted || (expectedBytes !== undefined && bytes !== expectedBytes) ? "interrupted" : "completed");
          controller.close();
        } else {
          bytes += result.value.byteLength;
          controller.enqueue(result.value);
        }
      } catch (error) {
        finish("interrupted");
        if (!cancelled) controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      finish("interrupted");
      source.destroy();
      await iterator.return?.().catch(() => undefined);
    },
  }, { highWaterMark: 0 });
}

export interface GalleryActivitySummary {
  visits: number; downloads: number; completed: number; interrupted: number; started: number; historical: number;
  lastDownload: number | null; lastVisit: number | null; bytes: number; deliveredFiles: number;
}

export const emptyActivitySummary: GalleryActivitySummary = { visits: 0, downloads: 0, completed: 0, interrupted: 0, started: 0, historical: 0, lastDownload: null, lastVisit: null, bytes: 0, deliveredFiles: 0 };

export function getGalleryActivitySummaries(): Record<string, GalleryActivitySummary> {
  const rows = getGalleryDb().prepare(`SELECT gallery_id,
    SUM(kind = 'visit') AS visits, SUM(kind != 'visit') AS downloads,
    SUM(status = 'completed') AS completed, SUM(status = 'interrupted') AS interrupted,
    SUM(status = 'started') AS started, SUM(status = 'historical' AND kind != 'visit') AS historical,
    MAX(CASE WHEN kind != 'visit' THEN occurred_at END) AS lastDownload,
    MAX(CASE WHEN kind = 'visit' THEN occurred_at END) AS lastVisit,
    COALESCE(SUM(CASE WHEN status = 'completed' THEN item_count ELSE 0 END), 0) AS deliveredFiles,
    COALESCE(SUM(bytes), 0) AS bytes
    FROM gallery_activity GROUP BY gallery_id`).all() as unknown as (GalleryActivitySummary & { gallery_id: string })[];
  return Object.fromEntries(rows.map(({ gallery_id, ...summary }) => [gallery_id, summary]));
}

export interface GalleryActivityEvent {
  id: number; kind: DownloadKind | "visit" | "original"; label: string | null; item_count: number | null;
  occurred_at: number | null; finished_at: number | null; bytes: number | null;
  status: "viewed" | "started" | "completed" | "interrupted" | "historical"; country: string | null; city: string | null;
}

export function getGalleryActivity(galleryId: string, offset: number, limit = 50) {
  const db = getGalleryDb();
  const events = db.prepare(`SELECT id, kind, label, item_count, occurred_at, finished_at, bytes, status, country, city
    FROM gallery_activity WHERE gallery_id = ? ORDER BY occurred_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(galleryId, limit, offset) as unknown as GalleryActivityEvent[];
  const total = (db.prepare("SELECT COUNT(*) AS total FROM gallery_activity WHERE gallery_id = ?").get(galleryId) as { total: number }).total;
  const breakdown = db.prepare("SELECT kind, COUNT(*) AS count FROM gallery_activity WHERE gallery_id = ? GROUP BY kind")
    .all(galleryId) as unknown as { kind: GalleryActivityEvent["kind"]; count: number }[];
  const locations = db.prepare(`SELECT country, city, SUM(kind = 'visit') AS visits, SUM(kind != 'visit') AS downloads
    FROM gallery_activity WHERE gallery_id = ? AND (country IS NOT NULL OR city IS NOT NULL)
    GROUP BY country, city ORDER BY downloads DESC, visits DESC LIMIT 20`).all(galleryId) as unknown as { country: string | null; city: string | null; visits: number; downloads: number }[];
  return { events, total, breakdown, locations };
}

export function getRecentlyViewedGalleries(limit = 5) {
  return getGalleryDb().prepare(`SELECT g.id, g.title, MAX(a.occurred_at) AS lastVisit
    FROM gallery_activity a JOIN galleries g ON g.id = a.gallery_id
    WHERE a.kind = 'visit' AND a.occurred_at IS NOT NULL GROUP BY g.id, g.title
    ORDER BY lastVisit DESC LIMIT ?`).all(limit) as unknown as { id: string; title: string; lastVisit: number }[];
}
