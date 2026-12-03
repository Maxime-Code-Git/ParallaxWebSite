// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Readable } from "node:stream";
import { closeGalleryDb, getGalleryDb } from "../app/lib/gallery-db.server";
import { createGallery } from "../app/lib/gallery.server";
import { recordGalleryVisit, trackGalleryDownload } from "../app/lib/gallery-activity.server";
import { activityExclusionCookie } from "../app/lib/activity-preferences.server";
import { collectNotifications, getNotificationHistory, getNotificationSettings, notificationTransport, processNotificationCycle, saveNotificationSettings, testNotificationSmtp } from "../app/lib/notifications.server";
import { type NotificationKind } from "../app/lib/notifications.shared";
import { SmtpDeliveryError } from "../app/lib/mailer.server";
import type { StorageVolume } from "../app/lib/admin-storage.server";

describe("Internal notifications", () => {
  let dir: string;
  let now: number;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "parallax-notifications-"));
    process.env.GALLERY_DB_PATH = path.join(dir, "gallery.sqlite");
    process.env.GALLERY_MEDIA_PATH = path.join(dir, "media");
    process.env.GALLERY_IMPORT_PATH = path.join(dir, "imports");
    fs.mkdirSync(process.env.GALLERY_MEDIA_PATH, { mode: 0o700 });
    fs.mkdirSync(process.env.GALLERY_IMPORT_PATH, { mode: 0o700 });
    process.env.GALLERY_SECRET = "0123456789abcdef".repeat(4);
    process.env.GALLERY_CODE_ENCRYPTION_KEY = "fedcba9876543210".repeat(4);
    process.env.ADMIN_SESSION_SECRET = "notification-test-secret-at-least-32-chars";
    process.env.PUBLIC_SITE_URL = "http://127.0.0.1:3000";
    process.env.TRUST_PROXY = "false";
    now = Date.now();
  });
  afterEach(() => {
    closeGalleryDb();
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function gallery(title = "Test galerie") {
    return createGallery({ title, clientName: "Client", projectDate: "2026-11-03" }).gallery;
  }
  function settings(kinds: NotificationKind[], recipients = ["one@example.com"]) {
    const current = getNotificationSettings();
    return saveNotificationSettings({ ...current, enabled: true, recipients, events: Object.fromEntries(Object.keys(current.events).map(kind => [kind, kinds.includes(kind as NotificationKind)])) as typeof current.events }, now);
  }
  function events() {
    return getGalleryDb().prepare("SELECT event_key,kind,gallery_id,title,details FROM notification_events ORDER BY event_key").all();
  }
  function request(excluded = false) {
    return new Request("http://127.0.0.1:3000/fr/galerie/test", { headers: excluded ? { Cookie: activityExclusionCookie(true).split(";")[0] } : {} });
  }
  async function download(id: string, excluded = false, complete = true) {
    const stream = trackGalleryDownload(request(excluded), Readable.from([Buffer.from("abc")]), { galleryId: id, kind: "photos", label: "photos.zip", itemCount: 1 }, 3);
    if (complete) await new Response(stream).arrayBuffer();
    else await stream.cancel();
  }

  it("defaults to disabled, validates recipients and records activation independently", () => {
    const initial = getNotificationSettings();
    expect(initial.enabled).toBe(false);
    expect(initial.expiryDays).toBe(7);
    expect(initial.recipients).toEqual([]);
    expect(Object.values(initial.events).every(value => !value)).toBe(true);
    expect(() => saveNotificationSettings({ ...initial, enabled: true, recipients: ["invalid@example.com,other@example.com"] }, now)).toThrow();
    expect(() => saveNotificationSettings({ ...initial, enabled: true, recipients: [] }, now)).toThrow();
    expect(() => saveNotificationSettings({ ...initial, expiryDays: 0 }, now)).toThrow();
    const active = settings(["first_visit"], [" FIRST@example.com ", "first@example.com"]);
    expect(active.recipients).toEqual(["first@example.com"]);
    expect(active.activeSince.first_visit).toBe(now);
    expect(active.activeSince.first_download).toBeNull();
    expect(() => saveNotificationSettings(initial, now)).toThrow(/réglages ont changé/i);
  });

  it("uses only the first reliable outside visit and completed transfer, and never backfills old history", async () => {
    const existing = gallery("Previously viewed");
    const fresh = gallery("New");
    const excluded = gallery("Team");
    const old = now - 60_000;
    const db = getGalleryDb();
    db.prepare("INSERT INTO gallery_activity(gallery_id,kind,occurred_at,status) VALUES (?,'visit',?,'viewed')").run(existing.id, old);
    db.prepare("INSERT INTO gallery_activity(gallery_id,kind,occurred_at,finished_at,status) VALUES (?,'photos',?,?,'completed')").run(existing.id, old, old);
    db.prepare("INSERT INTO gallery_activity(gallery_id,kind,status) VALUES (?,'original','historical')").run(fresh.id);
    settings(["first_visit", "first_download"], ["one@example.com", "two@example.com"]);
    recordGalleryVisit(request(), existing.id);
    await download(existing.id);
    recordGalleryVisit(request(true), excluded.id);
    await download(excluded.id, true);
    recordGalleryVisit(request(), fresh.id);
    recordGalleryVisit(request(), fresh.id);
    await download(fresh.id, false, false);
    collectNotifications(Date.now());
    expect(events()).toEqual([expect.objectContaining({ kind: "first_visit", gallery_id: fresh.id })]);
    await download(fresh.id);
    await download(fresh.id);
    collectNotifications(Date.now());
    collectNotifications(Date.now() + 1);
    expect(events()).toHaveLength(2);
    expect(getNotificationHistory()).toHaveLength(4);
    expect(events().every(row => row.gallery_id === fresh.id)).toBe(true);
  });

  it("includes the external change request comment and video timecode", async () => {
    const item = gallery();
    settings(["changes"]);
    const db = getGalleryDb();
    db.prepare("INSERT INTO gallery_review_targets(gallery_id,target_id,kind,title) VALUES (?,'video','video','Film')").run(item.id);
    db.prepare("INSERT INTO gallery_review_events(gallery_id,target_id,kind,revision,decision,comment,timecode,occurred_at,notification_eligible) VALUES (?,'video','video',1,'changes','Retirer le plan','00:12',?,1)").run(item.id, now);
    const send = vi.fn(async (_message: Parameters<typeof notificationTransport>[0]) => "sent" as const);
    await processNotificationCycle(send, now);
    expect(send.mock.calls[0][0].text).toContain("Retirer le plan");
    expect(send.mock.calls[0][0].text).toContain("00:12");
    expect(send.mock.calls[0][0].text).toContain("Film");
  });

  it("keeps decisions independent, observes new expirations and rearms storage only after recovery", () => {
    const item = gallery();
    const db = getGalleryDb();
    const deadline = now + 5 * 86_400_000;
    db.prepare("UPDATE galleries SET status='published',expires_at=? WHERE id=?").run(deadline, item.id);
    settings(["expiry", "storage"]);
    const volume = (percent: number): StorageVolume => ({ id: "volume-1", labels: ["Galeries clients"], total: 100, free: percent, used: 100 - percent, low: percent <= 10 });
    collectNotifications(now, [volume(8)]);
    collectNotifications(now + 100, [volume(8)]);
    expect(events().filter(row => row.kind === "expiry")).toHaveLength(1);
    expect(events().filter(row => row.kind === "storage")).toHaveLength(1);
    collectNotifications(now + 200, [volume(20)]);
    collectNotifications(now + 300, [volume(8)]);
    expect(events().filter(row => row.kind === "storage")).toHaveLength(2);
    db.prepare("UPDATE galleries SET expires_at=? WHERE id=?").run(deadline + 86_400_000, item.id);
    collectNotifications(now + 400, [volume(8)]);
    expect(events().filter(row => row.kind === "expiry")).toHaveLength(2);
  });

  it("deduplicates across concurrent workers and skips disabled or removed destinatary deliveries", async () => {
    const item = gallery("New gallery");
    settings(["first_visit"], ["one@example.com", "two@example.com"]);
    recordGalleryVisit(request(), item.id);
    const started = Date.now();
    let release!: () => void;
    const send = vi.fn<NonNullable<Parameters<typeof processNotificationCycle>[0]>>(async () => { await new Promise<void>(resolve => { release = resolve; }); return "sent" as const; });
    const first = processNotificationCycle(send, started);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await processNotificationCycle(send, started + 30_000)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await first;
    const current = getNotificationSettings();
    saveNotificationSettings({ ...current, recipients: ["one@example.com"], events: { ...current.events, first_visit: false } }, started + 31_000);
    await processNotificationCycle(send, started + 60_000);
    expect(getNotificationHistory().map(row => row.status).sort()).toEqual(["sent", "skipped"]);
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0];
    expect(message).toHaveLength(1);
  });

  it("retries definite SMTP failures with stable IDs, but never repeats uncertain deliveries", async () => {
    const item = gallery();
    settings(["first_visit"]);
    recordGalleryVisit(request(), item.id);
    const start = Date.now();
    const send = vi.fn<NonNullable<Parameters<typeof processNotificationCycle>[0]>>();
    send.mockRejectedValueOnce(new SmtpDeliveryError("Rejected", "EAUTH")).mockRejectedValueOnce(new SmtpDeliveryError("Rejected", "EAUTH")).mockResolvedValueOnce("sent");
    await processNotificationCycle(send, start);
    expect(getNotificationHistory()[0]).toMatchObject({ status: "queued", attempts: 1 });
    expect(await processNotificationCycle(send, start + 30_000)).toBe(false);
    await processNotificationCycle(send, start + 60_000);
    await processNotificationCycle(send, start + 360_000);
    expect(getNotificationHistory()[0]).toMatchObject({ status: "sent", attempts: 3 });
    expect(new Set(send.mock.calls.map(([message]) => message.messageId)).size).toBe(1);
    expect(send.mock.calls[0][0].text).toContain("/admin/galleries/" + item.id + "/statistics");
    const next = gallery("Uncertain");
    recordGalleryVisit(request(), next.id);
    send.mockRejectedValueOnce(new SmtpDeliveryError("Timeout", "ETIMEDOUT", true));
    await processNotificationCycle(send, start + 400_000);
    await processNotificationCycle(send, start + 800_000);
    expect(getNotificationHistory().find(row => row.title === "Uncertain")).toMatchObject({ status: "uncertain", attempts: 1 });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("marks expired send leases as uncertain after restart and separates explicit SMTP tests", async () => {
    const item = gallery();
    settings(["first_visit"]);
    recordGalleryVisit(request(), item.id);
    collectNotifications(Date.now());
    const db = getGalleryDb();
    db.prepare("UPDATE notification_deliveries SET status='sending',attempts=1,lease_until=?,lease_id='dead-worker'").run(now - 1);
    const fake = vi.fn(async () => "sent" as const);
    expect(await processNotificationCycle(fake, Date.now())).toBe(false);
    expect(getNotificationHistory()[0]).toMatchObject({ status: "uncertain", attempts: 1 });
    expect(fake).not.toHaveBeenCalled();
    const result = await testNotificationSmtp(["one@example.com"], fake);
    expect(result).toEqual([{ recipient: "one@example.com", status: "sent" }]);
    expect(events()).toHaveLength(1);
    expect(await notificationTransport({ to: "one@example.com", subject: "Test", text: "Test", messageId: "<test@example.com>" })).toBe("simulated");
  });
});
