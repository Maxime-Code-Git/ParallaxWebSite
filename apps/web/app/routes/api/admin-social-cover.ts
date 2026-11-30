import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import type { ActionFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { ActionSecurityError, readStrictFormUrlEncoded, validateOrigin } from "../../lib/security.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { ENV } from "../../lib/env.server";
import { imageProcessingLimiter, verifySecurePathChain } from "../../lib/media-image.server";
import { openSecureMediaFile } from "../../lib/media-utils.server";
import { getGalleryMediaList } from "../../lib/gallery.server";
import { MAX_PHOTO_SIZE } from "../../lib/gallery-upload.server";
import { MAX_POSTER_PIXELS, PosterUploadError, parseMultipartUpload, validatePosterImage } from "../../lib/gallery-poster-upload.server";
import { getSocialPost, openSocialAsset, storeSocialVideoCover } from "../../lib/gallery-social.server";

export async function action({ request, params }: ActionFunctionArgs) {
  const headers = createAdminHeaders();
  if (request.method !== "POST") return Response.json({ error: "Méthode non autorisée." }, { status: 405, headers });
  const session = await requireValidAdminSession(request);
  if (!validateOrigin(request)) return Response.json({ error: "Origine invalide." }, { status: 403, headers });
  const { id: galleryId, postId, assetId } = params;
  if (!galleryId || !postId || !assetId) return Response.json({ error: "Paramètres manquants." }, { status: 400, headers });
  const contentType = request.headers.get("Content-Type") || "";
  const multipart = /^multipart\/form-data\s*;[^\r\n]*boundary=/i.test(contentType);
  const selection = /^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType);
  if (!multipart && !selection) return Response.json({ error: "Format de formulaire non supporté." }, { status: 415, headers });

  let tempDir: string | undefined;
  try {
    const asset = getSocialPost(galleryId, postId).assets.find(item => item.id === assetId && item.type === "video");
    if (!asset) throw new PosterUploadError("Vidéo introuvable dans cette publication.", 404);
    const original = openSocialAsset(galleryId, postId, asset);
    const before = fs.fstatSync(original.fd);
    original.close();

    const base = path.resolve(ENV.GALLERY_MEDIA_PATH);
    const staging = path.join(base, ".staging");
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    verifySecurePathChain(base, [".staging"], "directory");
    tempDir = fs.mkdtempSync(path.join(staging, "social-cover-"));
    const expectedCsrf = String(session.get("csrfToken") || "");
    let upload: string;
    if (multipart) {
      upload = await parseMultipartUpload(request, contentType, tempDir, expectedCsrf);
    } else {
      const form = await readStrictFormUrlEncoded(request, 8192, ["csrfToken", "mediaId"]);
      const csrf = form.get("csrfToken");
      if (!csrf || !expectedCsrf || !constantTimeEqual(csrf, expectedCsrf)) throw new PosterUploadError("Jeton de sécurité CSRF invalide.", 403);
      const photo = getGalleryMediaList(galleryId, "photo").find(item => item.id === form.get("mediaId"));
      if (!photo) throw new PosterUploadError("Photo introuvable dans cette galerie.", 404);
      const source = openSecureMediaFile(base, [galleryId, photo.id]);
      try {
        if (source.size > MAX_PHOTO_SIZE) throw new PosterUploadError("La photo est trop volumineuse.", 413);
        upload = path.join(tempDir, "gallery-photo");
        await pipeline(source.createReadStream(), fs.createWriteStream(upload, { mode: 0o600 }), { signal: request.signal });
      } finally {
        source.close();
      }
    }
    await validatePosterImage(upload);
    const processed = path.join(tempDir, "cover.jpg");
    await imageProcessingLimiter.run(() => sharp(upload, { limitInputPixels: MAX_POSTER_PIXELS })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
      .toFile(processed));

    // Recheck the exact video and cover immediately before publishing.
    const current = getSocialPost(galleryId, postId).assets.find(item => item.id === assetId && item.type === "video");
    if (!current || current.customCover?.revision !== asset.customCover?.revision) throw new PosterUploadError("La vidéo ou sa couverture a changé. Réessayez.", 409);
    const handle = openSocialAsset(galleryId, postId, current);
    const after = fs.fstatSync(handle.fd);
    handle.close();
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new PosterUploadError("La vidéo a changé. Réessayez.", 409);
    }
    storeSocialVideoCover(galleryId, postId, assetId, processed);
    return Response.json({ success: true }, { headers });
  } catch (error) {
    const status = error instanceof PosterUploadError || error instanceof ActionSecurityError ? error.status : 400;
    return Response.json({ error: error instanceof PosterUploadError ? error.message : "Impossible d'enregistrer la couverture." }, { status, headers });
  } finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
