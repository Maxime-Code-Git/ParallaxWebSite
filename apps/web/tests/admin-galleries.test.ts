// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import sharp from "sharp";
import { RouterContextProvider } from "react-router";
import { loader as listLoader } from "../app/routes/admin/galleries-list";
import { loader as newLoader, action as newAction } from "../app/routes/admin/galleries-new";
import { loader as editLoader, action as editAction } from "../app/routes/admin/galleries-edit";
import { loader as previewLoader } from "../app/routes/admin/galleries-preview";
import { action as posterAction } from "../app/routes/api/admin-gallery-media-poster";
import { loader as clientMediaLoader } from "../app/routes/api/gallery-media";
import { loader as originalLoader } from "../app/routes/api/gallery-download-original";
import { loader as zipLoader, action as favoritesDownload } from "../app/routes/api/gallery-download";
import { loader as activityLoader } from "../app/routes/admin/galleries-statistics";
import { loader as clientGalleryLoader } from "../app/routes/public/gallery";
import { action as socialAction, loader as socialAdminLoader } from "../app/routes/admin/galleries-social";
import { action as socialCoverAction } from "../app/routes/api/admin-social-cover";
import { loader as socialMediaLoader } from "../app/routes/api/gallery-social";
import { galleryVideoPreviewSegments, getGalleryVideoPreviewStatus, startGalleryVideoPreview } from "../app/lib/gallery-video-preview.server";
import { saveSocialPost, reuseGalleryMedia, getSocialPost, setSocialPostStatus, socialVideoPreviewSegments, socialVideoPosterSegments, socialVideoCoverSegments, getSocialVideoPreviewStatus, deleteSocialAsset } from "../app/lib/gallery-social.server";
import {
  closeGalleryDb,
  getGalleryDb,
} from "../app/lib/gallery-db.server";
import {
  createGallery,
  getGalleryById,
  rotateGalleryCode,
  getGalleryAccessCodeState,
} from "../app/lib/gallery.server";
import {
  authenticateGalleryCode,
  getGallerySessionStorage,
  createGalleryCsrfToken,
  requireGalleryAccess,
} from "../app/lib/gallery-auth.server";
import { getSession, commitSession } from "../app/lib/session.server";
import { computeCredentialVersion } from "../app/lib/auth.server";
import { getGalleryActivity, getGalleryActivitySummaries } from "../app/lib/gallery-activity.server";
import { activityExclusionCookie, isBrowserExcluded } from "../app/lib/activity-preferences.server";
import { action as dashboardAction, loader as dashboardLoader } from "../app/routes/admin/dashboard";
import { action as publicViewAction } from "../app/routes/api/public-page-view";
import { loader as publicStatisticsLoader } from "../app/routes/admin/statistics";
import { createDefaultPortfolioContent, getPublicPortfolioContent } from "../app/lib/portfolio-content.server";
import { getPortfolioProjectUrl } from "../app/lib/localized-urls";
import { getPublicStatistics, recordPublicPageView } from "../app/lib/public-statistics.server";
import { configureReview, getAdminReviews, getClientReviews, setReviewEnabled } from "../app/lib/gallery-client-tools.server";
import { attachGallery, authorizeGroupGallery, createGroup, deleteGroup, detachGallery, getGroupMembers, moveGroupGallery, setGroupCode } from "../app/lib/gallery-groups.server";
import { generateGalleryCode, hashGalleryCode, encryptGalleryCode, getGallerySession, galleryReviewToken, requireGalleryGroupAccess } from "../app/lib/gallery-auth.server";
import { action as reviewAction } from "../app/routes/api/gallery-review";
import { action as favoritesPhotos } from "../app/routes/api/gallery-photos";
import { formatGalleryDate } from "../app/lib/gallery-client-tools.shared";
import { getNotificationSettings, saveNotificationSettings, collectNotifications } from "../app/lib/notifications.server";

function createRouteArgs(request: Request, params: Record<string, string> = {}) {
  const url = new URL(request.url);
  return {
    request,
    params,
    context: new RouterContextProvider(),
    url,
    pattern: url.pathname,
  };
}

describe("Admin Galleries Management (CRUD, Code Rotation, Concurrency, Quarantine Deletion)", () => {
  let tmpDir: string;
  let testDbPath: string;
  let testMediaPath: string;
  let testImportPath: string;
  let adminCookie: string;
  let csrfToken: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "parallax-admin-galleries-test-"));
    testDbPath = path.join(tmpDir, "gallery.sqlite");
    testMediaPath = path.join(tmpDir, "gallery-media");
    testImportPath = path.join(tmpDir, "gallery-import");

    fs.mkdirSync(testMediaPath, { recursive: true, mode: 0o700 });
    fs.mkdirSync(testImportPath, { recursive: true, mode: 0o700 });

    process.env.GALLERY_DB_PATH = testDbPath;
    process.env.GALLERY_MEDIA_PATH = testMediaPath;
    process.env.GALLERY_IMPORT_PATH = testImportPath;
    process.env.GALLERY_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.GALLERY_CODE_ENCRYPTION_KEY = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    process.env.RATE_LIMIT_DB_PATH = path.join(tmpDir, "ratelimit.sqlite");
    process.env.RATE_LIMIT_SECRET = "test-rate-limit-secret-32-chars-long!";
    process.env.SITE_CONTENT_PATH = path.join(tmpDir, "site-content.json");
    process.env.SITE_MEDIA_PATH = path.join(tmpDir, "site-media");
    process.env.PORTFOLIO_CONTENT_PATH = path.join(tmpDir, "portfolio-content.json");
    process.env.PORTFOLIO_MEDIA_PATH = path.join(tmpDir, "portfolio-media");
    fs.mkdirSync(process.env.SITE_MEDIA_PATH, { recursive: true, mode: 0o700 });
    fs.mkdirSync(process.env.PORTFOLIO_MEDIA_PATH, { recursive: true, mode: 0o700 });
    process.env.PUBLIC_SITE_URL = "http://127.0.0.1:3000";
    process.env.TRUST_PROXY = "true";
    process.env.ADMIN_SESSION_SECRET = "admin-session-secret-at-least-32-chars-long!";
    process.env.ADMIN_PASSWORD_HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$c29tZWhhc2g";

    // Create valid admin session
    csrfToken = crypto.randomUUID();
    const session = await getSession();
    session.set("adminId", crypto.randomUUID());
    session.set("credentialVersion", computeCredentialVersion());
    session.set("csrfToken", csrfToken);
    session.set("createdAt", Date.now());
    session.set("expiresAt", Date.now() + 8 * 3600 * 1000);
    adminCookie = await commitSession(session);
  });

  afterEach(() => {
    closeGalleryDb();
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  function createVideoFixture(original?: Buffer) {
    const { gallery, plainCode } = createGallery({
      title: "Galerie vidéo",
      clientName: "Client",
      projectDate: "2026-11-03",
    });
    const mediaId = crypto.randomUUID();
    const directory = path.join(testMediaPath, gallery.id);
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, mediaId);
    if (original) fs.writeFileSync(file, original);
    const now = Date.now();
    const db = getGalleryDb();
    db.prepare(`
      INSERT INTO gallery_media (
        id, gallery_id, media_type, sort_order, original_filename,
        mime_type, file_size, content_hash, is_ready, created_at, updated_at
      ) VALUES (?, ?, 'video', 0, 'film.mp4', 'video/mp4', ?, ?, 1, ?, ?)
    `).run(mediaId, gallery.id, original?.length ?? 0, mediaId, now, now);
    db.prepare("UPDATE galleries SET status = 'published', expires_at = ? WHERE id = ?")
      .run(now + 86_400_000, gallery.id);
    return { gallery, plainCode, mediaId, file };
  }

  async function clientCookie(code: string) {
    const session = await getGallerySessionStorage().getSession();
    const token = createGalleryCsrfToken();
    session.set("csrfToken", token);
    const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
      headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
    }), code, token, session);
    if (!auth.success) throw new Error(auth.error);
    return auth;
  }

  it("downloads only authorized selected photos, ignoring duplicates, videos and removed or foreign photos", async () => {
    const { gallery, plainCode, mediaId } = createVideoFixture(Buffer.from("video"));
    const other = createVideoFixture(Buffer.from("other"));
    const db = getGalleryDb();
    const photos = ["selected.jpg", "not-selected.jpg", "removed.jpg", "foreign.jpg"].map((name, index) => {
      const id = crypto.randomUUID();
      const galleryId = index === 3 ? other.gallery.id : gallery.id;
      fs.writeFileSync(path.join(testMediaPath, galleryId, id), name);
      db.prepare(`INSERT INTO gallery_media (id,gallery_id,media_type,sort_order,original_filename,mime_type,file_size,content_hash,is_ready,created_at,updated_at)
        VALUES (?,?,'photo',?,?,'image/jpeg',?,?,1,?,?)`).run(id, galleryId, index + 1, name, name.length, id, Date.now(), Date.now());
      return id;
    });
    db.prepare("DELETE FROM gallery_media WHERE id=?").run(photos[2]);
    const auth = await clientCookie(plainCode);
    const inputs = new URLSearchParams({ ids: [photos[0], photos[0], photos[2], photos[3], mediaId].join(",") });
    const request = (route: string) => new Request("http://127.0.0.1:3000/api/gallery/" + gallery.public_id + "/" + route, {
      method: "POST", headers: { Cookie: auth.sessionCookie, Origin: "http://127.0.0.1:3000" }, body: inputs,
    });
    const params = { publicId: gallery.public_id };
    const selection = await favoritesPhotos(createRouteArgs(request("photos"), params));
    expect((await selection.json()).photos.map((item: { id: string }) => item.id)).toEqual([photos[0]]);
    const prepared = await favoritesDownload(createRouteArgs(request("download"), params));
    expect(prepared.status).toBe(200);
    const { href } = await prepared.json();
    const otherSession = await clientCookie(plainCode);
    const forbidden = await zipLoader(createRouteArgs(new Request("http://127.0.0.1:3000" + href, { headers: { Cookie: otherSession.sessionCookie } }), params));
    expect(forbidden.status).toBe(404);
    const zip = await zipLoader(createRouteArgs(new Request("http://127.0.0.1:3000" + href, { headers: { Cookie: auth.sessionCookie } }), params));
    expect(zip.status).toBe(200);
    const contents = Buffer.from(await zip.arrayBuffer()).toString("utf8");
    expect(contents).toContain("Favorites/selected.jpg");
    expect(contents).not.toContain("Photos/selected.jpg");
    for (const name of ["not-selected", "removed.jpg", "foreign.jpg", "film.mp4"]) expect(contents).not.toContain(name);
  });

  it("records selected review versions, rejects stale or invalid decisions, and retains removed content history", async () => {
    const { gallery, plainCode, mediaId } = createVideoFixture(Buffer.from("video"));
    const auth = await clientCookie(plainCode);
    const request = new Request("http://127.0.0.1:3000/api/gallery/" + gallery.public_id + "/review", { headers: { Cookie: auth.sessionCookie } });
    const token = galleryReviewToken(await getGallerySession(request));
    const notificationSettings = getNotificationSettings();
    saveNotificationSettings({ ...notificationSettings, enabled: true, recipients: ["team@example.com"], events: { ...notificationSettings.events, changes: true, approved: true } });
    const send = (revision: number, decision: string, comment = "", csrf = token, excluded = false) => reviewAction(createRouteArgs(new Request(request.url, {
      method: "POST", headers: { Cookie: auth.sessionCookie + (excluded ? "; " + activityExclusionCookie(true).split(";")[0] : ""), Origin: "http://127.0.0.1:3000" },
      body: new URLSearchParams({ csrfToken: csrf, kind: "video", id: mediaId, revision: String(revision), decision, comment, timecode: decision === "changes" ? "01:23" : "" }),
    }), { publicId: gallery.public_id }));
    expect(getClientReviews(gallery.id)).toEqual([]);
    configureReview(gallery.id, "video", mediaId, "enable", 1);
    expect((await send(1, "approved")).status).toBe(409);
    setReviewEnabled(gallery.id, true);
    expect((await send(1, "changes")).status).toBe(400);
    expect((await send(1, "approved", "", "invalid")).status).toBe(403);
    expect((await send(1, "changes", "Corriger le début", token, true)).status).toBe(200);
    expect((await send(1, "changes", "Corriger le début")).status).toBe(200);
    expect((await send(1, "approved")).status).toBe(409);
    configureReview(gallery.id, "video", mediaId, "reopen", 1);
    expect((await send(1, "approved")).status).toBe(409);
    expect((await send(2, "approved")).status).toBe(200);
    collectNotifications(Date.now(), []);
    expect(getGalleryDb().prepare("SELECT kind FROM notification_events").all()).toEqual([{ kind: "approved" }]);
    getGalleryDb().prepare("DELETE FROM gallery_media WHERE id=?").run(mediaId);
    expect(getClientReviews(gallery.id)).toEqual([]);
    expect(getAdminReviews(gallery.id)[0]).toMatchObject({ available: false, history: [
      expect.objectContaining({ revision: 2, decision: "approved" }),
      expect.objectContaining({ revision: 1, decision: "changes", comment: "Corriger le début", timecode: "01:23" }),
    ] });
  });

  it("checks group membership, publication, expiration, code revocation and individual codes on every access", async () => {
    const first = createVideoFixture(Buffer.from("first"));
    const second = createVideoFixture(Buffer.from("second"));
    const group = createGroup("Client");
    const anotherGroup = createGroup("Other");
    attachGallery(group, first.gallery.id);
    attachGallery(group, second.gallery.id);
    expect(() => attachGallery(anotherGroup, first.gallery.id)).toThrow();
    authorizeGroupGallery(group, first.gallery.id, true);
    const code = generateGalleryCode().replace("PARALLAX-", "PARALLAX-GROUPE-");
    setGroupCode(group, hashGalleryCode(code), encryptGalleryCode(code));
    const auth = await clientCookie(code);
    expect(auth.group).toBe(true);
    const request = new Request("http://127.0.0.1:3000/fr/groupe/" + group, { headers: { Cookie: auth.sessionCookie } });
    expect((await requireGalleryGroupAccess(request, group)).name).toBe("Client");
    expect((await requireGalleryAccess(request, first.gallery.public_id, first.mediaId, true)).gallery.id).toBe(first.gallery.id);
    await expect(requireGalleryAccess(request, second.gallery.public_id, undefined, true)).rejects.toMatchObject({ status: 401 });
    authorizeGroupGallery(group, second.gallery.id, true);
    moveGroupGallery(group, second.gallery.id, -1);
    expect(getGroupMembers(group, true).map(item => item.id)).toEqual([second.gallery.id, first.gallery.id]);
    const independent = createGallery({ title: "Independent", clientName: "Client", projectDate: "2026-11-03" }).gallery;
    const adminList = await listLoader(createRouteArgs(new Request("http://127.0.0.1:3000/admin/galleries", { headers: { Cookie: adminCookie } })));
    const listing = await adminList.json();
    expect(listing.groups).toContainEqual({ id: group, name: "Client", memberIds: [second.gallery.id, first.gallery.id] });
    expect(listing.groups.flatMap((item: { memberIds: string[] }) => item.memberIds)).not.toContain(independent.id);
    expect(listing.galleries).toContainEqual(expect.objectContaining({ id: independent.id }));

    getGalleryDb().prepare("UPDATE galleries SET expires_at=? WHERE id=?").run(Date.now() - 1, first.gallery.id);
    await expect(requireGalleryAccess(request, first.gallery.public_id, undefined, true)).rejects.toMatchObject({ status: 401 });
    detachGallery(group, second.gallery.id);
    await expect(requireGalleryAccess(request, second.gallery.public_id, undefined, true)).rejects.toMatchObject({ status: 401 });
    attachGallery(group, second.gallery.id);
    authorizeGroupGallery(group, second.gallery.id, true);
    setGroupCode(group, null, null);
    await expect(requireGalleryAccess(request, second.gallery.public_id, undefined, true)).rejects.toMatchObject({ status: 401 });
    deleteGroup(group);
    const individual = await clientCookie(second.plainCode);
    expect((await requireGalleryAccess(new Request(request.url, { headers: { Cookie: individual.sessionCookie } }), second.gallery.public_id, second.mediaId, true)).gallery.id).toBe(second.gallery.id);
    expect(formatGalleryDate("2026-11-26", "fr")).toBe("26 novembre 2026");
    expect(formatGalleryDate("2026-11-26", "en")).toBe("26 November 2026");
  });

  it("counts FR and EN public views by stable project, excludes bots and team browsers and protects admin statistics", async () => {
    const portfolio = createDefaultPortfolioContent();
    const published = portfolio.projects[0];
    published.status = "published";
    published.title = { fr: "Documentaire test", en: "Test documentary" };
    const coverId = crypto.randomUUID();
    published.coverImageId = coverId;
    portfolio.media[coverId] = { imageId: coverId, ownerType: "project", ownerId: published.id, mediaSlot: "cover", originalWidth: 640, originalHeight: 480, originalFormat: "jpeg", variants: [{ name: "640p", width: 640, height: 480, avifSize: 1024, webpSize: 1024 }], createdAt: Date.now() };
    fs.writeFileSync(process.env.PORTFOLIO_CONTENT_PATH!, JSON.stringify(portfolio));
    const { publicProjects, publicCategories } = getPublicPortfolioContent();
    const project = publicProjects[0];
    const record = (pathname: string, extra: Record<string, string> = {}) => publicViewAction(createRouteArgs(new Request("http://127.0.0.1:3000/api/statistics/view", {
      method: "POST", headers: { Origin: "http://127.0.0.1:3000", "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", ...extra },
      body: new URLSearchParams({ pathname }),
    })));
    await record(getPortfolioProjectUrl(project, "fr", publicCategories));
    await record(getPortfolioProjectUrl(project, "en", publicCategories));
    await record("/fr");
    await record("/fr/galerie/private");
    await record("/admin/dashboard");
    await record("/fr/projets/no-such-category");
    await record("/en", { "User-Agent": "Googlebot" });
    await record("/en", { "Sec-Purpose": "prefetch" });
    const forbidden = await record("/en", { Origin: "https://example.invalid" });
    expect(forbidden.status).toBe(403);
    const preference = await dashboardAction(createRouteArgs(new Request("http://127.0.0.1:3000/admin/dashboard", {
      method: "POST", headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" },
      body: new URLSearchParams({ csrfToken, excluded: "true" }),
    })));
    expect(preference.status).toBe(303);
    const cookie = preference.headers.get("Set-Cookie")!.split(";")[0];
    expect(isBrowserExcluded(new Request("http://127.0.0.1:3000/fr", { headers: { Cookie: cookie } }))).toBe(true);
    await record("/fr", { Cookie: cookie });
    const statsUrl = "http://127.0.0.1:3000/admin/statistics?days=7";
    await expect(publicStatisticsLoader(createRouteArgs(new Request(statsUrl)))).rejects.toMatchObject({ status: 303 });
    const result = await publicStatisticsLoader(createRouteArgs(new Request(statsUrl, { headers: { Cookie: adminCookie } })));
    const stats = await result.json();
    expect(stats.total).toBe(3);
    expect(stats.daily).toHaveLength(7);
    expect(stats.projects).toEqual([expect.objectContaining({ id: project.id, views: 2 })]);
    const browserRequest = new Request("http://127.0.0.1:3000/api/statistics/view", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" } });
    for (const days of [10, 40, 100]) {
      expect(recordPublicPageView(browserRequest, "/en", new Date(Date.now() - days * 86_400_000))).toBe(true);
    }
    expect(getPublicStatistics(7).total).toBe(3);
    expect(getPublicStatistics(30).total).toBe(4);
    expect(getPublicStatistics(30).daily).toHaveLength(30);
    expect(getPublicStatistics(90).total).toBe(5);
    expect(getPublicStatistics(90).daily).toHaveLength(90);
    const dashboard = await dashboardLoader(createRouteArgs(new Request("http://127.0.0.1:3000/admin/dashboard", { headers: { Cookie: adminCookie + "; " + cookie } })));
    const dashboardData = await dashboard.json();
    expect(dashboardData.excluded).toBe(true);
    expect(dashboardData.storage.dataBytes).toBeGreaterThan(0);
    expect(dashboardData.storage.volumes.length).toBeGreaterThan(0);
    expect(dashboardData.storage.volumes.every((volume: { total: number; free: number }) => volume.total > 0 && volume.free >= 0)).toBe(true);
    const reset = await dashboardAction(createRouteArgs(new Request("http://127.0.0.1:3000/admin/dashboard", {
      method: "POST", headers: { Cookie: adminCookie + "; " + cookie, Origin: "http://127.0.0.1:3000" },
      body: new URLSearchParams({ csrfToken, excluded: "false" }),
    })));
    expect(reset.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("excludes new gallery visits and downloads without changing the existing history or delivery", async () => {
    const original = Buffer.from("original-film-content");
    const { gallery, plainCode, mediaId } = createVideoFixture(original);
    const session = await getGallerySessionStorage().getSession();
    const token = createGalleryCsrfToken();
    session.set("csrfToken", token);
    const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
      headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
    }), plainCode, token, session);
    if (!auth.success) throw new Error("Fixture client login failed");
    const params = { publicId: gallery.public_id, mediaId };
    const galleryUrl = "http://127.0.0.1:3000/fr/galerie/" + gallery.public_id;
    const downloadUrl = "http://127.0.0.1:3000/api/gallery/" + gallery.public_id + "/download/original/" + mediaId;
    const normal = auth.sessionCookie.split(";")[0];
    await clientGalleryLoader(createRouteArgs(new Request(galleryUrl, { headers: { Cookie: normal } }), params));
    const excluded = normal + "; " + activityExclusionCookie(true).split(";")[0];
    await clientGalleryLoader(createRouteArgs(new Request(galleryUrl, { headers: { Cookie: excluded } }), params));
    const transfer = await originalLoader(createRouteArgs(new Request(downloadUrl, { headers: { Cookie: excluded } }), params));
    expect(Buffer.from(await transfer.arrayBuffer())).toEqual(original);
    expect(getGalleryActivitySummaries()[gallery.id]).toMatchObject({ visits: 1, downloads: 0 });
    const dashboard = await dashboardLoader(createRouteArgs(new Request("http://127.0.0.1:3000/admin/dashboard", { headers: { Cookie: adminCookie } })));
    expect((await dashboard.json()).recentGalleries).toEqual([expect.objectContaining({ id: gallery.id, title: gallery.title })]);
    const ordinary = await originalLoader(createRouteArgs(new Request(downloadUrl, { headers: { Cookie: normal } }), params));
    await ordinary.arrayBuffer();
    expect(getGalleryActivitySummaries()[gallery.id]).toMatchObject({ visits: 1, downloads: 1, completed: 1 });
  });

  describe("Gallery video playback and posters", () => {
    it("tracks customer activity, completed and cancelled transfers, and ignores previews and HEAD requests", async () => {
      const original = Buffer.from("00000018667479706d70343200000000", "hex");
      const { gallery, plainCode, mediaId } = createVideoFixture(original);
      const form = new FormData();
      form.set("platform", "Instagram"); form.set("format", "Reel"); form.set("title", "Film");
      const postId = saveSocialPost(gallery.id, form);
      reuseGalleryMedia(gallery.id, postId, [mediaId]);
      setSocialPostStatus(gallery.id, postId, "published");
      const session = await getGallerySessionStorage().getSession();
      const token = createGalleryCsrfToken();
      session.set("csrfToken", token);
      const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
      }), plainCode, token, session);
      if (!auth.success) throw new Error("Fixture client login failed");
      const headers = { Cookie: auth.sessionCookie, "CF-IPCountry": "BE", "CF-IPCity": "Ath" };
      const params = { publicId: gallery.public_id, mediaId, postId };
      const base = `http://127.0.0.1:3000/api/gallery/${gallery.public_id}`;
      const request = (url: string, method = "GET") => new Request(url, { headers, method });
      await clientGalleryLoader(createRouteArgs(request(`http://127.0.0.1:3000/fr/galerie/${gallery.public_id}`), params));
      const preview = await clientMediaLoader(createRouteArgs(request(`${base}/media/${mediaId}`), params));
      await preview.arrayBuffer();
      const originalUrl = `${base}/download/original/${mediaId}`;
      await originalLoader(createRouteArgs(request(originalUrl, "HEAD"), params));
      const downloaded = await originalLoader(createRouteArgs(request(originalUrl), params));
      expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(original);
      const cancelled = await originalLoader(createRouteArgs(request(originalUrl), params));
      await cancelled.body!.cancel();
      const zip = await zipLoader(createRouteArgs(request(`${base}/download?type=all`), params));
      expect(Buffer.from(await zip.arrayBuffer()).includes(original)).toBe(true);
      const social = await socialMediaLoader(createRouteArgs(request(`${base}/social/${postId}`), params));
      expect(Buffer.from(await social.arrayBuffer()).includes(original)).toBe(true);
      const adminZip = await socialMediaLoader(createRouteArgs(new Request(`http://127.0.0.1:3000/api/admin/galleries/${gallery.id}/social/${postId}`, { headers: { Cookie: adminCookie } }), { id: gallery.id, postId }));
      await adminZip.arrayBuffer();
      const summary = getGalleryActivitySummaries()[gallery.id];
      expect(summary).toMatchObject({ visits: 1, downloads: 4, completed: 3, interrupted: 1, historical: 0 });
      const events = getGalleryActivity(gallery.id, 0).events;
      expect(events).toHaveLength(5);
      expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: "video", label: "film.mp4", status: "completed", bytes: original.length, country: "BE", city: "Ath" }),
        expect.objectContaining({ kind: "video", status: "interrupted" }),
        expect.objectContaining({ kind: "all", status: "completed", item_count: 1 }),
        expect.objectContaining({ kind: "social", label: "Instagram · Film", status: "completed" }),
      ]));
      const stats = await activityLoader(createRouteArgs(new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}/statistics`, { headers: { Cookie: adminCookie } }), { id: gallery.id }));
      expect((await stats.json()).summary).toEqual(summary);
    });

    it("recovers historical download logs without inventing dates or duplicating repeated imports", () => {
      const { gallery, mediaId } = createVideoFixture(Buffer.from("video"));
      const log = path.join(tmpDir, "server.log");
      const snapshot = path.join(tmpDir, "snapshot");
      const envFile = path.join(tmpDir, "production.env");
      const src = path.resolve("../../scripts/gallery-activity-history.mjs");
      const original = `GET /api/gallery/${gallery.public_id}/download/original/${mediaId} 200 5 - 1.000 ms`;
      fs.writeFileSync(log, [original, original, `GET /fr/galerie/${gallery.public_id} 200 - - 7.0 ms`, `GET /api/gallery/${gallery.public_id}/download?type=photos 200 - - 3.0 ms`, `HEAD /api/gallery/${gallery.public_id}/download?type=all 200 - - 3.0 ms`, `GET /api/gallery/${gallery.public_id}/media/${mediaId} 200 5 - 1.000 ms`, `GET /api/gallery/${gallery.public_id}/download?type=all 404 - - 1.000 ms`].join("\n") + "\n");
      fs.writeFileSync(envFile, `GALLERY_DB_PATH=${testDbPath}\n`);
      execFileSync(process.execPath, [src, "snapshot", log, snapshot]);
      getGalleryDb().prepare("UPDATE gallery_schema SET applied_at=? WHERE version=8").run(Date.now() + 1000);
      execFileSync(process.execPath, [src, "import", snapshot, envFile]);
      execFileSync(process.execPath, [src, "import", snapshot, envFile]);
      expect(getGalleryActivitySummaries()[gallery.id]).toMatchObject({ visits: 1, downloads: 3, historical: 3, completed: 0, lastDownload: null });
      expect(getGalleryActivity(gallery.id, 0).events.every(event => event.occurred_at === null && event.status === "historical")).toBe(true);
    });
    it("serves private preview ranges while keeping the original URL and downloads stable", async () => {
      const original = Buffer.from("original-film-content");
      const { gallery, plainCode, mediaId } = createVideoFixture(original);
      const clientStorage = getGallerySessionStorage();
      const clientSession = await clientStorage.getSession();
      const token = createGalleryCsrfToken();
      clientSession.set("csrfToken", token);
      const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
      }), plainCode, token, clientSession);
      if (!auth.success) throw new Error("Fixture client login failed");

      const params = { publicId: gallery.public_id, mediaId };
      const playback = `http://127.0.0.1:3000/api/gallery/${gallery.public_id}/media/${mediaId}`;
      const previewUrl = playback + "?variant=preview";
      const headers = { Cookie: auth.sessionCookie };
      const page = () => clientGalleryLoader(createRouteArgs(new Request(
        `http://127.0.0.1:3000/fr/galerie/${gallery.public_id}`, { headers },
      ), params)).then((response) => response.json());
      const missing = await clientMediaLoader(createRouteArgs(new Request(playback, { headers }), params));
      expect(Buffer.from(await missing.arrayBuffer())).toEqual(original);
      expect((await page()).videos[0].hasVideoPreview).toBe(false);
      expect((await clientMediaLoader(createRouteArgs(new Request(previewUrl, { headers }), params))).status).toBe(404);

      const preview = path.join(testMediaPath, ...galleryVideoPreviewSegments(gallery.id, mediaId));
      fs.mkdirSync(path.dirname(preview), { recursive: true });
      fs.writeFileSync(preview, "preview");

      expect((await page()).videos[0].hasVideoPreview).toBe(true);
      await expect(clientMediaLoader(createRouteArgs(new Request(previewUrl), params))).rejects.toMatchObject({ status: 401 });
      const range = await clientMediaLoader(createRouteArgs(new Request(previewUrl, {
        headers: { ...headers, Range: "bytes=1-3" },
      }), params));
      expect(range.status).toBe(206);
      expect(range.headers.get("Content-Range")).toBe("bytes 1-3/7");
      expect(range.headers.get("Content-Type")).toBe("video/mp4");
      expect(range.headers.get("Cache-Control")).toContain("no-store");
      expect(await range.text()).toBe("rev");

      const previousPlayback = await clientMediaLoader(createRouteArgs(new Request(playback, { headers }), params));
      expect(Buffer.from(await previousPlayback.arrayBuffer())).toEqual(original);

      const download = await originalLoader(createRouteArgs(new Request(
        `http://127.0.0.1:3000/api/gallery/${gallery.public_id}/download/original/${mediaId}`, { headers },
      ), params));
      expect(Buffer.from(await download.arrayBuffer())).toEqual(original);
      expect(download.headers.get("Content-Disposition")).toContain('filename="film.mp4"');
    });

    it("accepts an oriented 60 MP JPEG poster and keeps the generated image within 1920 px", async () => {
      const { gallery, mediaId } = createVideoFixture();
      const original = await sharp({
        create: { width: 9504, height: 6336, channels: 3, background: "#ddbb99" },
      }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
      const body = new FormData();
      body.set("csrfToken", csrfToken);
      body.set("file", new Blob([new Uint8Array(original)], { type: "image/jpeg" }), "photo-haute-definition.jpg");
      const res = await posterAction(createRouteArgs(new Request(
        `http://127.0.0.1:3000/api/admin/galleries/${gallery.id}/media/${mediaId}/poster`,
        { method: "POST", headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" }, body },
      ), { id: gallery.id, mediaId }));
      expect(await res.json()).toEqual({ success: true, revision: 1 });
      expect(res.status).toBe(200);
      const output = path.join(testMediaPath, gallery.id, ".posters", mediaId, "1.webp");
      const meta = await sharp(output).metadata();
      expect([meta.width, meta.height]).toEqual([1280, 1920]);
      expect(meta.exif).toBeUndefined();
    }, 30_000);

    const ffmpegAvailable = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0
      && spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status === 0;

    it.runIf(ffmpegAvailable)("generates a smaller, playable MP4 after an authenticated admin action", async () => {
      const source = path.join(tmpDir, "source.mp4");
      execFileSync("ffmpeg", [
        "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=60",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
        "-t", "0.3", "-filter_threads", "1", "-threads", "2",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-c:a", "aac", source,
      ]);
      const original = fs.readFileSync(source);
      const { gallery, mediaId, file } = createVideoFixture(original);
      const url = `http://127.0.0.1:3000/admin/galleries/${gallery.id}`;
      const params = { id: gallery.id };
      const makeRequest = (token: string) => new Request(url, {
        method: "POST",
        headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" },
        body: new URLSearchParams({ intent: "generate_video_preview", mediaId, csrfToken: token }),
      });

      expect((await editAction(createRouteArgs(makeRequest("invalid"), params))).status).toBe(403);
      expect(getGalleryVideoPreviewStatus(gallery.id, mediaId).state).toBe("missing");
      expect((await editAction(createRouteArgs(makeRequest(csrfToken), params))).status).toBe(202);
      await vi.waitFor(() => {
        expect(getGalleryVideoPreviewStatus(gallery.id, mediaId)).not.toEqual({ state: "processing" });
      }, { timeout: 12_000 });
      expect(getGalleryVideoPreviewStatus(gallery.id, mediaId)).toEqual({ state: "ready" });

      const output = path.join(testMediaPath, ...galleryVideoPreviewSegments(gallery.id, mediaId));
      const media = JSON.parse(execFileSync("ffprobe", [
        "-v", "error", "-show_streams", "-of", "json", output,
      ], { encoding: "utf8" })) as { streams: Record<string, unknown>[] };
      expect(media.streams).toEqual(expect.arrayContaining([
        expect.objectContaining({ codec_name: "h264", width: 1280, height: 720, pix_fmt: "yuv420p", avg_frame_rate: "30/1" }),
        expect.objectContaining({ codec_name: "aac" }),
      ]));
      expect(fs.statSync(output).size).toBeLessThan(original.length);
      expect(fs.readFileSync(file)).toEqual(original);
      expect((await editAction(createRouteArgs(makeRequest(csrfToken), params))).status).toBe(200);
    }, 30_000);

    it.runIf(ffmpegAvailable)("compresses a vertical social video, serves the private preview, preserves the original ZIP and cleans up the preview", async () => {
      const source = path.join(tmpDir, "reel.mp4");
      execFileSync("ffmpeg", [
        "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=60",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
        "-t", "0.3", "-filter_threads", "1", "-threads", "2",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-c:a", "aac", source,
      ]);
      const original = fs.readFileSync(source);
      const { gallery, plainCode, mediaId, file } = createVideoFixture(original);
      const fields = new FormData();
      fields.set("platform", "Instagram"); fields.set("format", "Reel"); fields.set("title", "Reel");
      const postId = saveSocialPost(gallery.id, fields);
      reuseGalleryMedia(gallery.id, postId, [mediaId]);
      setSocialPostStatus(gallery.id, postId, "published");
      const asset = getSocialPost(gallery.id, postId).assets[0];
      const assetId = asset.id;
      const adminUrl = `http://127.0.0.1:3000/admin/galleries/${gallery.id}/social?post=${postId}`;
      const params = { id: gallery.id };
      const makeRequest = (token: string) => new Request(adminUrl, {
        method: "POST", headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" },
        body: new URLSearchParams({ intent: "generateVideoPreview", postId, assetId, csrfToken: token }),
      });
      expect((await socialAction(createRouteArgs(makeRequest("bad"), params))).status).toBe(403);
      expect(getSocialVideoPreviewStatus(gallery.id, postId, assetId)).toEqual({ state: "missing" });
      expect((await socialAction(createRouteArgs(makeRequest(csrfToken), params))).status).toBe(202);
      expect(startGalleryVideoPreview(gallery.id, mediaId)).toBe("busy");
      expect(() => deleteSocialAsset(gallery.id, postId, assetId)).toThrow("compression vidéo");
      await vi.waitFor(() => {
        expect(getSocialVideoPreviewStatus(gallery.id, postId, assetId)).not.toEqual({ state: "processing" });
      }, { timeout: 12_000 });
      expect(getSocialVideoPreviewStatus(gallery.id, postId, assetId)).toEqual({ state: "ready" });
      const adminData = await (await socialAdminLoader(createRouteArgs(new Request(adminUrl, { headers: { Cookie: adminCookie } }), params))).json();
      expect(adminData.videoPreviews[assetId]).toEqual({ state: "ready" });
      const output = path.join(testMediaPath, ...socialVideoPreviewSegments(gallery.id, postId, assetId));
      const preview = fs.readFileSync(output);
      expect(preview.length).toBeLessThan(original.length);
      const media = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", output], { encoding: "utf8" }));
      expect(media.streams).toEqual(expect.arrayContaining([
        expect.objectContaining({ codec_name: "h264", width: 720, height: 1280, pix_fmt: "yuv420p", avg_frame_rate: "30/1" }),
        expect.objectContaining({ codec_name: "aac" }),
      ]));
      const session = await getGallerySessionStorage().getSession();
      const token = createGalleryCsrfToken();
      session.set("csrfToken", token);
      const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
      }), plainCode, token, session);
      if (!auth.success) throw new Error("Fixture client login failed");
      const clientParams = { publicId: gallery.public_id, postId, assetId };
      const playback = `http://127.0.0.1:3000/api/gallery/${gallery.public_id}/social/${postId}/${assetId}`;
      const headers = { Cookie: auth.sessionCookie };
      await expect(socialMediaLoader(createRouteArgs(new Request(playback + "?variant=preview"), clientParams))).rejects.toMatchObject({ status: 401 });
      const range = await socialMediaLoader(createRouteArgs(new Request(playback + "?variant=preview", { headers: { ...headers, Range: "bytes=0-99" } }), clientParams));
      expect(range.status).toBe(206);
      expect(range.headers.get("Content-Type")).toBe("video/mp4");
      expect(Buffer.from(await range.arrayBuffer())).toEqual(preview.subarray(0, 100));
      expect(getSocialPost(gallery.id, postId).assets[0].hasVideoPreview).toBe(true);
      const unchanged = await socialMediaLoader(createRouteArgs(new Request(playback, { headers }), clientParams));
      expect(Buffer.from(await unchanged.arrayBuffer())).toEqual(original);
      const zipResponse = await socialMediaLoader(createRouteArgs(new Request(playback.split("/").slice(0, -1).join("/"), { headers }), { publicId: gallery.public_id, postId }));
      const zip = Buffer.from(await zipResponse.arrayBuffer());
      expect(zip.includes(original)).toBe(true);
      expect(fs.readFileSync(file)).toEqual(original);
      deleteSocialAsset(gallery.id, postId, assetId);
      expect(fs.existsSync(output)).toBe(false);
      expect(fs.readFileSync(file)).toEqual(original);
    }, 30_000);

    it.runIf(ffmpegAvailable)("generates and caches the first video frame as a private cover without requiring compression", async () => {
      const source = path.join(tmpDir, "cover-source.mp4");
      execFileSync("ffmpeg", [
        "-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=1080x1920:d=0.3:r=30",
        "-f", "lavfi", "-i", "color=blue:s=1080x1920:d=0.3:r=30",
        "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-filter_complex_threads", "1",
        "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", source,
      ]);
      const original = fs.readFileSync(source);
      const { gallery, plainCode, mediaId, file } = createVideoFixture(original);
      const form = new FormData();
      form.set("platform", "Instagram"); form.set("format", "Reel"); form.set("title", "Couverture");
      const postId = saveSocialPost(gallery.id, form);
      reuseGalleryMedia(gallery.id, postId, [mediaId]);
      setSocialPostStatus(gallery.id, postId, "published");
      const assetId = getSocialPost(gallery.id, postId).assets[0].id;
      const poster = path.join(testMediaPath, ...socialVideoPosterSegments(gallery.id, postId, assetId));
      const params = { publicId: gallery.public_id, postId, assetId };
      const url = `http://127.0.0.1:3000/api/gallery/${gallery.public_id}/social/${postId}/${assetId}?variant=poster`;
      await expect(socialMediaLoader(createRouteArgs(new Request(url), params))).rejects.toMatchObject({ status: 401 });
      expect(fs.existsSync(poster)).toBe(false);
      const session = await getGallerySessionStorage().getSession();
      const token = createGalleryCsrfToken();
      session.set("csrfToken", token);
      const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
      }), plainCode, token, session);
      if (!auth.success) throw new Error("Fixture client login failed");
      const request = () => socialMediaLoader(createRouteArgs(new Request(url, { headers: { Cookie: auth.sessionCookie } }), params));
      const responses = await Promise.all([request(), request()]);
      const images = await Promise.all(responses.map(async response => {
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("image/jpeg");
        expect(response.headers.get("Cache-Control")).toContain("no-store");
        return Buffer.from(await response.arrayBuffer());
      }));
      expect(images[0]).toEqual(images[1]);
      const metadata = await sharp(images[0]).metadata();
      expect([metadata.width, metadata.height]).toEqual([540, 960]);
      const { channels } = await sharp(images[0]).stats();
      expect(channels[0].mean).toBeGreaterThan(200);
      expect(channels[2].mean).toBeLessThan(30);
      expect(getSocialVideoPreviewStatus(gallery.id, postId, assetId).state).toBe("missing");
      const modified = fs.statSync(poster).mtimeMs;
      await (await request()).arrayBuffer();
      expect(fs.statSync(poster).mtimeMs).toBe(modified);
      setSocialPostStatus(gallery.id, postId, "archived");
      expect((await request()).status).toBe(404);
      deleteSocialAsset(gallery.id, postId, assetId);
      expect(fs.existsSync(poster)).toBe(false);
      expect(fs.readFileSync(file)).toEqual(original);
    }, 30_000);

    it("uploads, selects from the gallery, replaces and removes a video cover, includes cover.jpg in the ZIP and preserves originals", async () => {
      const original = Buffer.from("00000018667479706d70343200000000", "hex");
      const { gallery, plainCode, mediaId, file } = createVideoFixture(original);
      const form = new FormData();
      form.set("platform", "Instagram"); form.set("format", "Reel"); form.set("title", "Cover");
      const postId = saveSocialPost(gallery.id, form);
      reuseGalleryMedia(gallery.id, postId, [mediaId]);
      setSocialPostStatus(gallery.id, postId, "published");
      const assetId = getSocialPost(gallery.id, postId).assets[0].id;
      const params = { id: gallery.id, postId, assetId };
      const url = `http://127.0.0.1:3000/api/admin/galleries/${gallery.id}/social/${postId}/${assetId}/cover`;
      const png = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "red" } }).png().toBuffer();
      const upload = (token: string, bytes = png) => {
        const body = new FormData();
        body.set("csrfToken", token);
        body.set("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "poster.png");
        return socialCoverAction(createRouteArgs(new Request(url, { method: "POST", headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" }, body }), params));
      };
      expect((await upload("invalid")).status).toBe(403);
      expect((await upload(csrfToken, Buffer.from("invalid image"))).status).toBe(415);
      expect((await upload(csrfToken)).status).toBe(200);
      const first = getSocialPost(gallery.id, postId).assets[0].customCover;
      expect(first?.size).toBeGreaterThan(0);
      const blue = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "blue" } }).png().toBuffer();
      expect((await upload(csrfToken, blue)).status).toBe(200);
      expect(getSocialPost(gallery.id, postId).assets[0].customCover?.revision).not.toBe(first?.revision);

      const photoId = crypto.randomUUID();
      const photo = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#00ff00" } }).jpeg().toBuffer();
      const photoPath = path.join(testMediaPath, gallery.id, photoId);
      fs.writeFileSync(photoPath, photo);
      const now = Date.now();
      const insertPhoto = getGalleryDb().prepare(`INSERT INTO gallery_media (
        id, gallery_id, media_type, sort_order, original_filename,
        mime_type, file_size, content_hash, is_ready, created_at, updated_at
      ) VALUES (?, ?, 'photo', 1, 'couverture.jpg', 'image/jpeg', ?, ?, 1, ?, ?)`);
      insertPhoto.run(photoId, gallery.id, photo.length, photoId, now, now);
      const other = createGallery({ title: "Autre galerie", clientName: "Client", projectDate: "2026-11-03" }).gallery;
      const foreignId = crypto.randomUUID();
      insertPhoto.run(foreignId, other.id, photo.length, foreignId, now, now);
      const choose = (id: string, token = csrfToken) => socialCoverAction(createRouteArgs(new Request(url, {
        method: "POST", headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" },
        body: new URLSearchParams({ csrfToken: token, mediaId: id }),
      }), params));
      expect((await choose(photoId, "invalid")).status).toBe(403);
      expect((await choose(mediaId)).status).toBe(404);
      expect((await choose(foreignId)).status).toBe(404);
      expect((await choose(photoId)).status).toBe(200);
      expect(fs.readFileSync(photoPath)).toEqual(photo);
      expect(getSocialPost(gallery.id, postId).assets).toHaveLength(1);
      const session = await getGallerySessionStorage().getSession();
      const token = createGalleryCsrfToken();
      session.set("csrfToken", token);
      const auth = await authenticateGalleryCode(new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: { Origin: "http://127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" },
      }), plainCode, token, session);
      if (!auth.success) throw new Error("Fixture client login failed");
      const clientParams = { publicId: gallery.public_id, postId, assetId };
      const base = `http://127.0.0.1:3000/api/gallery/${gallery.public_id}/social/${postId}`;
      const coverUrl = `${base}/${assetId}?variant=poster`;
      await expect(socialMediaLoader(createRouteArgs(new Request(coverUrl), clientParams))).rejects.toMatchObject({ status: 401 });
      const headers = { Cookie: auth.sessionCookie };
      const image = await socialMediaLoader(createRouteArgs(new Request(coverUrl, { headers }), clientParams));
      expect(image.status).toBe(200);
      const coverBytes = Buffer.from(await image.arrayBuffer());
      const { channels } = await sharp(coverBytes).stats();
      expect(channels[1].mean).toBeGreaterThan(200);
      const zipResponse = await socialMediaLoader(createRouteArgs(new Request(base, { headers }), { publicId: gallery.public_id, postId }));
      const zip = Buffer.from(await zipResponse.arrayBuffer());
      expect(zip.includes(Buffer.from("cover.jpg"))).toBe(true);
      expect(zip.includes(coverBytes)).toBe(true);
      expect(zip.includes(original)).toBe(true);
      const remove = await socialAction(createRouteArgs(new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}/social?post=${postId}`, {
        method: "POST", headers: { Cookie: adminCookie, Origin: "http://127.0.0.1:3000" },
        body: new URLSearchParams({ intent: "removeCover", postId, assetId, csrfToken }),
      }), { id: gallery.id }));
      expect(remove.status).toBe(200);
      expect(fs.existsSync(path.join(testMediaPath, ...socialVideoCoverSegments(gallery.id, postId, assetId)))).toBe(false);
      expect(getSocialPost(gallery.id, postId).assets[0].customCover).toBeUndefined();
      expect(fs.readFileSync(file)).toEqual(original);
    }, 30_000);
  });

  describe("Galleries List (/admin/galleries)", () => {
    it("requires admin session and returns empty list initially", async () => {
      const request = new Request("http://127.0.0.1:3000/admin/galleries", {
        headers: { Cookie: adminCookie },
      });

      const response = await listLoader(createRouteArgs(request));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.galleries).toBeDefined();
      expect(data.galleries.length).toBe(0);
    });

    it("returns created galleries with photo/video counts", async () => {
      createGallery({
        title: "Mariage A",
        clientName: "Client A",
        projectDate: "2026-05-10",
      });

      const request = new Request("http://127.0.0.1:3000/admin/galleries", {
        headers: { Cookie: adminCookie },
      });

      const response = await listLoader(createRouteArgs(request));
      const data = await response.json();
      expect(data.galleries.length).toBe(1);
      expect(data.galleries[0].title).toBe("Mariage A");
      expect(data.galleries[0].codeVersion).toBe(1);
    });
  });

  describe("Create Gallery (/admin/galleries/new)", () => {
    it("returns importRootPath matching configured GALLERY_IMPORT_PATH", async () => {
      const request = new Request("http://127.0.0.1:3000/admin/galleries/new", {
        headers: { Cookie: adminCookie },
      });
      const response = await newLoader(createRouteArgs(request));
      const data = await response.json();
      expect(data.importRootPath).toBe(testImportPath);
    });

    it("creates a gallery, generates access code, and redirects to edit page", async () => {
      const body = new URLSearchParams({
        csrfToken,
        title: "Projet Nouveau",
        clientName: "Maxime & Sophie",
        projectDate: "2026-09-12",
        location: "Namur",
        introFr: "Voici vos souvenirs.",
        signatureFr: "Maxime & Ludovic",
      });

      const request = new Request("http://127.0.0.1:3000/admin/galleries/new", {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      const response = await newAction(createRouteArgs(request));
      expect(response.status).toBe(303);

      const location = response.headers.get("Location");
      expect(location).toMatch(/^\/admin\/galleries\/[0-9a-fA-F-]+$/);

      const galleryId = location?.split("/").pop();
      const gallery = getGalleryById(galleryId!);
      expect(gallery).toBeDefined();
      expect(gallery?.title).toBe("Projet Nouveau");
      expect(gallery?.client_name).toBe("Maxime & Sophie");
    });
  });

  describe("Edit Gallery (/admin/galleries/:id)", () => {
    it("returns importRootPath matching configured GALLERY_IMPORT_PATH", async () => {
      const { gallery } = createGallery({
        title: "Test Import Path Gallery",
        clientName: "Client Path",
        projectDate: "2026-06-01",
      });
      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });
      const response = await editLoader(createRouteArgs(request, { id: gallery.id }));
      const data = await response.json();
      expect(data.importRootPath).toBe(testImportPath);
    });
    it("updates editorial metadata and increments revision", async () => {
      const { gallery } = createGallery({
        title: "Projet Initial",
        clientName: "Client Initial",
        projectDate: "2026-04-01",
      });

      const body = new URLSearchParams({
        csrfToken,
        intent: "update_info",
        revision: String(gallery.revision),
        title: "Projet Modifié",
        clientName: "Client Modifié",
        projectDate: "2026-04-02",
        location: "Liège",
        introFr: "Nouvelle intro",
      });

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      const response = await editAction(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const updated = getGalleryById(gallery.id);
      expect(updated?.title).toBe("Projet Modifié");
      expect(updated?.revision).toBe(gallery.revision + 1);
    });

    it("returns 409 Conflict when revision does not match (optimistic concurrency)", async () => {
      const { gallery } = createGallery({
        title: "Conflit Test",
        clientName: "Client Conflit",
        projectDate: "2026-04-01",
      });

      // Submit with stale revision (e.g. revision 99)
      const body = new URLSearchParams({
        csrfToken,
        intent: "update_info",
        revision: "99",
        title: "Ecrasement Impossible",
        clientName: "Client",
        projectDate: "2026-04-01",
      });

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      const response = await editAction(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(409);

      const data = await response.json();
      expect(data.error).toContain("Conflit de révision (409)");
    });

    it("rotates access code, reveals new code to admin, and updates version", async () => {
      const { gallery } = createGallery({
        title: "Rotation Test",
        clientName: "Client Rotation",
        projectDate: "2026-04-01",
      });

      const body = new URLSearchParams({
        csrfToken,
        intent: "rotate_code",
      });

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      const response = await editAction(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.success).toContain("Nouveau code généré : PARALLAX-");
    });

    it("requires future expiration date and at least one ready media item to publish", async () => {
      const { gallery } = createGallery({
        title: "Publication Test",
        clientName: "Client Pub",
        projectDate: "2026-04-01",
      });

      // Attempt to publish without expiration date -> fails with 400
      const bodyNoDate = new URLSearchParams({
        csrfToken,
        intent: "publish",
        revision: String(gallery.revision),
      });

      const reqNoDate = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyNoDate.toString(),
      });

      const resNoDate = await editAction(createRouteArgs(reqNoDate, { id: gallery.id }));
      expect(resNoDate.status).toBe(400);

      // Attempt to publish with future date but 0 ready media -> fails with 400
      const futureDate = new Date(Date.now() + 86400000 * 30).toISOString().split("T")[0];
      const bodyNoMedia = new URLSearchParams({
        csrfToken,
        intent: "publish",
        revision: String(gallery.revision),
        expiresAt: futureDate,
      });

      const reqNoMedia = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyNoMedia.toString(),
      });

      const resNoMedia = await editAction(createRouteArgs(reqNoMedia, { id: gallery.id }));
      expect(resNoMedia.status).toBe(400);
      const dataNoMedia = await resNoMedia.json();
      expect(dataNoMedia.error).toContain("aucun media pret");
    });

    it("deletes gallery and quarantines storage when title confirmation is exact", async () => {
      const { gallery } = createGallery({
        title: "Galerie A Détruire",
        clientName: "Client Del",
        projectDate: "2026-04-01",
      });

      // Wrong confirmation title -> fails with 400
      const bodyWrong = new URLSearchParams({
        csrfToken,
        intent: "delete_gallery",
        confirmTitle: "Mauvais Nom",
      });

      const reqWrong = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyWrong.toString(),
      });

      const resWrong = await editAction(createRouteArgs(reqWrong, { id: gallery.id }));
      expect(resWrong.status).toBe(400);

      // Exact confirmation title -> deletes and redirects to /admin/galleries
      const bodyExact = new URLSearchParams({
        csrfToken,
        intent: "delete_gallery",
        confirmTitle: "Galerie A Détruire",
      });

      const reqExact = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyExact.toString(),
      });

      const resExact = await editAction(createRouteArgs(reqExact, { id: gallery.id }));
      expect(resExact.status).toBe(303);
      expect(resExact.headers.get("Location")).toBe("/admin/galleries");

      expect(getGalleryById(gallery.id)).toBeUndefined();
    });
  });

  describe("Admin Preview (/admin/galleries/:id/preview)", () => {
    it("renders gallery preview for authenticated admin without needing client code", async () => {
      const { gallery } = createGallery({
        title: "Galerie Preview Admin",
        clientName: "Client Preview",
        projectDate: "2026-04-01",
      });

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}/preview`, {
        headers: { Cookie: adminCookie },
      });

      const response = await previewLoader(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.gallery.title).toBe("Galerie Preview Admin");
      expect(data.gallery.publicId).toBe(gallery.public_id);
      expect(data.galleryId).toBe(gallery.id);
    });
  });

  describe("Gallery Access Code Unavailability Resilience and Explicit Rotation", () => {
    it("opens edit page with available code when key and code are valid", async () => {
      const { gallery, plainCode } = createGallery({
        title: "Galerie Code Valide",
        clientName: "Client Valide",
        projectDate: "2026-07-01",
      });

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });

      const response = await editLoader(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.codeStatus).toBe("available");
      expect(data.accessCode).toBe(plainCode);
      expect(data.codeVersion).toBe(1);
      expect(data.codeWarning).toBeNull();
      expect(data.gallery.title).toBe("Galerie Code Valide");
    });

    it("opens edit page with unavailable code when encryption key is changed, without mutating database", async () => {
      const { gallery } = createGallery({
        title: "Galerie Clé Modifiée",
        clientName: "Client Clé",
        projectDate: "2026-07-01",
      });

      // Switch encryption key to simulate copied database or key rotation in environment
      const originalKey = process.env.GALLERY_CODE_ENCRYPTION_KEY;
      process.env.GALLERY_CODE_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

      try {
        const db = getGalleryDb();
        const codeRowBefore = db.prepare("SELECT * FROM gallery_codes WHERE gallery_id = ?").get(gallery.id);
        const galleryRowBefore = db.prepare("SELECT * FROM galleries WHERE id = ?").get(gallery.id);

        const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
          headers: { Cookie: adminCookie },
        });

        const response = await editLoader(createRouteArgs(request, { id: gallery.id }));
        expect(response.status).toBe(200);

        const data = await response.json();
        expect(data.codeStatus).toBe("unavailable");
        expect(data.accessCode).toBeNull();
        expect(data.codeVersion).toBe(1);
        expect(data.codeWarning).toContain("Le code d'accès actuel ne peut pas être affiché avec la clé active");
        expect(data.gallery.title).toBe("Galerie Clé Modifiée");

        // Verify zero mutation in database during GET
        const codeRowAfter = db.prepare("SELECT * FROM gallery_codes WHERE gallery_id = ?").get(gallery.id);
        const galleryRowAfter = db.prepare("SELECT * FROM galleries WHERE id = ?").get(gallery.id);
        expect(codeRowAfter).toEqual(codeRowBefore);
        expect(galleryRowAfter).toEqual(galleryRowBefore);
      } finally {
        process.env.GALLERY_CODE_ENCRYPTION_KEY = originalKey;
      }
    });

    it("opens edit page with unavailable code when encrypted code string is malformed or corrupted", async () => {
      const { gallery } = createGallery({
        title: "Galerie Code Corrompu",
        clientName: "Client Corrompu",
        projectDate: "2026-07-01",
      });

      const db = getGalleryDb();
      db.prepare("UPDATE gallery_codes SET code_encrypted = 'invalid-hex-corrupted' WHERE gallery_id = ?").run(gallery.id);

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });

      const response = await editLoader(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.codeStatus).toBe("unavailable");
      expect(data.accessCode).toBeNull();
      expect(data.codeWarning).toBeTruthy();
    });

    it("opens edit page with unavailable code when gallery_codes row is completely absent", async () => {
      const { gallery } = createGallery({
        title: "Galerie Sans Ligne Code",
        clientName: "Client Sans Code",
        projectDate: "2026-07-01",
      });

      const db = getGalleryDb();
      db.prepare("DELETE FROM gallery_codes WHERE gallery_id = ?").run(gallery.id);

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });

      const response = await editLoader(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const data = await response.json();
      expect(data.codeStatus).toBe("unavailable");
      expect(data.accessCode).toBeNull();
      expect(data.codeVersion).toBe(1);
      expect(data.codeWarning).toContain("Aucun code d'accès n'est enregistré pour cette galerie");
    });

    it("executes standard GET and .data GET requests without any mutation of galleries, codes, revisions, or media", async () => {
      const { gallery } = createGallery({
        title: "Galerie Immuable GET",
        clientName: "Client Immuable",
        projectDate: "2026-07-01",
      });

      const db = getGalleryDb();
      const snapBefore = {
        gallery: db.prepare("SELECT * FROM galleries WHERE id = ?").get(gallery.id),
        code: db.prepare("SELECT * FROM gallery_codes WHERE gallery_id = ?").get(gallery.id),
        mediaCount: (db.prepare("SELECT COUNT(*) as count FROM gallery_media WHERE gallery_id = ?").get(gallery.id) as { count: number }).count,
      };

      // Standard GET
      const standardReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });
      const standardRes = await editLoader(createRouteArgs(standardReq, { id: gallery.id }));
      expect(standardRes.status).toBe(200);

      // .data GET
      const dataReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}.data`, {
        headers: { Cookie: adminCookie },
      });
      const dataRes = await editLoader(createRouteArgs(dataReq, { id: gallery.id }));
      expect(dataRes.status).toBe(200);

      const snapAfter = {
        gallery: db.prepare("SELECT * FROM galleries WHERE id = ?").get(gallery.id),
        code: db.prepare("SELECT * FROM gallery_codes WHERE gallery_id = ?").get(gallery.id),
        mediaCount: (db.prepare("SELECT COUNT(*) as count FROM gallery_media WHERE gallery_id = ?").get(gallery.id) as { count: number }).count,
      };

      expect(snapAfter).toEqual(snapBefore);
    });

    it("allows editorial updates via update_info even when the access code is unavailable", async () => {
      const { gallery } = createGallery({
        title: "Titre Avant Modif",
        clientName: "Client Avant Modif",
        projectDate: "2026-07-01",
      });

      // Break code to simulate unavailable state
      const db = getGalleryDb();
      db.prepare("UPDATE gallery_codes SET code_encrypted = 'corrupted:ciphertext:tag' WHERE gallery_id = ?").run(gallery.id);

      const body = new URLSearchParams({
        csrfToken,
        intent: "update_info",
        revision: String(gallery.revision),
        title: "Titre Après Modif Sans Code",
        clientName: "Client Modifié Avec Succès",
        projectDate: "2026-07-02",
        location: "Namur",
      });

      const request = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      const response = await editAction(createRouteArgs(request, { id: gallery.id }));
      expect(response.status).toBe(200);

      const updated = getGalleryById(gallery.id);
      expect(updated?.title).toBe("Titre Après Modif Sans Code");
      expect(updated?.client_name).toBe("Client Modifié Avec Succès");
      expect(updated?.location).toBe("Namur");
      expect(updated?.revision).toBe(gallery.revision + 1);
    });

    it("rotates code explicitly on demand: restores availability, issues valid client code, revokes old access, and increments version", async () => {
      const { gallery } = createGallery({
        title: "Galerie Pour Régénération",
        clientName: "Client Rotation",
        projectDate: "2026-07-01",
      });

      // Break current code in DB
      const db = getGalleryDb();
      db.prepare("UPDATE gallery_codes SET code_encrypted = 'bad:cipher:tag' WHERE gallery_id = ?").run(gallery.id);

      // Verify loader sees it as unavailable
      const checkReq1 = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });
      const checkRes1 = await editLoader(createRouteArgs(checkReq1, { id: gallery.id }));
      const checkData1 = await checkRes1.json();
      expect(checkData1.codeStatus).toBe("unavailable");

      // Request rotation explicitly via rotate_code
      const body = new URLSearchParams({
        csrfToken,
        intent: "rotate_code",
      });

      const rotateReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });

      const rotateRes = await editAction(createRouteArgs(rotateReq, { id: gallery.id }));
      expect(rotateRes.status).toBe(200);
      const rotateData = await rotateRes.json();
      expect(rotateData.success).toMatch(/Nouveau code généré : (PARALLAX-[A-Z0-9-]+)\. Les anciennes sessions ont été révoquées\./);

      const match = rotateData.success.match(/PARALLAX-[A-Z0-9-]+/);
      const newPlainCode = match![0];

      // Re-query loader: code is now available, plaintext matches, version incremented
      const checkReq2 = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        headers: { Cookie: adminCookie },
      });
      const checkRes2 = await editLoader(createRouteArgs(checkReq2, { id: gallery.id }));
      const checkData2 = await checkRes2.json();
      expect(checkData2.codeStatus).toBe("available");
      expect(checkData2.accessCode).toBe(newPlainCode);
      expect(checkData2.codeVersion).toBe(2);
      expect(checkData2.codeWarning).toBeNull();

      // Publish gallery with future expiration to verify client authentication with newly generated code
      db.prepare("UPDATE galleries SET status = 'published', expires_at = ? WHERE id = ?").run(
        Date.now() + 24 * 3600 * 1000,
        gallery.id
      );

      // Test that client authentication succeeds with the newly generated code
      const clientStorage = getGallerySessionStorage();
      const clientSession = await clientStorage.getSession();
      const clientCsrf = createGalleryCsrfToken();
      clientSession.set("csrfToken", clientCsrf);

      const authReq = new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: {
          Origin: "http://127.0.0.1:3000",
          "x-forwarded-for": "127.0.0.1",
        },
      });
      const authResult = await authenticateGalleryCode(authReq, newPlainCode, clientCsrf, clientSession);
      if (!authResult.success) {
        throw new Error(`Authentication failed unexpectedly: ${authResult.error}`);
      }
      expect(authResult.publicId).toBe(gallery.public_id);
      expect(authResult.sessionCookie).toBeTruthy();
    });

    it("rejects unauthenticated requests to edit loader and action", async () => {
      const { gallery } = createGallery({
        title: "Galerie Protégée",
        clientName: "Client Protégé",
        projectDate: "2026-07-01",
      });

      const unauthLoaderReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`);
      await expect(editLoader(createRouteArgs(unauthLoaderReq, { id: gallery.id }))).rejects.toSatisfy((err: unknown) => {
        if (err instanceof Response) {
          return err.status === 303 || err.status === 401;
        }
        return false;
      });

      const body = new URLSearchParams({
        csrfToken: "fake-csrf",
        intent: "rotate_code",
      });
      const unauthActionReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });
      await expect(editAction(createRouteArgs(unauthActionReq, { id: gallery.id }))).rejects.toSatisfy((err: unknown) => {
        if (err instanceof Response) {
          return err.status === 303 || err.status === 401;
        }
        return false;
      });
    });

    it("rejects rotate_code action requests with invalid Origin or invalid CSRF without any mutation", async () => {
      const { gallery } = createGallery({
        title: "Galerie Sécurité Action",
        clientName: "Client Sécurité",
        projectDate: "2026-07-01",
      });

      const db = getGalleryDb();
      const codeRowBefore = db.prepare("SELECT * FROM gallery_codes WHERE gallery_id = ?").get(gallery.id);

      // 1. Invalid Origin
      const bodyValidCsrf = new URLSearchParams({
        csrfToken,
        intent: "rotate_code",
      });
      const badOriginReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://evil-attacker.com",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyValidCsrf.toString(),
      });
      const badOriginRes = await editAction(createRouteArgs(badOriginReq, { id: gallery.id }));
      expect(badOriginRes.status).toBe(403);

      // 2. Invalid CSRF
      const bodyBadCsrf = new URLSearchParams({
        csrfToken: "invalid-csrf-token",
        intent: "rotate_code",
      });
      const badCsrfReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: bodyBadCsrf.toString(),
      });
      const badCsrfRes = await editAction(createRouteArgs(badCsrfReq, { id: gallery.id }));
      expect(badCsrfRes.status).toBe(403);

      // Verify database unchanged
      const codeRowAfter = db.prepare("SELECT * FROM gallery_codes WHERE gallery_id = ?").get(gallery.id);
      expect(codeRowAfter).toEqual(codeRowBefore);
    });
  });

  describe("Gallery Access Code Regressions PR #17 (Points 1, 2, 3)", () => {
    it("invalidates pre-existing client sessions when regenerating after gallery_codes row deletion (Point 1 Regression)", async () => {
      // 1. Create a gallery and publish it with future expiration
      const { gallery, plainCode: initialPlainCode } = createGallery({
        title: "Galerie Régression Session",
        clientName: "Client Session",
        projectDate: "2026-08-01",
      });

      const db = getGalleryDb();
      const mediaId = crypto.randomUUID();
      const now = Date.now();
      db.prepare("UPDATE galleries SET status = 'published', expires_at = ? WHERE id = ?").run(
        now + 86400000,
        gallery.id
      );
      db.prepare(`
        INSERT INTO gallery_media (
          id, gallery_id, media_type, sort_order, original_filename,
          mime_type, file_size, content_hash, is_ready, created_at, updated_at
        ) VALUES (?, ?, 'photo', 1, 'session-test.jpg', 'image/jpeg', 2048, 'hash-session-test', 1, ?, ?)
      `).run(mediaId, gallery.id, now, now);

      // Verify initial code version is 1 in both galleries and gallery_codes
      const initialGalRow = db.prepare("SELECT code_version FROM galleries WHERE id = ?").get(gallery.id) as { code_version: number };
      const initialCodeRow = db.prepare("SELECT version FROM gallery_codes WHERE gallery_id = ?").get(gallery.id) as { version: number };
      expect(initialGalRow.code_version).toBe(1);
      expect(initialCodeRow.version).toBe(1);

      // 2. Obtain a valid signed client session cookie for code version 1
      const clientStorage = getGallerySessionStorage();
      const clientSession1 = await clientStorage.getSession();
      const clientCsrf1 = createGalleryCsrfToken();
      clientSession1.set("csrfToken", clientCsrf1);

      const authReq1 = new Request("http://127.0.0.1:3000/fr/espace-client", {
        headers: {
          Origin: "http://127.0.0.1:3000",
          "x-forwarded-for": "127.0.0.1",
        },
      });
      const authResult1 = await authenticateGalleryCode(authReq1, initialPlainCode, clientCsrf1, clientSession1);
      if (!authResult1.success) {
        throw new Error(`Initial authentication failed: ${authResult1.error}`);
      }
      expect(authResult1.publicId).toBe(gallery.public_id);
      const originalClientCookie = authResult1.sessionCookie;

      // 3. Verify access works with this cookie before deletion
      const accessReqBefore = new Request("http://127.0.0.1:3000/api/gallery/media", {
        headers: { Cookie: originalClientCookie },
      });
      const accessBefore = await requireGalleryAccess(accessReqBefore, gallery.public_id, mediaId, true);
      expect(accessBefore.gallery.id).toBe(gallery.id);
      expect(accessBefore.media?.id).toBe(mediaId);

      // 4. Delete ONLY the gallery_codes row
      db.prepare("DELETE FROM gallery_codes WHERE gallery_id = ?").run(gallery.id);

      // 5. During absence: same client cookie is rejected with 401
      const accessReqDuring = new Request("http://127.0.0.1:3000/api/gallery/media", {
        headers: { Cookie: originalClientCookie },
      });
      await expect(
        requireGalleryAccess(accessReqDuring, gallery.public_id, mediaId, true)
      ).rejects.toSatisfy((err: unknown) => {
        return err instanceof Response && err.status === 401;
      });

      // 6. Submit real admin action intent=rotate_code with valid session, Origin, and CSRF
      const rotateBody = new URLSearchParams({
        csrfToken,
        intent: "rotate_code",
      });
      const rotateReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: rotateBody.toString(),
      });
      const rotateRes = await editAction(createRouteArgs(rotateReq, { id: gallery.id }));
      expect(rotateRes.status).toBe(200);
      const rotateData = await rotateRes.json();
      expect(rotateData.success).toMatch(/Nouveau code généré : (PARALLAX-[A-Z0-9-]+)\./);

      const newCodeMatch = rotateData.success.match(/PARALLAX-[A-Z0-9-]+/);
      const newPlainCode = newCodeMatch![0];

      // 7. Verify version advanced monotonically to 2 in both tables (NOT reset to 1)
      const afterRepairGalRow = db.prepare("SELECT code_version FROM galleries WHERE id = ?").get(gallery.id) as { code_version: number };
      const afterRepairCodeRow = db.prepare("SELECT version FROM gallery_codes WHERE gallery_id = ?").get(gallery.id) as { version: number };
      expect(afterRepairGalRow.code_version).toBe(2);
      expect(afterRepairCodeRow.version).toBe(2);

      // 8. AFTER REPAIR: The old client cookie MUST STILL BE REJECTED with 401
      const accessReqAfter = new Request("http://127.0.0.1:3000/api/gallery/media", {
        headers: { Cookie: originalClientCookie },
      });
      await expect(
        requireGalleryAccess(accessReqAfter, gallery.public_id, mediaId, true)
      ).rejects.toSatisfy((err: unknown) => {
        return err instanceof Response && err.status === 401;
      });

      // 9. AFTER REPAIR: The old access code MUST BE REJECTED
      const clientSessionOld = await clientStorage.getSession();
      const clientCsrfOld = createGalleryCsrfToken();
      clientSessionOld.set("csrfToken", clientCsrfOld);
      const oldCodeAuth = await authenticateGalleryCode(authReq1, initialPlainCode, clientCsrfOld, clientSessionOld);
      expect(oldCodeAuth.success).toBe(false);

      // 10. AFTER REPAIR: The new access code allows fresh client login
      const clientSessionNew = await clientStorage.getSession();
      const clientCsrfNew = createGalleryCsrfToken();
      clientSessionNew.set("csrfToken", clientCsrfNew);
      const newCodeAuth = await authenticateGalleryCode(authReq1, newPlainCode, clientCsrfNew, clientSessionNew);
      if (!newCodeAuth.success) {
        throw new Error(`Authentication with new code failed: ${newCodeAuth.error}`);
      }
      expect(newCodeAuth.publicId).toBe(gallery.public_id);
      expect(newCodeAuth.sessionCookie).toBeTruthy();

      // 11. AFTER REPAIR: New session cookie grants access to private media
      const accessReqNew = new Request("http://127.0.0.1:3000/api/gallery/media", {
        headers: { Cookie: newCodeAuth.sessionCookie },
      });
      const accessNew = await requireGalleryAccess(accessReqNew, gallery.public_id, mediaId, true);
      expect(accessNew.gallery.id).toBe(gallery.id);
      expect(accessNew.media?.id).toBe(mediaId);

      // 12. Test ordinary rotation on existing row: advances to 3
      const rotateReq2 = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
        method: "POST",
        headers: {
          Cookie: adminCookie,
          Origin: "http://127.0.0.1:3000",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: rotateBody.toString(),
      });
      const rotateRes2 = await editAction(createRouteArgs(rotateReq2, { id: gallery.id }));
      expect(rotateRes2.status).toBe(200);
      const galRow3 = db.prepare("SELECT code_version FROM galleries WHERE id = ?").get(gallery.id) as { code_version: number };
      const codeRow3 = db.prepare("SELECT version FROM gallery_codes WHERE gallery_id = ?").get(gallery.id) as { version: number };
      expect(galRow3.code_version).toBe(3);
      expect(codeRow3.version).toBe(3);

      // 13. Monotonicity under identical Date.now() timestamp
      const fixedTimestamp = 1750000000000;
      vi.spyOn(Date, "now").mockReturnValue(fixedTimestamp);
      try {
        const rotA = rotateGalleryCode(gallery.id);
        const rotB = rotateGalleryCode(gallery.id);
        expect(rotA.version).toBe(4);
        expect(rotB.version).toBe(5);
        const galRow5 = db.prepare("SELECT code_version FROM galleries WHERE id = ?").get(gallery.id) as { code_version: number };
        const codeRow5 = db.prepare("SELECT version FROM gallery_codes WHERE gallery_id = ?").get(gallery.id) as { version: number };
        expect(galRow5.code_version).toBe(5);
        expect(codeRow5.version).toBe(5);
      } finally {
        vi.restoreAllMocks();
      }

      // 14. Successive rotations preserve atomicity and transactional integrity
      const rotC = rotateGalleryCode(gallery.id);
      expect(rotC.version).toBe(6);
    });

    it("demonstrates counter-example: AES decryption failure in admin does NOT break client HMAC authentication (Point 2)", async () => {
      // 1. Create published gallery with valid code and media
      const { gallery, plainCode } = createGallery({
        title: "Galerie Contre-Exemple Chiffrement",
        clientName: "Client Contre-Exemple",
        projectDate: "2026-08-01",
      });

      const db = getGalleryDb();
      const mediaId = crypto.randomUUID();
      const now = Date.now();
      db.prepare("UPDATE galleries SET status = 'published', expires_at = ? WHERE id = ?").run(
        now + 86400000,
        gallery.id
      );
      db.prepare(`
        INSERT INTO gallery_media (
          id, gallery_id, media_type, sort_order, original_filename,
          mime_type, file_size, content_hash, is_ready, created_at, updated_at
        ) VALUES (?, ?, 'photo', 1, 'photo-ce.jpg', 'image/jpeg', 2048, 'hash-ce', 1, ?, ?)
      `).run(mediaId, gallery.id, now, now);

      // 2. Change ONLY GALLERY_CODE_ENCRYPTION_KEY to another valid 64-hex key, keeping GALLERY_SECRET unchanged
      const originalKey = process.env.GALLERY_CODE_ENCRYPTION_KEY;
      const alternateKey = crypto.randomBytes(32).toString("hex");
      process.env.GALLERY_CODE_ENCRYPTION_KEY = alternateKey;

      try {
        // 3. Admin loader sees code as unavailable with explicit decryption_failed reason and non-absolutist warning
        const adminReq = new Request(`http://127.0.0.1:3000/admin/galleries/${gallery.id}`, {
          headers: { Cookie: adminCookie },
        });
        const adminRes = await editLoader(createRouteArgs(adminReq, { id: gallery.id }));
        expect(adminRes.status).toBe(200);
        const adminData = await adminRes.json();
        expect(adminData.codeStatus).toBe("unavailable");
        expect(adminData.codeReason).toBe("decryption_failed");
        expect(adminData.accessCode).toBeNull();
        expect(adminData.codeWarning).toContain("Le code d'accès actuel ne peut pas être affiché avec la clé active");
        expect(adminData.codeWarning).toContain("Ce constat n'indique pas que l'accès client est interrompu");

        // 4. In contrast, client authentication with the original code STILL SUCCEEDS!
        const clientStorage = getGallerySessionStorage();
        const clientSession = await clientStorage.getSession();
        const clientCsrf = createGalleryCsrfToken();
        clientSession.set("csrfToken", clientCsrf);

        const clientReq = new Request("http://127.0.0.1:3000/fr/espace-client", {
          headers: {
            Origin: "http://127.0.0.1:3000",
            "x-forwarded-for": "127.0.0.1",
          },
        });
        const authResult = await authenticateGalleryCode(clientReq, plainCode, clientCsrf, clientSession);
        if (!authResult.success) {
          throw new Error(`Authentication should have succeeded: ${authResult.error}`);
        }
        expect(authResult.publicId).toBe(gallery.public_id);
        expect(authResult.sessionCookie).toBeTruthy();

        // 5. Client can access gallery private media
        const accessReq = new Request("http://127.0.0.1:3000/api/gallery/media", {
          headers: { Cookie: authResult.sessionCookie },
        });
        const accessResult = await requireGalleryAccess(accessReq, gallery.public_id, mediaId, true);
        expect(accessResult.gallery.id).toBe(gallery.id);
        expect(accessResult.media?.id).toBe(mediaId);
      } finally {
        process.env.GALLERY_CODE_ENCRYPTION_KEY = originalKey;
      }
    });

    it("propagates critical configuration error and sqlite errors without absorbing them (Point 3)", async () => {
      const { gallery } = createGallery({
        title: "Galerie Config Invalide",
        clientName: "Client Config",
        projectDate: "2026-08-01",
      });

      const originalKey = process.env.GALLERY_CODE_ENCRYPTION_KEY;

      // 1. Invalid configuration (invalid key format)
      try {
        process.env.GALLERY_CODE_ENCRYPTION_KEY = "invalid-config";
        // Must throw CRITICAL config error directly, NOT return status: "unavailable"
        expect(() => getGalleryAccessCodeState(gallery.id)).toThrowError(
          /CRITICAL: GALLERY_CODE_ENCRYPTION_KEY/
        );
      } finally {
        process.env.GALLERY_CODE_ENCRYPTION_KEY = originalKey;
      }

      // 2. In contrast, an alternate valid key returns status: "unavailable" cleanly without throwing
      const alternateValidKey = crypto.randomBytes(32).toString("hex");
      try {
        process.env.GALLERY_CODE_ENCRYPTION_KEY = alternateValidKey;
        const state = getGalleryAccessCodeState(gallery.id);
        expect(state.status).toBe("unavailable");
        expect(state.reason).toBe("decryption_failed");
        expect(state.code).toBeNull();
      } finally {
        process.env.GALLERY_CODE_ENCRYPTION_KEY = originalKey;
      }
    });
  });
});
