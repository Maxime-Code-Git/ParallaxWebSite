import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ENV } from "./env.server";
import { getBackups } from "./atomic-fs.server";

const run = promisify(execFile);
const CACHE_MS = 5 * 60 * 1000;
const LOW_FREE_BYTES = 20 * 1024 ** 3;
export const lowSpacePercent = 10;
export interface StorageVolume { id: string; labels: string[]; total: number; used: number; free: number; low: boolean }
export interface StorageOverview { dataBytes: number | null; partial: boolean; volumes: StorageVolume[]; measuredAt: number }

function resolveSources() {
  const candidates: { label: string; path: string; media: boolean }[] = [];
  let partial = false;
  const mediaPaths = [["Médias du site", "SITE_MEDIA_PATH"], ["Portfolio", "PORTFOLIO_MEDIA_PATH"], ["Galeries clients", "GALLERY_MEDIA_PATH"], ["Imports galeries", "GALLERY_IMPORT_PATH"]] as const;
  const dataPaths = [["Contenu du site", "SITE_CONTENT_PATH"], ["Contenu du portfolio", "PORTFOLIO_CONTENT_PATH"], ["Base de données des galeries", "GALLERY_DB_PATH"], ["Base de limitation des requêtes", "RATE_LIMIT_DB_PATH"]] as const;
  for (const [label, key] of mediaPaths) {
    try { candidates.push({ label, path: fs.realpathSync(ENV[key]), media: true }); }
    catch { partial = true; }
  }
  for (const [label, key] of dataPaths) {
    try {
      const file = ENV[key];
      const files = [file, file + "-wal", file + "-shm", ...getBackups(file).map(name => path.join(path.dirname(file), name))];
      for (const candidate of files) {
        if (fs.existsSync(candidate)) candidates.push({ label, path: fs.realpathSync(candidate), media: false });
      }
    } catch { partial = true; }
  }
  return { candidates, partial };
}

// A mount path is stable across reboots, unlike a filesystem device number.
function volumeId(candidate: string, device: number): string {
  let root = candidate;
  while (path.dirname(root) !== root) {
    const parent = path.dirname(root);
    try { if (fs.statSync(parent).dev !== device) break; }
    catch { break; }
    root = parent;
  }
  return createHash("sha256").update(root).digest("hex");
}

function measureVolumes(sources: ReturnType<typeof resolveSources>) {
  const volumes = new Map<number, StorageVolume>();
  let partial = sources.partial;
  for (const item of sources.candidates) {
    try {
      const device = fs.statSync(item.path).dev;
      const previous = volumes.get(device);
      if (previous) {
        if (!previous.labels.includes(item.label)) previous.labels.push(item.label);
        continue;
      }
      const stat = fs.statfsSync(item.path);
      const total = stat.bsize * stat.blocks;
      const free = stat.bsize * stat.bavail;
      const used = stat.bsize * (stat.blocks - stat.bfree);
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free) || free < 0 || !Number.isFinite(used) || used < 0) throw new Error("Mesure invalide");
      volumes.set(device, { id: volumeId(item.path, device), labels: [item.label], total, used, free, low: free < LOW_FREE_BYTES || free / total < lowSpacePercent / 100 });
    } catch { partial = true; }
  }
  return { volumes: [...volumes.values()], partial };
}

// The notification worker needs free capacity only, so avoid walking media directories.
export function getStorageVolumes(): StorageVolume[] {
  try { return measureVolumes(resolveSources()).volumes; }
  catch { return []; }
}

async function measure(sources: ReturnType<typeof resolveSources>): Promise<StorageOverview> {
  const { volumes, partial } = measureVolumes(sources);
  const uniquePaths = [...new Set(sources.candidates.map(item => item.path))].sort((a, b) => a.length - b.length);
  const roots = uniquePaths.filter((item, index) => !uniquePaths.slice(0, index).some(parent => item.startsWith(parent + path.sep)));
  const bytes = await Promise.all(roots.map(async root => {
    try {
      const { stdout } = await run("du", ["-sk", root], { timeout: 5000, maxBuffer: 64 * 1024 });
      const value = Number(stdout.trim().split(/\s+/)[0]) * 1024;
      if (!Number.isSafeInteger(value) || value < 0) throw new Error("Mesure invalide");
      return value;
    } catch { return null; }
  }));
  const measured = bytes.filter((amount): amount is number => amount !== null);
  return { dataBytes: measured.length ? measured.reduce((sum, amount) => sum + amount, 0) : null,
    partial: partial || measured.length !== roots.length, volumes, measuredAt: Date.now() };
}

let cache: { key: string; expires: number; value: Promise<StorageOverview> } | undefined;

export async function getStorageOverview(): Promise<StorageOverview> {
  try {
    const sources = resolveSources();
    // Only scan configured Parallax paths once per interval, including concurrent requests.
    const key = sources.candidates.filter(item => item.media).map(item => item.path).join("|") + "|" + ENV.GALLERY_DB_PATH;
    if (cache?.key === key && cache.expires > Date.now()) return cache.value;
    const value = measure(sources);
    cache = { key, expires: Date.now() + CACHE_MS, value };
    return await value;
  } catch {
    return { dataBytes: null, partial: true, volumes: [], measuredAt: Date.now() };
  }
}
