import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getGalleryDb } from "./gallery-db.server";
import { ENV } from "./env.server";
import { getGalleryMediaList } from "./gallery.server";
import { getGalleryOriginalPath } from "./gallery-preview.server";
import { openSecureMediaFile } from "./media-utils.server";
import { verifySecurePathChain } from "./media-image.server";
import { PREVIEW_FILENAME, VIDEO_POSTER_FILENAME, ensurePreviewDirectory, ensureVideoPoster, getVideoPreviewStatus, hasVideoPreview, isVideoPreviewProcessing, isVideoPreviewProcessingWithin, startVideoPreview } from "./gallery-video-preview.server";
import { socialPostFolder, hasPublishedSocialPosts, unpublishEmptySocialGallery } from "./gallery-social-storage.server";
import { detectMimeType, sanitizeUploadFileName, hasOngoingGalleryUploadFinalization } from "./gallery-upload.server";
import { SOCIAL_FORMATS, SOCIAL_PLATFORMS, type SocialGallery, type SocialPost, type SocialAsset, type SocialPlatform } from "./gallery-social.shared";

interface PostRow extends Omit<SocialPost, "assets"> {
  media_order: string;
}

function getPostRow(galleryId: string, postId: string): PostRow {
  const row = getGalleryDb().prepare("SELECT id, platform, format, title, caption, hashtags, account, notes, status, media_order FROM gallery_social_posts WHERE gallery_id = ? AND id = ?").get(galleryId, postId) as unknown as PostRow | undefined;
  if (!row) throw new Error("Publication introuvable.");
  return row;
}

function assetSegments(galleryId: string, postId: string, asset: SocialAsset): string[] {
  return [galleryId, ".social", postId, asset.type === "photo" ? "photos" : "videos", asset.filename];
}

export function openSocialAsset(galleryId: string, postId: string, asset: SocialAsset) {
  return openSecureMediaFile(ENV.GALLERY_MEDIA_PATH, assetSegments(galleryId, postId, asset));
}

export function socialVideoPreviewSegments(galleryId: string, postId: string, assetId: string): string[] {
  // Asset IDs encode filenames and may exceed the filesystem's component length limit.
  const hash = crypto.createHash("sha256").update(assetId).digest("hex");
  return [galleryId, ".social", postId, ".previews", hash, PREVIEW_FILENAME];
}

export function getSocialVideoPreviewStatus(galleryId: string, postId: string, assetId: string) {
  return getVideoPreviewStatus(socialVideoPreviewSegments(galleryId, postId, assetId));
}

export function startSocialVideoPreview(galleryId: string, postId: string, assetId: string) {
  const asset = getSocialPost(galleryId, postId).assets.find(item => item.id === assetId && item.type === "video");
  if (!asset) return "not_found";
  return startVideoPreview({
    originalSegments: assetSegments(galleryId, postId, asset),
    previewSegments: socialVideoPreviewSegments(galleryId, postId, assetId),
    mimeType: asset.mime,
    stillExists: () => getSocialPost(galleryId, postId).assets.some(item => item.id === assetId && item.type === "video"),
  });
}

export function openSocialVideoPreview(galleryId: string, postId: string, assetId: string) {
  return openSecureMediaFile(ENV.GALLERY_MEDIA_PATH, socialVideoPreviewSegments(galleryId, postId, assetId));
}

export function socialVideoPosterSegments(galleryId: string, postId: string, assetId: string): string[] {
  return [...socialVideoPreviewSegments(galleryId, postId, assetId).slice(0, -1), VIDEO_POSTER_FILENAME];
}

export function socialVideoCoverSegments(galleryId: string, postId: string, assetId: string): string[] {
  return [...socialVideoPreviewSegments(galleryId, postId, assetId).slice(0, -1), "cover.jpg"];
}

export function openSocialVideoCover(galleryId: string, postId: string, assetId: string) {
  return openSecureMediaFile(ENV.GALLERY_MEDIA_PATH, socialVideoCoverSegments(galleryId, postId, assetId));
}

function getCustomCover(galleryId: string, postId: string, assetId: string): SocialAsset["customCover"] {
  try {
    const handle = openSocialVideoCover(galleryId, postId, assetId);
    try {
      const stat = fs.fstatSync(handle.fd);
      return { size: stat.size, revision: `${stat.ino}-${stat.mtimeMs}` };
    } finally {
      handle.close();
    }
  } catch {
    return undefined;
  }
}

export function storeSocialVideoCover(galleryId: string, postId: string, assetId: string, stagedFile: string) {
  const segments = socialVideoCoverSegments(galleryId, postId, assetId);
  const directory = ensurePreviewDirectory(ENV.GALLERY_MEDIA_PATH, segments.slice(0, -1));
  fs.chmodSync(stagedFile, 0o600);
  fs.renameSync(stagedFile, path.join(directory, "cover.jpg"));
}

export function removeSocialVideoCover(galleryId: string, postId: string, assetId: string) {
  const asset = getSocialPost(galleryId, postId).assets.find(item => item.id === assetId && item.type === "video");
  if (!asset) throw new Error("Vidéo introuvable.");
  if (!asset.customCover) return;
  const handle = openSocialVideoCover(galleryId, postId, assetId);
  handle.close();
  fs.unlinkSync(handle.fullPath);
}

export function socialCoverEntries(post: SocialPost) {
  const covers = post.assets.flatMap((asset, index) => asset.customCover
    ? [{ assetId: asset.id, size: asset.customCover.size, position: index + 1 }]
    : []);
  return covers.map(cover => ({ ...cover, filename: covers.length === 1 ? "cover.jpg" : `cover-${String(cover.position).padStart(2, "0")}.jpg` }));
}

export async function openSocialVideoPoster(galleryId: string, postId: string, asset: SocialAsset) {
  if (asset.customCover) {
    try { return openSocialVideoCover(galleryId, postId, asset.id); } catch { /* Cover removed during request. */ }
  }
  const segments = socialVideoPosterSegments(galleryId, postId, asset.id);
  await ensureVideoPoster(assetSegments(galleryId, postId, asset), segments, asset.mime);
  return openSecureMediaFile(ENV.GALLERY_MEDIA_PATH, segments);
}

function listAssets(galleryId: string, row: PostRow): SocialAsset[] {
  const folder = socialPostFolder(galleryId, row.id);
  const assets: SocialAsset[] = [];
  for (const type of ["photo", "video"] as const) {
    const dir = path.join(folder, type === "photo" ? "photos" : "videos");
    if (!fs.existsSync(dir)) continue;
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Dossier de médias invalide.");
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      const id = Buffer.from(`${type}:${entry.name}`).toString("base64url");
      const handle = openSocialAsset(galleryId, row.id, { id, filename: entry.name, type, mime: "", size: 0 });
      try {
        const header = Buffer.alloc(1024);
        const read = fs.readSync(handle.fd, header, 0, header.length, 0);
        const mime = detectMimeType(header.subarray(0, read));
        if (mime?.startsWith(type === "photo" ? "image/" : "video/")) {
          assets.push({ id, filename: entry.name, type, mime, size: handle.size,
            ...(type === "video" ? { hasVideoPreview: hasVideoPreview(socialVideoPreviewSegments(galleryId, row.id, id)), customCover: getCustomCover(galleryId, row.id, id) } : {}),
          });
        }
      } finally {
        handle.close();
      }
    }
  }
  const order = JSON.parse(row.media_order) as string[];
  const positions = new Map(order.map((id, index) => [id, index]));
  return assets.sort((a, b) => (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    || a.filename.localeCompare(b.filename, "fr", { numeric: true }));
}

export function getSocialPost(galleryId: string, postId: string): SocialPost {
  const row = getPostRow(galleryId, postId);
  return toPost(galleryId, row);
}

function toPost(galleryId: string, row: PostRow): SocialPost {
  const { id, platform, format, title, caption, hashtags, account, notes, status } = row;
  return { id, platform, format, title, caption, hashtags, account, notes, status, assets: listAssets(galleryId, row) };
}

export function getPublishedSocialPost(galleryId: string, postId: string): SocialPost | undefined {
  const settings = getGalleryDb().prepare("SELECT enabled FROM gallery_social_settings WHERE gallery_id = ?").get(galleryId) as { enabled: number } | undefined;
  if (settings?.enabled === 0) return;
  const row = getPostRow(galleryId, postId);
  if (row.status === "published") return toPost(galleryId, row);
}

export function getSocialGallery(galleryId: string, publicOnly = false): SocialGallery {
  const db = getGalleryDb();
  const settings = db.prepare("SELECT enabled, descriptions FROM gallery_social_settings WHERE gallery_id = ?").get(galleryId) as { enabled: number; descriptions: string } | undefined;
  const enabled = settings ? settings.enabled === 1 : hasPublishedSocialPosts(galleryId);
  if (publicOnly && !enabled) return { enabled, descriptions: {}, posts: [] };
  const rows = db.prepare(`SELECT id, platform, format, title, caption, hashtags, account, notes, status, media_order
    FROM gallery_social_posts WHERE gallery_id = ? ${publicOnly ? "AND status = 'published'" : ""} ORDER BY sort_order, id`).all(galleryId) as unknown as PostRow[];
  return {
    enabled,
    descriptions: settings ? JSON.parse(settings.descriptions) : {},
    posts: rows.map(row => toPost(galleryId, row)),
  };
}

function field(form: FormData, name: string, max: number): string {
  const value = form.get(name);
  if (typeof value !== "string") return "";
  if (value.length > max) throw new Error(`Champ trop long (maximum ${max} caractères).`);
  return value.trim();
}

export function saveSocialSettings(galleryId: string, form: FormData): void {
  const hadPublishedPosts = hasPublishedSocialPosts(galleryId);
  const descriptions = Object.fromEntries(SOCIAL_PLATFORMS.map(platform => [platform, field(form, platform, 2000)]));
  getGalleryDb().prepare(`INSERT INTO gallery_social_settings (gallery_id, enabled, descriptions) VALUES (?, ?, ?)
    ON CONFLICT(gallery_id) DO UPDATE SET enabled = excluded.enabled, descriptions = excluded.descriptions`)
    .run(galleryId, form.get("enabled") === "on" ? 1 : 0, JSON.stringify(descriptions));
  if (hadPublishedPosts) unpublishEmptySocialGallery(galleryId);
}

export function saveSocialPost(galleryId: string, form: FormData, postId?: string): string {
  const platform = field(form, "platform", 30) as SocialPlatform;
  const format = field(form, "format", 30);
  if (!SOCIAL_PLATFORMS.includes(platform) || !(SOCIAL_FORMATS[platform] as readonly string[]).includes(format)) throw new Error("Format de publication invalide.");
  const title = field(form, "title", 160);
  if (!title) throw new Error("Le titre de la publication est obligatoire.");
  const values = [platform, format, title, field(form, "caption", 10000), field(form, "hashtags", 4000), field(form, "account", 160), field(form, "notes", 4000)];
  const db = getGalleryDb();
  if (postId) {
    getPostRow(galleryId, postId);
    db.prepare("UPDATE gallery_social_posts SET platform=?, format=?, title=?, caption=?, hashtags=?, account=?, notes=? WHERE gallery_id=? AND id=?").run(...values, galleryId, postId);
    return postId;
  }
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO gallery_social_posts (id, gallery_id, platform, format, title, caption, hashtags, account, notes, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order),0)+1 FROM gallery_social_posts WHERE gallery_id=?))`)
    .run(id, galleryId, ...values, galleryId);
  return id;
}

export function setSocialPostStatus(galleryId: string, postId: string, status: SocialPost["status"]): void {
  const hadPublishedPosts = hasPublishedSocialPosts(galleryId);
  getPostRow(galleryId, postId);
  if (!["draft", "published", "archived"].includes(status)) throw new Error("Statut invalide.");
  const db = getGalleryDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE gallery_social_posts SET status = ? WHERE gallery_id = ? AND id = ?").run(status, galleryId, postId);
    if (status === "published") {
      db.prepare(`INSERT INTO gallery_social_settings (gallery_id, enabled) VALUES (?, 1)
        ON CONFLICT(gallery_id) DO UPDATE SET enabled = 1`).run(galleryId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (hadPublishedPosts) unpublishEmptySocialGallery(galleryId);
}

function assertNotFinalizing(galleryId: string, postId: string) {
  if (hasOngoingGalleryUploadFinalization(`${galleryId}/${postId}`)) throw new Error("Un transfert est en cours. Réessayez dans un instant.");
}

export function deleteSocialPost(galleryId: string, postId: string): void {
  const hadPublishedPosts = hasPublishedSocialPosts(galleryId);
  assertNotFinalizing(galleryId, postId);
  if (isVideoPreviewProcessingWithin([galleryId, ".social", postId])) throw new Error("Une compression vidéo est en cours. Attendez la fin du traitement.");
  const folder = socialPostFolder(galleryId, postId);
  fs.rmSync(folder, { recursive: true, force: true });
  getGalleryDb().prepare("DELETE FROM gallery_social_posts WHERE gallery_id = ? AND id = ?").run(galleryId, postId);
  if (hadPublishedPosts) unpublishEmptySocialGallery(galleryId);
}

export function reuseGalleryMedia(galleryId: string, postId: string, mediaIds: string[]): void {
  const existing = getSocialPost(galleryId, postId).assets.map(asset => asset.id);
  const available = new Map(getGalleryMediaList(galleryId).map(item => [item.id, item]));
  if (!mediaIds.length || new Set(mediaIds).size !== mediaIds.length || mediaIds.some(id => !available.has(id))) throw new Error("Sélection de médias invalide.");
  const folder = socialPostFolder(galleryId, postId, true);
  const created: string[] = [];
  try {
    for (const id of mediaIds) {
      const item = available.get(id)!;
      const dir = path.join(folder, item.media_type === "photo" ? "photos" : "videos");
      const filename = sanitizeUploadFileName(item.original_filename);
      const source = getGalleryOriginalPath(galleryId, item.id);
      // APFS can clone existing media without duplicating its physical blocks.
      let destination = path.join(dir, filename);
      for (let index = 2; fs.existsSync(destination); index++) {
        const ext = path.extname(filename);
        destination = path.join(dir, `${path.basename(filename, ext)} (${index})${ext}`);
      }
      fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      created.push(destination);
      fs.chmodSync(destination, 0o600);
      existing.push(Buffer.from(`${item.media_type}:${path.basename(destination)}`).toString("base64url"));
    }
    saveAssetOrder(galleryId, postId, existing);
  } catch (error) {
    for (const destination of created) fs.rmSync(destination, { force: true });
    throw error;
  }
}

export function deleteSocialAsset(galleryId: string, postId: string, assetId: string): void {
  assertNotFinalizing(galleryId, postId);
  const asset = getSocialPost(galleryId, postId).assets.find(item => item.id === assetId);
  if (!asset) throw new Error("Média introuvable.");
  if (asset.type === "video") {
    const segments = socialVideoPreviewSegments(galleryId, postId, assetId);
    if (isVideoPreviewProcessing(segments)) throw new Error("Une compression vidéo est en cours. Attendez la fin du traitement.");
    const directory = segments.slice(0, -1);
    if (fs.existsSync(path.join(ENV.GALLERY_MEDIA_PATH, ...directory))) {
      fs.rmSync(verifySecurePathChain(ENV.GALLERY_MEDIA_PATH, directory, "directory"), { recursive: true, force: true });
    }
  }
  const handle = openSocialAsset(galleryId, postId, asset);
  handle.close();
  fs.unlinkSync(handle.fullPath);
  saveAssetOrder(galleryId, postId, getSocialPost(galleryId, postId).assets.map(item => item.id));
}

export function moveSocialAsset(galleryId: string, postId: string, assetId: string, direction: number): void {
  const assets = getSocialPost(galleryId, postId).assets.map(asset => asset.id);
  const index = assets.indexOf(assetId);
  const target = index + direction;
  if (index < 0 || Math.abs(direction) !== 1 || target < 0 || target >= assets.length) return;
  [assets[index], assets[target]] = [assets[target], assets[index]];
  saveAssetOrder(galleryId, postId, assets);
}

function saveAssetOrder(galleryId: string, postId: string, ids: string[]): void {
  getGalleryDb().prepare("UPDATE gallery_social_posts SET media_order = ? WHERE gallery_id = ? AND id = ?")
    .run(JSON.stringify(ids), galleryId, postId);
}

export function reorderSocialAssets(galleryId: string, postId: string, ids: string[]): void {
  const current = getSocialPost(galleryId, postId).assets.map(asset => asset.id);
  const valid = new Set(current);
  if (ids.length !== current.length || new Set(ids).size !== ids.length || ids.some(id => !valid.has(id))) {
    throw new Error("La liste des médias a changé. Actualisez la page avant de réorganiser.");
  }
  saveAssetOrder(galleryId, postId, ids);
}

export function moveSocialPost(galleryId: string, postId: string, direction: number): void {
  const db = getGalleryDb();
  const posts = db.prepare("SELECT id, sort_order FROM gallery_social_posts WHERE gallery_id = ? AND platform = ? ORDER BY sort_order, id")
    .all(galleryId, getPostRow(galleryId, postId).platform) as { id: string; sort_order: number }[];
  const index = posts.findIndex(post => post.id === postId);
  const target = index + direction;
  if (Math.abs(direction) !== 1 || !posts[target]) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    const update = db.prepare("UPDATE gallery_social_posts SET sort_order = ? WHERE id = ?");
    update.run(posts[target].sort_order, postId);
    update.run(posts[index].sort_order, posts[target].id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
