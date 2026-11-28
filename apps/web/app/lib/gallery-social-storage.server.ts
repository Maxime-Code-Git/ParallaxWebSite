import fs from "node:fs";
import path from "node:path";
import { ENV } from "./env.server";
import { getGalleryDb } from "./gallery-db.server";

export function socialPostFolder(galleryId: string, postId: string, create = false): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(galleryId) || !/^[a-zA-Z0-9_-]+$/.test(postId)) throw new Error("Identifiant invalide.");
  const post = getGalleryDb().prepare("SELECT id FROM gallery_social_posts WHERE id = ? AND gallery_id = ?").get(postId, galleryId);
  if (!post) throw new Error("Publication introuvable.");
  let folder = ENV.GALLERY_MEDIA_PATH;
  if (create && !fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (fs.existsSync(folder)) {
    const base = fs.lstatSync(folder);
    if (!base.isDirectory() || base.isSymbolicLink()) throw new Error("Répertoire des médias invalide.");
  }
  for (const segment of [galleryId, ".social", postId]) {
    folder = path.join(folder, segment);
    if (create && !fs.existsSync(folder)) fs.mkdirSync(folder, { mode: 0o700 });
    if (!fs.existsSync(folder) && !create) continue;
    const stat = fs.lstatSync(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Dossier de publication invalide.");
  }
  if (create) {
    for (const type of ["photos", "videos", ".tmp_uploads"]) {
      const dir = path.join(folder, type);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
      const stat = fs.lstatSync(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Dossier de publication invalide.");
    }
  }
  return folder;
}

export function hasPublishedSocialPosts(galleryId: string): boolean {
  return Boolean(getGalleryDb().prepare(`SELECT 1 FROM gallery_social_posts p
    LEFT JOIN gallery_social_settings s ON s.gallery_id = p.gallery_id
    WHERE p.gallery_id = ? AND p.status = 'published' AND COALESCE(s.enabled, 1) = 1 LIMIT 1`).get(galleryId));
}

export function unpublishEmptySocialGallery(galleryId: string): void {
  if (hasPublishedSocialPosts(galleryId)) return;
  getGalleryDb().prepare(`UPDATE galleries SET status = 'draft', revision = revision + 1, updated_at = ?
    WHERE id = ? AND status = 'published'
    AND NOT EXISTS (SELECT 1 FROM gallery_media WHERE gallery_id = ? AND is_ready = 1)`)
    .run(Date.now(), galleryId, galleryId);
}
