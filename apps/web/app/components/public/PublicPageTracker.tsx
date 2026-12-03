import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { isPublicViewPath, normalizePublicPath } from "../../lib/public-statistics.shared";

export function PublicPageTracker() {
  const { pathname } = useLocation();
  const lastPath = useRef<string | null>(null);
  useEffect(() => {
    const path = normalizePublicPath(pathname);
    if (!isPublicViewPath(path)) { lastPath.current = null; return; }
    const count = () => {
      if (document.visibilityState !== "visible" || lastPath.current === path) return;
      lastPath.current = path;
      void fetch("/api/statistics/view", { method: "POST", credentials: "same-origin", keepalive: true,
        body: new URLSearchParams({ pathname: path }) }).catch(() => undefined);
    };
    count();
    document.addEventListener("visibilitychange", count);
    return () => document.removeEventListener("visibilitychange", count);
  }, [pathname]);
  return null;
}
