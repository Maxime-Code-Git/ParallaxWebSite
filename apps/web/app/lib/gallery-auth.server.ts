import crypto from "node:crypto";
import { createCookieSessionStorage, redirect, type Session } from "react-router";
import { ENV, isLocalPreviewMode } from "./env.server";
import { getClientIp, validateOrigin } from "./security.server";
import { checkRateLimit, resetRateLimit, RateLimitExceededError } from "./rate-limit.server";
import { getGalleryDb } from "./gallery-db.server";
import type { Gallery, GalleryMediaRow } from "./gallery.server";
import { getGroup, type GalleryGroup } from "./gallery-groups.server";

// Standard private headers for all gallery endpoints
export const GALLERY_PRIVATE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

// Key derivation helpers
function getMasterSecret(): Buffer {
  return Buffer.from(ENV.GALLERY_SECRET, "hex");
}

function getHmacKey(): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", getMasterSecret(), Buffer.alloc(0), "parallax-gallery-code-hmac-v1", 32));
}

function getSessionSecret(): string {
  return Buffer.from(crypto.hkdfSync("sha256", getMasterSecret(), Buffer.alloc(0), "parallax-gallery-session-v1", 32)).toString("base64");
}

function getAesKey(): Buffer {
  return Buffer.from(ENV.GALLERY_CODE_ENCRYPTION_KEY, "hex");
}

/**
 * Single canonical code normalizer used before HMAC and search:
 * uppercased, stripped of spaces, dashes, and underscores.
 */
export function normalizeGalleryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s\-_]/g, "");
}

/**
 * Computes deterministic HMAC-SHA256 hash of a normalized gallery code.
 */
export function hashGalleryCode(code: string): string {
  const normalized = normalizeGalleryCode(code);
  return crypto.createHmac("sha256", getHmacKey()).update(normalized).digest("hex");
}

/**
 * AES-256-GCM encryption of a code preserving original formatting for admin retrieval.
 */
export function encryptGalleryCode(code: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${encrypted.toString("hex")}:${authTag.toString("hex")}`;
}

export class GalleryCodeDecryptionError extends Error {
  constructor(message = "Impossible de déchiffrer le code d'accès de la galerie.", options?: ErrorOptions) {
    super(message, options);
    this.name = "GalleryCodeDecryptionError";
  }
}

const STRICT_HEX_REGEX = /^[0-9a-fA-F]+$/;

/**
 * AES-256-GCM decryption of an encrypted gallery code.
 * Throws GalleryCodeDecryptionError if the format is invalid or decryption fails (e.g. wrong key, corrupted tag).
 * Throws CRITICAL configuration errors directly if GALLERY_CODE_ENCRYPTION_KEY is invalid.
 */
export function decryptGalleryCode(encryptedStr: string): string {
  // 1. Retrieve encryption key FIRST outside of decryption try/catch.
  // Configuration errors must propagate and not be disguised as data decryption errors.
  const key = getAesKey();

  if (typeof encryptedStr !== "string" || !encryptedStr) {
    throw new GalleryCodeDecryptionError("Données de code chiffré manquantes ou invalides.");
  }
  const parts = encryptedStr.split(":");
  if (parts.length !== 3) {
    throw new GalleryCodeDecryptionError("Format du code chiffré invalide (segments iv:ciphertext:tag attendus).");
  }
  const [ivHex, ciphertextHex, authTagHex] = parts;
  if (!ivHex || !ciphertextHex || !authTagHex) {
    throw new GalleryCodeDecryptionError("Format du code chiffré incomplet.");
  }

  // 2. Strict hexadecimal validation (Buffer.from does not validate non-hex or odd-length characters)
  if (ivHex.length !== 24 || !STRICT_HEX_REGEX.test(ivHex)) {
    throw new GalleryCodeDecryptionError("Format d'IV invalide (exactement 24 caractères hexadécimaux requis).");
  }
  if (authTagHex.length !== 32 || !STRICT_HEX_REGEX.test(authTagHex)) {
    throw new GalleryCodeDecryptionError("Format de tag d'authentification invalide (exactement 32 caractères hexadécimaux requis).");
  }
  if (ciphertextHex.length < 2 || ciphertextHex.length % 2 !== 0 || !STRICT_HEX_REGEX.test(ciphertextHex)) {
    throw new GalleryCodeDecryptionError("Format de texte chiffré invalide (hexadécimal de longueur paire non vide requis).");
  }

  const iv = Buffer.from(ivHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");

  // 3. Perform AES-256-GCM decryption and catch only cipher / authentication failure
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  } catch (err: unknown) {
    throw new GalleryCodeDecryptionError(
      "Échec du déchiffrement AES-GCM : clé incompatible ou données altérées.",
      { cause: err }
    );
  }
}

/**
 * Generates an unambiguous, cryptographically secure gallery access code
 * with >= 96 bits of entropy (20 chars from 32-char alphabet = 100 bits).
 */
export function generateGalleryCode(): string {
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 characters, no 0, 1, I, O
  let code = "PARALLAX-";
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 5; j++) {
      code += chars[crypto.randomInt(0, chars.length)];
    }
    if (i < 3) code += "-";
  }
  return code;
}

/**
 * Parallax Gallery Client Session Storage (Cookie: __parallax_gallery_session)
 */
function isCookieSecure(): boolean {
  if (process.env.NODE_ENV !== "production") return false;
  try {
    if (isLocalPreviewMode()) return false;
  } catch {
    // If preview mode validation fails, stick to secure
  }
  return true;
}

export function getGallerySessionStorage() {
  return createCookieSessionStorage({
    cookie: {
      name: "__parallax_gallery_session",
      secure: isCookieSecure(),
      secrets: [getSessionSecret()],
      sameSite: "lax",
      path: "/",
      httpOnly: true,
      maxAge: 8 * 60 * 60, // 8 hours max technical lifespan
    },
  });
}

export async function getGallerySession(request: Request): Promise<Session> {
  const storage = getGallerySessionStorage();
  const cookie = request.headers.get("Cookie");
  return storage.getSession(cookie);
}

export async function commitGallerySession(
  session: Session,
  options?: Parameters<ReturnType<typeof getGallerySessionStorage>["commitSession"]>[1]
): Promise<string> {
  const storage = getGallerySessionStorage();
  return storage.commitSession(session, options);
}

export async function destroyGallerySession(session: Session): Promise<string> {
  const storage = getGallerySessionStorage();
  const cookie = await storage.destroySession(session);
  return cookie.toLowerCase().includes("max-age=0") ? cookie : `${cookie}; Max-Age=0`;
}

/**
 * CSRF token helpers for gallery forms
 */
export function createGalleryCsrfToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function verifyGalleryCsrfToken(session: Session, token: string | null): boolean {
  if (!token || typeof token !== "string" || token.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(token)) {
    return false;
  }
  const stored = session.get("csrfToken") as string | undefined;
  if (!stored || typeof stored !== "string" || stored.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(stored)) {
    return false;
  }

  const csrfExpiresAt = session.get("csrfExpiresAt") as number | undefined;
  if (
    typeof csrfExpiresAt === "number" &&
    Number.isFinite(csrfExpiresAt) &&
    Date.now() >= csrfExpiresAt
  ) {
    return false;
  }

  return crypto.timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(stored, "hex"));
}

function validSessionTime(session: Session, now = Date.now()): boolean {
  const issuedAt = session.get("issuedAt");
  const expiresAt = session.get("expiresAt");
  return typeof issuedAt === "number" && Number.isFinite(issuedAt) && issuedAt <= now + 60_000 &&
    typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > issuedAt && now < expiresAt;
}

function authenticatedGroup(session: Session): GalleryGroup | undefined {
  const id = session.get("groupId");
  if (typeof id !== "string" || !validSessionTime(session)) return;
  const group = getGroup(id);
  if (group?.code_hash && group.code_generation && group.code_generation === session.get("groupGeneration")) return group;
}

export async function requireGalleryGroupAccess(request: Request, id: string) {
  const session = await getGallerySession(request);
  const group = authenticatedGroup(session);
  if (!group || group.id !== id) {
    const login = new URL(request.url).pathname.startsWith("/en/") ? "/en/client-area" : "/fr/espace-client";
    throw redirect(login + "?status=unavailable", { headers: GALLERY_PRIVATE_HEADERS });
  }
  return group;
}

// A token bound to the authenticated session for review actions throughout the session.
export function galleryReviewToken(session: Session): string {
  const nonce = session.get("csrfToken");
  return typeof nonce === "string" && nonce.length === 64
    ? crypto.createHmac("sha256", getHmacKey()).update("review:" + nonce).digest("hex") : "";
}

export function verifyGalleryReviewToken(session: Session, token: string): boolean {
  const expected = galleryReviewToken(session);
  return Boolean(expected && /^[a-f0-9]{64}$/.test(token) &&
    crypto.timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(expected, "hex")));
}

export interface GalleryAccessResult {
  gallery: Gallery;
  media?: GalleryMediaRow;
  groupId?: string;
}

/**
 * Enforces client access to a gallery and optional media.
 * Throws 401 / redirect on unauthenticated, expired, or rotated access.
 */
export async function requireGalleryAccess(
  request: Request,
  publicId: string,
  mediaId?: string,
  isApiRequest = false
): Promise<GalleryAccessResult> {
  const lang = request.url.includes("/en/") ? "en" : "fr";
  const loginBase = lang === "fr" ? "/fr/espace-client" : "/en/client-area";

  const session = await getGallerySession(request);
  const sessionGalleryId = session.get("galleryId") as string | undefined;
  const sessionCodeVersion = session.get("codeVersion") as number | undefined;

  const now = Date.now();

  const group = authenticatedGroup(session);
  const handleUnauthorized = async (message = "Unauthorized", statusParam = "expired"): Promise<never> => {
    const headers = new Headers(GALLERY_PRIVATE_HEADERS);
    if (!group) headers.set("Set-Cookie", await destroyGallerySession(session));

    if (isApiRequest || request.url.includes(".data")) {
      throw new Response(JSON.stringify({ error: message }), { status: 401, headers });
    }
    throw redirect(`${loginBase}?status=${statusParam}`, { headers });
  };

  if (!group && (!sessionGalleryId || typeof sessionCodeVersion !== "number" || !validSessionTime(session, now))) {
    throw await handleUnauthorized("Session invalide ou expirée", "expired");
  }

  const db = getGalleryDb();

  // Find gallery by publicId
  const gallery = db.prepare("SELECT * FROM galleries WHERE public_id = ?").get(publicId) as
    | Gallery
    | undefined;

  if (!gallery || (group ? !db.prepare("SELECT 1 FROM gallery_group_members WHERE gallery_id=? AND group_id=? AND authorized=1").get(gallery.id, group.id) : gallery.id !== sessionGalleryId)) {
    throw await handleUnauthorized("Galerie introuvable ou non autorisée", "unavailable");
  }

  // Verify gallery status
  if (gallery.status !== "published") {
    throw await handleUnauthorized("Galerie non disponible", "unavailable");
  }

  // Verify gallery expiration (must be finite, future timestamp)
  if (
    typeof gallery.expires_at !== "number" ||
    !Number.isFinite(gallery.expires_at) ||
    now >= gallery.expires_at
  ) {
    throw await handleUnauthorized("Galerie expirée", "expired");
  }

  // The durable generation changes on every rotation, independently of clock resolution.
  // Legacy galleries have NULL until explicitly rotated, preserving their valid sessions.
  const codeRow = db.prepare(`
    SELECT c.version, g.code_generation
    FROM gallery_codes c JOIN galleries g ON g.id = c.gallery_id
    WHERE c.gallery_id = ?
  `).get(gallery.id) as
    | { version: number; code_generation: string | null }
    | undefined;

  if (
    !group && (!codeRow ||
    codeRow.version !== sessionCodeVersion ||
    (codeRow.code_generation != null && session.get("codeGeneration") !== codeRow.code_generation))
  ) {
    throw await handleUnauthorized("Code d'accès renouvelé, veuillez vous reconnecter", "expired");
  }

  // Verify media belonging if requested
  let mediaRow: GalleryMediaRow | undefined;
  if (mediaId) {
    mediaRow = db.prepare("SELECT * FROM gallery_media WHERE id = ? AND gallery_id = ?").get(mediaId, gallery.id) as
      | GalleryMediaRow
      | undefined;

    if (!mediaRow || mediaRow.is_ready !== 1) {
      throw new Response("Media not found", { status: 404, headers: GALLERY_PRIVATE_HEADERS });
    }
  }

  return { gallery, media: mediaRow, ...(group ? { groupId: group.id } : {}) };
}

export type GalleryAuthResult =
  | { success: true; publicId: string; sessionCookie: string; group?: true }
  | { success: false; status: number; error: string; retryAfter?: number };

/**
 * Handles client code submission and authentication.
 */
export async function authenticateGalleryCode(
  request: Request,
  code: string,
  csrfToken: string,
  session: Session,
  lang: "fr" | "en" = "fr"
): Promise<GalleryAuthResult> {
  const ip = getClientIp(request);
  if (!ip) {
    return {
      success: false,
      status: 403,
      error: lang === "fr" ? "Accès refusé : adresse IP introuvable." : "Access denied: IP address not found.",
    };
  }

  if (!validateOrigin(request)) {
    return {
      success: false,
      status: 403,
      error: lang === "fr" ? "Accès refusé : requête invalide (Origine)." : "Access denied: invalid origin.",
    };
  }

  if (!verifyGalleryCsrfToken(session, csrfToken)) {
    return {
      success: false,
      status: 403,
      error: lang === "fr" ? "Jeton de sécurité CSRF expiré ou invalide. Veuillez recharger la page." : "CSRF security token expired or invalid. Please reload the page.",
    };
  }

  try {
    checkRateLimit(ip, "gallery");
  } catch (err) {
    if (err instanceof RateLimitExceededError) {
      const minutes = Math.ceil(err.retryAfter / 60);
      return {
        success: false,
        status: 429,
        retryAfter: err.retryAfter,
        error:
          lang === "fr"
            ? `Trop de tentatives. Veuillez réessayer dans ${minutes > 1 ? `environ ${minutes} minutes` : `${err.retryAfter} secondes`}.`
            : `Too many attempts. Please try again in ${minutes > 1 ? `approximately ${minutes} minutes` : `${err.retryAfter} seconds`}.`,
      };
    }
    return {
      success: false,
      status: 500,
      error: lang === "fr" ? "Erreur de service de sécurité." : "Security service error.",
    };
  }

  const codeHash = hashGalleryCode(code);
  const db = getGalleryDb();

  const genericAuthError =
    lang === "fr"
      ? "Code d'accès incorrect ou galerie non disponible."
      : "Incorrect access code or gallery unavailable.";

  const codeRow = db.prepare(`
    SELECT c.gallery_id, c.version, g.code_generation
    FROM gallery_codes c JOIN galleries g ON g.id = c.gallery_id
    WHERE c.code_hash = ?
  `).get(codeHash) as
    | { gallery_id: string; version: number; code_generation: string | null }
    | undefined;

  if (!codeRow) {
    const group = db.prepare("SELECT id, code_generation FROM gallery_groups WHERE code_hash=?").get(codeHash) as
      { id: string; code_generation: string } | undefined;
    if (group && group.code_generation) {
      const now = Date.now();
      session.unset("galleryId");
      session.unset("codeVersion");
      session.unset("codeGeneration");
      session.set("groupId", group.id);
      session.set("groupGeneration", group.code_generation);
      session.set("issuedAt", now);
      session.set("expiresAt", now + 8 * 60 * 60 * 1000);
      session.set("csrfToken", createGalleryCsrfToken());
      session.set("csrfExpiresAt", now + 15 * 60 * 1000);
      try { resetRateLimit(ip, "gallery"); } catch { /* Non-blocking */ }
      return { success: true, publicId: group.id, group: true, sessionCookie: await commitGallerySession(session) };
    }
    return {
      success: false,
      status: 401,
      error: genericAuthError,
    };
  }

  const gallery = db.prepare("SELECT * FROM galleries WHERE id = ?").get(codeRow.gallery_id) as
    | Gallery
    | undefined;

  const now = Date.now();

  if (!gallery || gallery.status !== "published") {
    return {
      success: false,
      status: 401,
      error: genericAuthError,
    };
  }

  if (
    typeof gallery.expires_at !== "number" ||
    !Number.isFinite(gallery.expires_at) ||
    now >= gallery.expires_at
  ) {
    return {
      success: false,
      status: 401,
      error: genericAuthError,
    };
  }

  // Reset rate limit on successful authentication
  try {
    resetRateLimit(ip, "gallery");
  } catch {
    // Non-blocking
  }

  // Session duration: minimum of 8 hours and gallery expiration
  const maxSessionDurationMs = 8 * 60 * 60 * 1000;
  const sessionExpiresAt = Math.min(now + maxSessionDurationMs, gallery.expires_at);

  // Set authenticated session attributes
  session.unset("groupId");
  session.unset("groupGeneration");
  session.set("galleryId", gallery.id);
  session.set("codeVersion", codeRow.version);
  session.set("codeGeneration", codeRow.code_generation);
  session.set("issuedAt", now);
  session.set("expiresAt", sessionExpiresAt);
  session.set("csrfToken", createGalleryCsrfToken());
  session.set("csrfExpiresAt", now + 15 * 60 * 1000);

  const maxAgeSeconds = Math.max(1, Math.floor((sessionExpiresAt - now) / 1000));
  const sessionCookie = await commitGallerySession(session, { maxAge: maxAgeSeconds });
  return { success: true, publicId: gallery.public_id, sessionCookie };
}
