// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { RouterContextProvider } from "react-router";
import { createGallery, getGalleryById, getGalleryMediaList, publishGallery } from "../app/lib/gallery.server";
import { closeGalleryDb, getGalleryDb } from "../app/lib/gallery-db.server";
import { getGallerySessionStorage } from "../app/lib/gallery-auth.server";
import { saveSocialSettings, getSocialGallery, saveSocialPost, setSocialPostStatus, getSocialPost, reuseGalleryMedia, deleteSocialPost, moveSocialAsset, reorderSocialAssets, deleteSocialAsset } from "../app/lib/gallery-social.server";
import { socialPostFolder } from "../app/lib/gallery-social-storage.server";
import { initUploadSession, saveChunkStream, finalizeUpload } from "../app/lib/gallery-upload.server";
import { generateGalleryMetadataExport, streamGalleryOriginalsZip } from "../app/lib/gallery-export.server";
import { loader } from "../app/routes/api/gallery-social";

function fields(values: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
}

describe("Social gallery deliveries", () => {
  let root: string;
  let galleryId: string;
  let publicId: string;
  let cookie: string;
  let postId: string;
  let photo: Buffer;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "parallax-social-"));
    fs.mkdirSync(path.join(root, "media"));
    fs.mkdirSync(path.join(root, "imports"));
    process.env.GALLERY_DB_PATH = path.join(root, "gallery.sqlite");
    process.env.GALLERY_MEDIA_PATH = path.join(root, "media");
    process.env.GALLERY_IMPORT_PATH = path.join(root, "imports");
    process.env.GALLERY_SECRET = "01".repeat(32);
    process.env.GALLERY_CODE_ENCRYPTION_KEY = "02".repeat(32);
    const { gallery } = createGallery({ title: "Social", clientName: "Client", projectDate: "2026-11-28" });
    galleryId = gallery.id;
    publicId = gallery.public_id;
    getGalleryDb().prepare("UPDATE galleries SET status='published', expires_at=? WHERE id=?").run(Date.now() + 86400000, gallery.id);
    const storage = getGallerySessionStorage();
    const session = await storage.getSession();
    session.set("galleryId", gallery.id);
    session.set("codeVersion", 1);
    session.set("issuedAt", Date.now());
    session.set("expiresAt", Date.now() + 3600000);
    cookie = await storage.commitSession(session);
    postId = saveSocialPost(galleryId, fields({ platform: "Instagram", format: "Carrousel", title: "Carrousel 1", caption: "Texte à publier", hashtags: "#parallax" }));
    photo = await sharp({ create: { width: 12, height: 20, channels: 3, background: "blue" } }).jpeg().toBuffer();
  });

  afterEach(() => {
    closeGalleryDb();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function upload(filename: string) {
    const scope = `${galleryId}/${postId}`;
    const { uploadId } = initUploadSession(scope, { target: "photos", fileName: filename, fileSize: photo.length, totalChunks: 1 });
    await saveChunkStream(scope, uploadId, 0, new Blob([new Uint8Array(photo)]).stream());
    await finalizeUpload(scope, uploadId);
    return uploadId;
  }

  async function requestPost(assetId?: string, auth = cookie, range?: string) {
    const params = { publicId, postId, ...(assetId ? { assetId } : {}) };
    const url = new URL(`http://127.0.0.1:3000/api/gallery/${publicId}/social/${postId}${assetId ? "/" + assetId : ""}`);
    const request = new Request(url, { headers: { Cookie: auth, ...(range ? { Range: range } : {}) } });
    return loader({ request, params, context: new RouterContextProvider(), url, pattern: url.pathname });
  }

  it("defaults to disabled, keeps drafts private, and hides archived posts and media immediately", async () => {
    getGalleryDb().prepare(`INSERT INTO gallery_media (id, gallery_id, media_type, sort_order, original_filename, mime_type, file_size, content_hash, is_ready, created_at, updated_at)
      VALUES (?, ?, 'photo', 1, 'normal.jpg', 'image/jpeg', ?, 'normal', 1, ?, ?)`).run(crypto.randomUUID(), galleryId, photo.length, Date.now(), Date.now());
    expect(getSocialGallery(galleryId, true)).toEqual({ enabled: false, descriptions: {}, posts: [] });
    saveSocialSettings(galleryId, fields({ enabled: "on", Instagram: "Texte secondaire" }));
    await upload("test.jpg");
    expect(getSocialGallery(galleryId, true).posts).toEqual([]);
    expect((await requestPost()).status).toBe(404);
    setSocialPostStatus(galleryId, postId, "published");
    expect(getSocialGallery(galleryId, true).posts[0].caption).toBe("Texte à publier");
    expect(getSocialGallery(galleryId, true).descriptions.Instagram).toBe("Texte secondaire");
    const id = getSocialPost(galleryId, postId).assets[0].id;
    const range = await requestPost(id, cookie, "bytes=0-3");
    expect(range.status).toBe(206);
    expect(Buffer.from(await range.arrayBuffer())).toEqual(photo.subarray(0, 4));
    await expect(requestPost(id, "")).rejects.toBeInstanceOf(Response);
    setSocialPostStatus(galleryId, postId, "archived");
    expect((await requestPost(id)).status).toBe(404);
    expect(getSocialPost(galleryId, postId).assets).toHaveLength(1);
    setSocialPostStatus(galleryId, postId, "published");
    saveSocialSettings(galleryId, fields({}));
    expect((await requestPost(id)).status).toBe(404);
  });

  it("scopes uploaded media, reuses a gallery original, orders ZIP entries and deletes only publication copies", async () => {
    const mediaId = crypto.randomUUID();
    fs.mkdirSync(path.join(root, "media", galleryId), { recursive: true });
    fs.writeFileSync(path.join(root, "media", galleryId, mediaId), photo);
    getGalleryDb().prepare(`INSERT INTO gallery_media (id, gallery_id, media_type, sort_order, original_filename, mime_type, file_size, content_hash, is_ready, created_at, updated_at)
      VALUES (?, ?, 'photo', 1, 'gallery.jpg', 'image/jpeg', ?, 'hash1', 1, ?, ?)`).run(mediaId, galleryId, photo.length, Date.now(), Date.now());
    reuseGalleryMedia(galleryId, postId, [mediaId]);
    const uploadId = await upload("upload.jpg");
    await finalizeUpload(`${galleryId}/${postId}`, uploadId);
    const post = getSocialPost(galleryId, postId);
    expect(post.assets.map(asset => asset.filename)).toEqual(["gallery.jpg", "upload.jpg"]);
    moveSocialAsset(galleryId, postId, post.assets[1].id, -1);
    expect(getSocialPost(galleryId, postId).assets.map(asset => asset.filename)).toEqual(["upload.jpg", "gallery.jpg"]);
    saveSocialSettings(galleryId, fields({ enabled: "on" }));
    setSocialPostStatus(galleryId, postId, "published");
    const response = await requestPost();
    expect(response.status).toBe(200);
    const zip = Buffer.from(await response.arrayBuffer());
    expect(zip.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(zip.includes(Buffer.from("01-upload.jpg"))).toBe(true);
    expect(zip.includes(Buffer.from("02-gallery.jpg"))).toBe(true);
    expect(zip.includes(Buffer.from("publication.txt"))).toBe(true);
    expect(generateGalleryMetadataExport(galleryId).social?.posts[0].caption).toBe("Texte à publier");
    const adminArchive = await streamGalleryOriginalsZip(galleryId, new AbortController().signal);
    expect(adminArchive.status).toBe(200);
    expect(Buffer.from(await adminArchive.arrayBuffer()).includes(Buffer.from(`Reseaux-sociaux/Instagram/${postId}/1-upload.jpg`))).toBe(true);
    const folder = socialPostFolder(galleryId, postId);
    deleteSocialAsset(galleryId, postId, post.assets[1].id);
    expect(fs.existsSync(path.join(folder, "photos", "upload.jpg"))).toBe(false);
    deleteSocialPost(galleryId, postId);
    expect(fs.existsSync(folder)).toBe(false);
    expect(getGalleryMediaList(galleryId)).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, "media", galleryId, mediaId))).toEqual(photo);
  });

  it("allows a gallery containing only social posts to be published, and returns it to draft after archiving its last post", () => {
    getGalleryDb().prepare("UPDATE galleries SET status='draft' WHERE id=?").run(galleryId);
    expect(() => publishGallery(galleryId, getGalleryById(galleryId)!.revision, Date.now() + 86400000)).toThrow();
    saveSocialSettings(galleryId, fields({ enabled: "on" }));
    setSocialPostStatus(galleryId, postId, "published");
    expect(publishGallery(galleryId, getGalleryById(galleryId)!.revision, Date.now() + 86400000).status).toBe("published");
    setSocialPostStatus(galleryId, postId, "archived");
    expect(getGalleryById(galleryId)?.status).toBe("draft");
  });

  it("activates the social section when publishing a post and preserves explicitly hidden sections and descriptions", async () => {
    getGalleryDb().prepare(`INSERT INTO gallery_media (id, gallery_id, media_type, sort_order, original_filename, mime_type, file_size, content_hash, is_ready, created_at, updated_at)
      VALUES (?, ?, 'photo', 1, 'normal.jpg', 'image/jpeg', ?, 'normal', 1, ?, ?)`).run(crypto.randomUUID(), galleryId, photo.length, Date.now(), Date.now());
    expect(getSocialGallery(galleryId, true).enabled).toBe(false);
    await upload("test.jpg");
    setSocialPostStatus(galleryId, postId, "published");
    expect(getSocialGallery(galleryId, true)).toMatchObject({ enabled: true, posts: [{ id: postId }] });
    // Published posts created before the fix may have no settings row.
    getGalleryDb().prepare("DELETE FROM gallery_social_settings WHERE gallery_id = ?").run(galleryId);
    expect(getSocialGallery(galleryId, true)).toMatchObject({ enabled: true, posts: [{ id: postId }] });
    const legacyZip = await requestPost(undefined, cookie);
    expect(legacyZip.status).toBe(200);
    await legacyZip.arrayBuffer();
    saveSocialSettings(galleryId, fields({ Instagram: "Texte conservé" }));
    expect(getSocialGallery(galleryId, true).posts).toEqual([]);
    expect((await requestPost()).status).toBe(404);
    setSocialPostStatus(galleryId, postId, "published");
    expect(getSocialGallery(galleryId, true)).toMatchObject({ enabled: true, descriptions: { Instagram: "Texte conservé" }, posts: [{ id: postId }] });
  });

  it("preserves selection order across photos and videos and saves a complete custom order", async () => {
    await upload("first.jpg");
    const video = Buffer.from("00000018667479706d70343200000000", "hex");
    const originals = [
      { id: crypto.randomUUID(), name: "a.jpg", type: "photo", mime: "image/jpeg", bytes: photo },
      { id: crypto.randomUUID(), name: "z.mp4", type: "video", mime: "video/mp4", bytes: video },
    ];
    for (const [index, item] of originals.entries()) {
      fs.writeFileSync(path.join(root, "media", galleryId, item.id), item.bytes);
      getGalleryDb().prepare(`INSERT INTO gallery_media (id, gallery_id, media_type, sort_order, original_filename, mime_type, file_size, content_hash, is_ready, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(item.id, galleryId, item.type, index, item.name, item.mime, item.bytes.length, item.id, Date.now(), Date.now());
    }
    reuseGalleryMedia(galleryId, postId, [originals[1].id, originals[0].id]);
    const { assets } = getSocialPost(galleryId, postId);
    expect(assets.map(asset => asset.filename)).toEqual(["first.jpg", "z.mp4", "a.jpg"]);
    expect(() => reorderSocialAssets(galleryId, postId, [assets[0].id, assets[0].id, assets[2].id])).toThrow("La liste des médias a changé");
    reorderSocialAssets(galleryId, postId, [assets[2].id, assets[1].id, assets[0].id]);
    await upload("added.jpg");
    expect(getSocialPost(galleryId, postId).assets.map(asset => asset.filename)).toEqual(["a.jpg", "z.mp4", "first.jpg", "added.jpg"]);
    setSocialPostStatus(galleryId, postId, "published");
    const zip = Buffer.from(await (await requestPost()).arrayBuffer());
    expect(zip.includes(Buffer.from("01-a.jpg"))).toBe(true);
    expect(zip.includes(Buffer.from("02-z.mp4"))).toBe(true);
    expect(zip.includes(Buffer.from("03-first.jpg"))).toBe(true);
  });

  it("rejects invalid platform formats and unrelated galleries", () => {
    expect(() => saveSocialPost(galleryId, fields({ platform: "YouTube", format: "Story", title: "Invalid" }))).toThrow();
    const other = createGallery({ title: "Other", clientName: "Other", projectDate: "2026-11-28" }).gallery.id;
    expect(() => socialPostFolder(other, postId, true)).toThrow("Publication introuvable");
    expect(() => deleteSocialPost(other, postId)).toThrow();
  });
});
