import { createHmac } from "node:crypto";
import { ENV } from "./env.server";
import { constantTimeEqual } from "./auth.server";

const COOKIE_NAME = "__parallax_team_excluded";

function value() {
  const secret = ENV.ADMIN_SESSION_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("parallax:exclude-team-browser:v1").digest("hex");
}

export function isBrowserExcluded(request: Request): boolean {
  const cookie = request.headers.get("Cookie")?.match(new RegExp("(?:^|;\\s*)" + COOKIE_NAME + "=([a-f0-9]{64})(?:;|$)"));
  const signedValue = cookie ? value() : null;
  return Boolean(cookie && signedValue && constantTimeEqual(cookie[1], signedValue));
}

export function activityExclusionCookie(excluded: boolean): string {
  const signedValue = excluded ? value() : "";
  if (signedValue === null) throw new Error("ADMIN_SESSION_SECRET is not configured.");
  const secure = process.env.NODE_ENV === "production" && process.env.PARALLAX_LOCAL_PREVIEW !== "true";
  return COOKIE_NAME + "=" + signedValue + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + (excluded ? 365 * 86400 : 0) + (secure ? "; Secure" : "");
}
