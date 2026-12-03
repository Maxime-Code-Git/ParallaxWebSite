import { randomUUID } from "node:crypto";
import { getGalleryDb } from "./gallery-db.server";
import { getGalleryMediaList } from "./gallery.server";
import { getSocialGallery } from "./gallery-social.server";
import { ClientToolsError, type ClientReview, type ReviewDecision, type ReviewKind } from "./gallery-client-tools.shared";

export function galleryPhotoIds(galleryId: string): string[] {
  return (getGalleryDb().prepare("SELECT id FROM gallery_media WHERE gallery_id=? AND media_type='photo' AND is_ready=1 ORDER BY sort_order,id")
    .all(galleryId) as { id: string }[]).map(row => row.id);
}

export function selectedPhotos(galleryId: string, rawIds: string) {
  const ids = rawIds.split(",");
  if (ids.length > 20000 || ids.some(id => !/^[a-f0-9-]{36}$/i.test(id))) {
    throw new ClientToolsError("Invalid photo selection");
  }
  const selected = new Set(ids);
  return getGalleryMediaList(galleryId, "photo").filter(photo => selected.has(photo.id));
}

// Short-lived tickets let the browser stream a large ZIP via a normal GET.
export function makeSelectionTicket(galleryId: string, sessionKey: string, ids: string) {
  const photos = ids ? selectedPhotos(galleryId, ids) : [];
  if (!sessionKey || !photos.length) throw new ClientToolsError("Empty photo selection", 404);
  const db = getGalleryDb();
  db.prepare("DELETE FROM gallery_download_selections WHERE expires_at<=? OR (gallery_id=? AND session_key=?)")
    .run(Date.now(), galleryId, sessionKey);
  const ticket = randomUUID();
  db.prepare("INSERT INTO gallery_download_selections(id,gallery_id,session_key,photo_ids,expires_at) VALUES (?,?,?,?,?)")
    .run(ticket, galleryId, sessionKey, photos.map(photo => photo.id).join(","), Date.now() + 5 * 60_000);
  return ticket;
}

export function getSelectionTicket(galleryId: string, sessionKey: string, ticket: string) {
  if (!sessionKey || !ticket) throw new ClientToolsError("Selection unavailable", 404);
  const row = getGalleryDb().prepare("SELECT photo_ids FROM gallery_download_selections WHERE id=? AND gallery_id=? AND session_key=? AND expires_at>?")
    .get(ticket, galleryId, sessionKey, Date.now()) as { photo_ids: string } | undefined;
  if (!row) throw new ClientToolsError("Selection unavailable", 404);
  return selectedPhotos(galleryId, row.photo_ids);
}

interface ReviewItem { id: string; kind: ReviewKind; title: string; available: boolean }
interface ReviewEvent { revision: number; decision: ReviewDecision; comment: string; timecode: string; occurred_at: number }
export interface ReviewAdminItem extends ReviewItem {
  enabled: boolean; revision: number; history: ReviewEvent[];
}

export function reviewEnabled(galleryId: string): boolean {
  return Boolean(getGalleryDb().prepare("SELECT enabled FROM gallery_review_settings WHERE gallery_id=?").get(galleryId)?.enabled);
}

function reviewCatalog(galleryId: string): ReviewItem[] {
  const social = getSocialGallery(galleryId);
  return [
    ...getGalleryMediaList(galleryId).map(media => ({ id: media.id, kind: media.media_type, title: media.original_filename, available: true })),
    ...social.posts.map(post => ({ id: post.id, kind: "social" as const, title: post.title, available: social.enabled && post.status === "published" })),
  ];
}

export function getAdminReviews(galleryId: string): ReviewAdminItem[] {
  const db = getGalleryDb();
  const catalog = reviewCatalog(galleryId);
  const items = new Map(catalog.map(item => [item.kind + ":" + item.id, { ...item, enabled: false, revision: 1, history: [] } as ReviewAdminItem]));
  const rows = db.prepare("SELECT target_id, kind, title, enabled, revision FROM gallery_review_targets WHERE gallery_id=?").all(galleryId) as unknown as
    { target_id: string; kind: ReviewKind; title: string; enabled: number; revision: number }[];
  const history = db.prepare("SELECT target_id, kind, revision, decision, comment, timecode, occurred_at FROM gallery_review_events WHERE gallery_id=? ORDER BY revision DESC")
    .all(galleryId) as unknown as (ReviewEvent & { target_id: string; kind: ReviewKind })[];
  const histories = new Map<string, ReviewEvent[]>();
  for (const event of history) {
    const key = event.kind + ":" + event.target_id;
    const events = histories.get(key) || [];
    events.push(event);
    histories.set(key, events);
  }
  for (const row of rows) {
    const key = row.kind + ":" + row.target_id;
    const current = items.get(key);
    items.set(key, { id: row.target_id, kind: row.kind, title: current?.title || row.title, available: current?.available || false,
      enabled: Boolean(row.enabled), revision: row.revision, history: histories.get(key) || [] });
  }
  return [...items.values()];
}

export function getClientReviews(galleryId: string): ClientReview[] {
  if (!reviewEnabled(galleryId)) return [];
  return getAdminReviews(galleryId).filter(item => item.enabled && item.available).map(item => {
    const decision = item.history.find(event => event.revision === item.revision);
    return { id: item.id, kind: item.kind, title: item.title, revision: item.revision,
      decision: decision?.decision || null, comment: decision?.comment || "", timecode: decision?.timecode || "" };
  });
}

export function setReviewEnabled(galleryId: string, enabled: boolean) {
  getGalleryDb().prepare("INSERT INTO gallery_review_settings(gallery_id,enabled) VALUES (?,?) ON CONFLICT(gallery_id) DO UPDATE SET enabled=excluded.enabled")
    .run(galleryId, Number(enabled));
}

export function configureReview(galleryId: string, kind: ReviewKind, id: string, operation: "enable" | "disable" | "reopen", revision: number) {
  const item = getAdminReviews(galleryId).find(item => item.id === id && item.kind === kind);
  if (!item || (operation !== "disable" && !item.available)) throw new ClientToolsError("Contenu indisponible.", 404);
  if (item.revision !== revision) throw new ClientToolsError("Cette validation a changé, rechargez la page.", 409);
  const db = getGalleryDb();
  if (operation === "enable") {
    db.prepare(`INSERT INTO gallery_review_targets(gallery_id, target_id, kind, title, enabled) VALUES(?,?,?,?,1)
      ON CONFLICT(gallery_id,kind,target_id) DO UPDATE SET enabled=1,title=excluded.title`).run(galleryId, id, kind, item.title);
  } else if (operation === "disable") {
    db.prepare("UPDATE gallery_review_targets SET enabled=0 WHERE gallery_id=? AND kind=? AND target_id=?").run(galleryId, kind, id);
  } else {
    db.prepare("UPDATE gallery_review_targets SET revision=revision+1, enabled=1, title=? WHERE gallery_id=? AND kind=? AND target_id=?")
      .run(item.title, galleryId, kind, id);
  }
}

export function submitReview(galleryId: string, kind: ReviewKind, id: string, revision: number, decision: ReviewDecision, rawComment: string, rawTimecode: string, notificationEligible = false) {
  const comment = rawComment.trim();
  const timecode = rawTimecode.trim();
  if ((decision === "changes" && !comment) || comment.length > 2000 ||
      (timecode && (kind !== "video" || !/^\d{1,3}:[0-5]\d(?::[0-5]\d)?$/.test(timecode)))) {
    throw new ClientToolsError("Invalid comment or timecode");
  }
  const db = getGalleryDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const item = getClientReviews(galleryId).find(item => item.kind === kind && item.id === id);
    if (!item || item.revision !== revision) throw new ClientToolsError("Content or version unavailable", 409);
    if (item.decision) {
      if (item.decision !== decision || item.comment !== comment || item.timecode !== timecode) throw new ClientToolsError("Decision already recorded", 409);
    } else {
      db.prepare("INSERT INTO gallery_review_events(gallery_id,kind,target_id,revision,decision,comment,timecode,occurred_at,notification_eligible) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(galleryId, kind, id, revision, decision, comment, timecode, Date.now(), Number(notificationEligible));
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
