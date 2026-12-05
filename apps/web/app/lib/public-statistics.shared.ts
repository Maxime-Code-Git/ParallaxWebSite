import { specialtyPaths } from "./specialty-content";
import { monthlyPaths } from "./monthly-content";
import { services } from "./service-content";

const pages = new Set(["/fr", "/en", "/fr/studio", "/en/studio", "/fr/contact", "/en/contact", "/studios",
  "/fr/mentions-legales", "/en/legal-notice", "/fr/confidentialite", "/en/privacy-policy", "/fr/cgv", "/en/terms", "/fr/cookies", "/en/cookies",
  monthlyPaths.fr, monthlyPaths.en,
  ...Object.values(specialtyPaths).flatMap(paths => [paths.fr, paths.en]),
  ...Object.values(services).flatMap(service => [service.paths.fr, service.paths.en])]);

export function normalizePublicPath(pathname: string): string {
  return pathname.replace(/\/$/, "");
}

export function isPublicViewPath(pathname: string): boolean {
  return pages.has(pathname) || /^\/(?:fr\/projets|en\/projects)(?:\/[a-z0-9]+(?:-[a-z0-9]+)*){0,2}$/i.test(pathname);
}
