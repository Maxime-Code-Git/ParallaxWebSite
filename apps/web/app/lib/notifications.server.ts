import { createHash, randomUUID } from "node:crypto";
import { getGalleryDb } from "./gallery-db.server";
import { ENV } from "./env.server";
import { getStorageVolumes, type StorageVolume } from "./admin-storage.server";
import { sendNotificationEmail, SmtpDeliveryError } from "./mailer.server";
import { notificationKinds, notificationLabels, isNotificationEmail, type NotificationKind, type NotificationSettings, type NotificationSettingsInput } from "./notifications.shared";

const DAY = 86_400_000;
const SEND_INTERVAL = 30_000;
const LEASE_DURATION = 120_000;
const MAX_ATTEMPTS = 3;
const COLLECTION_LIMIT = 25;

function defaultSettings(): NotificationSettings {
  return {
    enabled: false, recipients: [], expiryDays: 7, storageFreePercent: 10, revision: 0,
    events: Object.fromEntries(notificationKinds.map(kind => [kind, false])) as NotificationSettings["events"],
    activeSince: Object.fromEntries(notificationKinds.map(kind => [kind, null])) as NotificationSettings["activeSince"],
  };
}

export function getNotificationSettings(): NotificationSettings {
  const row = getGalleryDb().prepare("SELECT config FROM notification_settings WHERE id=1").get() as { config: string } | undefined;
  return row ? JSON.parse(row.config) as NotificationSettings : defaultSettings();
}

export class NotificationSettingsError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

export function validateNotificationSettings(input: NotificationSettingsInput) {
  const recipients = [...new Set(input.recipients.map(email => email.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length > 10 || recipients.some(email => !isNotificationEmail(email))) throw new NotificationSettingsError("Saisissez jusqu'à 10 adresses e-mail valides.");
  if (input.enabled && recipients.length === 0) throw new NotificationSettingsError("Ajoutez au moins un destinataire avant d'activer les notifications.");
  if (!Number.isInteger(input.expiryDays) || input.expiryDays < 1 || input.expiryDays > 90) throw new NotificationSettingsError("Le délai d'expiration doit être compris entre 1 et 90 jours.");
  if (!Number.isInteger(input.storageFreePercent) || input.storageFreePercent < 1 || input.storageFreePercent > 95) throw new NotificationSettingsError("Le seuil de stockage doit être compris entre 1 et 95 %.");
  if (typeof input.enabled !== "boolean" || notificationKinds.some(kind => typeof input.events[kind] !== "boolean")) throw new NotificationSettingsError("Réglages invalides.");
  return recipients;
}

export function saveNotificationSettings(input: NotificationSettingsInput, now = Date.now()): NotificationSettings {
  const recipients = validateNotificationSettings(input);
  const db = getGalleryDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = getNotificationSettings();
    if (previous.revision !== input.revision) throw new NotificationSettingsError("Les réglages ont changé. Rechargez la page.", 409);
    const activeSince = { ...previous.activeSince };
    for (const kind of notificationKinds) {
      const active = input.enabled && input.events[kind];
      activeSince[kind] = active ? (previous.enabled && previous.events[kind] ? previous.activeSince[kind] ?? now : now) : null;
    }
    const settings = { ...input, recipients, activeSince, revision: previous.revision + 1 };
    db.prepare("INSERT INTO notification_settings(id,config) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config").run(JSON.stringify(settings));
    db.exec("COMMIT");
    return settings;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export interface NotificationEvent {
  event_key: string;
  kind: NotificationKind;
  gallery_id: string | null;
  title: string;
  details: string;
  admin_path: string;
  occurred_at: number;
  expiry_at: number | null;
  volume_key: string | null;
  storage_generation: number | null;
}

type EventInput = Omit<NotificationEvent, "expiry_at" | "volume_key" | "storage_generation"> & Partial<Pick<NotificationEvent, "expiry_at" | "volume_key" | "storage_generation">>;

function enabledSince(settings: NotificationSettings, kind: NotificationKind): number | null {
  return settings.enabled && settings.events[kind] ? settings.activeSince[kind] : null;
}

function enqueue(event: EventInput, settings: NotificationSettings, now: number) {
  const since = enabledSince(settings, event.kind);
  if (since === null || event.occurred_at < since || settings.recipients.length === 0) return;
  const db = getGalleryDb();
  const inserted = db.prepare(`INSERT OR IGNORE INTO notification_events(event_key,kind,gallery_id,title,details,admin_path,occurred_at,expiry_at,volume_key,storage_generation)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(event.event_key, event.kind, event.gallery_id, event.title, event.details, event.admin_path, event.occurred_at,
    event.expiry_at ?? null, event.volume_key ?? null, event.storage_generation ?? null);
  if (Number(inserted.changes) === 0) return;
  const insert = db.prepare("INSERT INTO notification_deliveries(event_key,recipient,next_attempt_at,updated_at) VALUES (?,?,?,?)");
  for (const recipient of settings.recipients) insert.run(event.event_key, recipient, now, now);
}

function collectFirstActivity(settings: NotificationSettings, kind: "first_visit" | "first_download", now: number) {
  const since = enabledSince(settings, kind);
  if (since === null) return;
  const visit = kind === "first_visit";
  // Only reliable, completed observations count. MIN is over the entire history, not just the active period.
  const timestamp = visit ? "occurred_at" : "finished_at";
  const predicate = visit ? "kind='visit' AND status='viewed'" : "kind!='visit' AND status='completed'";
  const rows = getGalleryDb().prepare(`SELECT g.id,g.title,first_activity.at FROM galleries g
    JOIN (SELECT gallery_id, MIN(${timestamp}) AS at FROM gallery_activity WHERE ${predicate} AND ${timestamp} IS NOT NULL GROUP BY gallery_id) first_activity ON first_activity.gallery_id=g.id
    WHERE first_activity.at>=? AND first_activity.at<=? AND NOT EXISTS (SELECT 1 FROM notification_events WHERE event_key=? || ':' || g.id)
    ORDER BY first_activity.at,g.id LIMIT ?`).all(since, now, kind, COLLECTION_LIMIT) as unknown as { id: string; title: string; at: number }[];
  for (const row of rows) enqueue({ event_key: kind + ":" + row.id, kind, gallery_id: row.id, title: row.title, details: "",
    admin_path: "/admin/galleries/" + row.id + "/statistics", occurred_at: row.at }, settings, now);
}

function collectReviews(settings: NotificationSettings, kind: "approved" | "changes", now: number) {
  const since = enabledSince(settings, kind);
  if (since === null) return;
  const rows = getGalleryDb().prepare(`SELECT e.id,e.gallery_id,e.occurred_at,e.comment,e.timecode,g.title,t.title AS content_title,
      'review:' || e.gallery_id || ':' || e.kind || ':' || e.target_id || ':' || e.revision || ':' || e.occurred_at AS event_key
    FROM gallery_review_events e JOIN galleries g ON g.id=e.gallery_id
    JOIN gallery_review_targets t ON t.gallery_id=e.gallery_id AND t.kind=e.kind AND t.target_id=e.target_id
    WHERE e.notification_eligible=1 AND e.decision=? AND e.occurred_at>=? AND e.occurred_at<=?
    AND NOT EXISTS (SELECT 1 FROM notification_events WHERE event_key='review:' || e.gallery_id || ':' || e.kind || ':' || e.target_id || ':' || e.revision || ':' || e.occurred_at)
    ORDER BY e.occurred_at,e.id LIMIT ?`).all(kind, since, now, COLLECTION_LIMIT) as unknown as
    { event_key: string; gallery_id: string; occurred_at: number; comment: string; timecode: string; title: string; content_title: string }[];
  for (const row of rows) enqueue({ event_key: row.event_key, kind, gallery_id: row.gallery_id,
    title: row.title + " · " + row.content_title, details: [row.comment, row.timecode ? "Repère vidéo : " + row.timecode : ""].filter(Boolean).join("\n"),
    admin_path: "/admin/galleries/" + row.gallery_id + "/review", occurred_at: row.occurred_at }, settings, now);
}

const dateTime = new Intl.DateTimeFormat("fr-BE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Brussels" });
function collectExpirations(settings: NotificationSettings, now: number) {
  if (enabledSince(settings, "expiry") === null) return;
  const rows = getGalleryDb().prepare(`SELECT id,title,expires_at FROM galleries g
    WHERE g.status='published' AND expires_at>? AND expires_at<=?
    AND NOT EXISTS (SELECT 1 FROM notification_events WHERE event_key='expiry:' || g.id || ':' || g.expires_at)
    ORDER BY expires_at,id LIMIT ?`).all(now, now + settings.expiryDays * DAY, COLLECTION_LIMIT) as unknown as { id: string; title: string; expires_at: number }[];
  for (const row of rows) enqueue({ event_key: "expiry:" + row.id + ":" + row.expires_at, kind: "expiry", gallery_id: row.id, title: row.title,
    details: "Expiration : " + dateTime.format(row.expires_at), admin_path: "/admin/galleries/" + row.id, occurred_at: now, expiry_at: row.expires_at }, settings, now);
}

function observeStorage(settings: NotificationSettings, volumes: StorageVolume[], now: number) {
  const db = getGalleryDb();
  const active = enabledSince(settings, "storage") !== null;
  for (const volume of volumes) {
    if (volume.total <= 0 || !Number.isFinite(volume.free) || volume.free < 0) continue;
    const previous = db.prepare("SELECT low,generation FROM notification_storage_state WHERE volume_key=?").get(volume.id) as { low: number; generation: number } | undefined;
    if (!active && !previous) continue;
    const freePercent = volume.free / volume.total * 100;
    const low = freePercent <= settings.storageFreePercent;
    const crossing = low && !previous?.low;
    const generation = (previous?.generation ?? 0) + Number(crossing);
    db.prepare(`INSERT INTO notification_storage_state(volume_key,low,generation) VALUES(?,?,?)
      ON CONFLICT(volume_key) DO UPDATE SET low=excluded.low,generation=excluded.generation`).run(volume.id, Number(low), generation);
    if (active && crossing) enqueue({ event_key: "storage:" + volume.id + ":" + generation, kind: "storage", gallery_id: null,
      title: volume.labels.join(", "), details: "Espace libre : " + freePercent.toFixed(1) + " % (seuil : " + settings.storageFreePercent + " %).",
      admin_path: "/admin/dashboard", occurred_at: now, volume_key: volume.id, storage_generation: generation }, settings, now);
  }
}

// One transaction makes event registration and per-recipient deliveries durable across crashes.
export function collectNotifications(now = Date.now(), volumes?: StorageVolume[]) {
  const db = getGalleryDb();
  const initial = getNotificationSettings();
  const watchStorage = enabledSince(initial, "storage") !== null || Boolean(db.prepare("SELECT 1 FROM notification_storage_state LIMIT 1").get());
  const measured = volumes ?? (watchStorage ? getStorageVolumes() : []);
  db.exec("BEGIN IMMEDIATE");
  try {
    const settings = getNotificationSettings();
    collectFirstActivity(settings, "first_visit", now);
    collectFirstActivity(settings, "first_download", now);
    collectReviews(settings, "approved", now);
    collectReviews(settings, "changes", now);
    collectExpirations(settings, now);
    observeStorage(settings, measured, now);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export type DeliveryStatus = "queued" | "sending" | "sent" | "failed" | "skipped" | "uncertain" | "simulated";
interface Delivery extends NotificationEvent {
  delivery_id: number; recipient: string; attempts: number; status: DeliveryStatus; lease_id: string | null;
}

function stillEligible(delivery: Delivery, settings: NotificationSettings, now: number): boolean {
  const since = enabledSince(settings, delivery.kind);
  if (since === null || delivery.occurred_at < since || !settings.recipients.includes(delivery.recipient)) return false;
  const db = getGalleryDb();
  if (delivery.kind === "expiry") {
    const gallery = db.prepare("SELECT status,expires_at FROM galleries WHERE id=?").get(delivery.gallery_id) as { status: string; expires_at: number | null } | undefined;
    const expiry = gallery?.expires_at;
    return gallery?.status === "published" && typeof expiry === "number" && expiry === delivery.expiry_at && expiry > now && expiry <= now + settings.expiryDays * DAY;
  }
  if (delivery.kind === "storage") {
    const state = db.prepare("SELECT low,generation FROM notification_storage_state WHERE volume_key=?").get(delivery.volume_key) as { low: number; generation: number } | undefined;
    return Boolean(state?.low && state.generation === delivery.storage_generation);
  }
  return true;
}

function claimDelivery(now: number): Delivery | null {
  const db = getGalleryDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    // If a process died while sending, delivery is uncertain; never silently resend it.
    db.prepare("UPDATE notification_deliveries SET status='uncertain',last_result='Envoi interrompu, résultat inconnu',updated_at=?,lease_until=NULL,lease_id=NULL WHERE status='sending' AND lease_until<=?").run(now, now);
    const settings = getNotificationSettings();
    const pending = db.prepare(`SELECT d.id AS delivery_id,d.recipient,d.attempts,d.status,d.lease_id,e.* FROM notification_deliveries d JOIN notification_events e USING(event_key)
      WHERE d.status='queued' ORDER BY d.next_attempt_at,d.id`).all() as unknown as Delivery[];
    for (const delivery of pending) {
      if (!stillEligible(delivery, settings, now)) db.prepare("UPDATE notification_deliveries SET status='skipped',last_result='Réglages ou situation modifiés',updated_at=? WHERE id=?").run(now, delivery.delivery_id);
    }
    const gate = db.prepare("SELECT next_send_at FROM notification_runtime WHERE id=1").get() as { next_send_at: number } | undefined;
    const busy = db.prepare("SELECT 1 FROM notification_deliveries WHERE status='sending' LIMIT 1").get();
    if (busy || (gate?.next_send_at ?? 0) > now) { db.exec("COMMIT"); return null; }
    const delivery = db.prepare(`SELECT d.id AS delivery_id,d.recipient,d.attempts,d.status,d.lease_id,e.* FROM notification_deliveries d JOIN notification_events e USING(event_key)
      WHERE d.status='queued' AND d.next_attempt_at<=? ORDER BY d.next_attempt_at,d.id LIMIT 1`).get(now) as unknown as Delivery | undefined;
    if (!delivery) { db.exec("COMMIT"); return null; }
    const leaseId = randomUUID();
    db.prepare("UPDATE notification_deliveries SET status='sending',attempts=attempts+1,lease_until=?,lease_id=?,updated_at=? WHERE id=?")
      .run(now + LEASE_DURATION, leaseId, now, delivery.delivery_id);
    db.prepare("INSERT INTO notification_runtime(id,next_send_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET next_send_at=excluded.next_send_at").run(now + SEND_INTERVAL);
    db.exec("COMMIT");
    return { ...delivery, attempts: delivery.attempts + 1, status: "sending", lease_id: leaseId };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export type NotificationTransport = (message: { to: string; subject: string; text: string; messageId: string }) => Promise<"sent" | "simulated">;
export const notificationsAreSimulated = () => process.env.NODE_ENV !== "production" || process.env.PARALLAX_LOCAL_PREVIEW === "true";

export const notificationTransport: NotificationTransport = async message => {
  if (notificationsAreSimulated()) return "simulated";
  await sendNotificationEmail(message);
  return "sent";
};

export function buildNotificationMessage(delivery: NotificationEvent & { recipient: string }) {
  const subject = "[Parallax] " + notificationLabels[delivery.kind];
  const link = new URL(delivery.admin_path, ENV.PUBLIC_SITE_URL).href;
  const text = [notificationLabels[delivery.kind], delivery.title, dateTime.format(delivery.occurred_at), delivery.details, "Administration : " + link].filter(Boolean).join("\n\n");
  const id = createHash("sha256").update(delivery.event_key + "\0" + delivery.recipient).digest("hex");
  return { to: delivery.recipient, subject, text, messageId: "<" + id + "@" + new URL(ENV.PUBLIC_SITE_URL).hostname + ">" };
}

export async function processNotificationCycle(transport: NotificationTransport = notificationTransport, now = Date.now(), volumes?: StorageVolume[]) {
  collectNotifications(now, volumes);
  const delivery = claimDelivery(now);
  if (!delivery) return false;
  let status: DeliveryStatus;
  let result: string;
  let nextAttempt = now;
  try {
    // Re-read settings immediately before transport invocation.
    if (!stillEligible(delivery, getNotificationSettings(), now)) {
      status = "skipped";
      result = "Réglages ou situation modifiés";
    } else {
      status = await transport(buildNotificationMessage(delivery));
      result = status === "simulated" ? "Simulation locale" : "Accepté par le serveur SMTP";
    }
  } catch (error) {
    if (error instanceof SmtpDeliveryError && error.isUncertain) {
      status = "uncertain";
      result = "Résultat SMTP incertain";
    } else {
      status = delivery.attempts >= MAX_ATTEMPTS ? "failed" : "queued";
      result = "Échec SMTP";
      nextAttempt = now + (delivery.attempts === 1 ? 60_000 : 5 * 60_000);
    }
  }
  getGalleryDb().prepare(`UPDATE notification_deliveries SET status=?,last_result=?,next_attempt_at=?,updated_at=?,lease_until=NULL,lease_id=NULL
    WHERE id=? AND status='sending' AND lease_id=?`).run(status, result, nextAttempt, Date.now(), delivery.delivery_id, delivery.lease_id);
  return true;
}

export function getNotificationHistory() {
  return getGalleryDb().prepare(`SELECT d.id,d.recipient,d.status,d.attempts,d.last_result,d.updated_at,e.kind,e.title,e.occurred_at,e.admin_path
    FROM notification_deliveries d JOIN notification_events e USING(event_key) ORDER BY d.updated_at DESC,d.id DESC LIMIT 50`).all() as unknown as
    { id: number; recipient: string; status: DeliveryStatus; attempts: number; last_result: string | null; updated_at: number; kind: NotificationKind; title: string; occurred_at: number; admin_path: string }[];
}

export async function testNotificationSmtp(recipients: string[], transport: NotificationTransport = notificationTransport) {
  const results: { recipient: string; status: "sent" | "simulated" | "failed" | "uncertain" }[] = [];
  for (const recipient of recipients) {
    try {
      const status = await transport({ to: recipient, subject: "[Parallax] Test des notifications", text: "Ce message confirme le fonctionnement du transport SMTP des notifications internes.\n\nAdministration : " + new URL("/admin/notifications", ENV.PUBLIC_SITE_URL).href,
        messageId: "<" + randomUUID() + "@" + new URL(ENV.PUBLIC_SITE_URL).hostname + ">" });
      results.push({ recipient, status });
    } catch (error) { results.push({ recipient, status: error instanceof SmtpDeliveryError && error.isUncertain ? "uncertain" : "failed" }); }
  }
  return results;
}

let timer: NodeJS.Timeout | undefined;
let running = false;
export function startNotificationWorker() {
  if (timer || process.env.NODE_ENV === "test" || process.env.VITEST) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await processNotificationCycle(); }
    catch { console.warn("Le cycle des notifications internes a échoué."); }
    finally { running = false; }
  };
  timer = setInterval(tick, SEND_INTERVAL);
  timer.unref();
}
export function stopNotificationWorker() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
