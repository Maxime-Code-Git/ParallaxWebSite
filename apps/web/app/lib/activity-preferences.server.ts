import { createHmac } from "node:crypto";
import { ENV } from "./env.server";
import { constantTimeEqual } from "./auth.server";

const COOKIE_NAME = "__parallax_team_excluded";

function value() {
  return createHmac("sha256", ENV.ADMIN_SESSION_SECRET).update("parallax:exclude-team-browser:v1").digest("hex");
}

export function isBrowserExcluded(request: Request): boolean {
  const cookie = request.headers.get("Cookie")?.match(new RegExp("(?:^|;\\s*)" + COOKIE_NAME + "=([a-f0-9]{64})(?:;|$)"));
  return Boolean(cookie && constantTimeEqual(cookie[1], value()));
}

export function activityExclusionCookie(excluded: boolean): string {
  const secure = process.env.NODE_ENV === "production" && process.env.PARALLAX_LOCAL_PREVIEW !== "true";
  return COOKIE_NAME + "=" + (excluded ? value() : "") + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + (excluded ? 365 * 86400 : 0) + (secure ? "; Secure" : "");
}
