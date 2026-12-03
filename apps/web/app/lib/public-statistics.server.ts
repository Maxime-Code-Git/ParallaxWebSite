import { isbot } from "isbot";
import { getGalleryDb } from "./gallery-db.server";
import { getPublicPortfolioContent } from "./portfolio-content.server";
import { getPortfolioProjectUrl } from "./localized-urls";
import { isBrowserExcluded } from "./activity-preferences.server";
import { isPublicViewPath, normalizePublicPath } from "./public-statistics.shared";

const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit" });
export const statisticsPeriods = [7, 30, 90] as const;
export type StatisticsPeriod = typeof statisticsPeriods[number];

function resolveProjectId(pathname: string): string | null {
  const segments = pathname.toLowerCase().split("/").slice(1);
  if (segments[1] !== "projets" && segments[1] !== "projects") return "";
  if (segments.length === 2) return "";
  const { publicCategories, publicProjects } = getPublicPortfolioContent();
  const lang = segments[0];
  const category = publicCategories.find(c => (lang === "fr" ? c.slugFr : c.slugEn).toLowerCase() === segments[2]);
  if (!category) return null;
  if (segments.length === 3) return "";
  return publicProjects.find(p => p.category === category.id && (lang === "fr" ? p.slugFr : p.slugEn).toLowerCase() === segments[3])?.id ?? null;
}

export function recordPublicPageView(request: Request, rawPath: string, now = new Date()): boolean {
  const pathname = normalizePublicPath(rawPath);
  const agent = request.headers.get("User-Agent");
  if (!isPublicViewPath(pathname) || isBrowserExcluded(request) || !agent || isbot(agent) ||
    /prefetch|prerender/i.test((request.headers.get("Sec-Purpose") || "") + " " + (request.headers.get("Purpose") || ""))) return false;
  const projectId = resolveProjectId(pathname);
  if (projectId === null) return false;
  getGalleryDb().prepare(`INSERT INTO public_page_views(day, project_id, views) VALUES (?, ?, 1)
    ON CONFLICT(day, project_id) DO UPDATE SET views = views + 1`).run(dayFormat.format(now), projectId);
  return true;
}

export function getPublicStatistics(period: StatisticsPeriod, now = new Date()) {
  const today = dayFormat.format(now);
  const last = Date.parse(today + "T00:00:00Z");
  const dates = Array.from({ length: period }, (_, i) => new Date(last - (period - i - 1) * 86400000).toISOString().slice(0, 10));
  const db = getGalleryDb();
  const rows = db.prepare("SELECT day, SUM(views) AS views FROM public_page_views WHERE day BETWEEN ? AND ? GROUP BY day")
    .all(dates[0], today) as unknown as { day: string; views: number }[];
  const byDay = new Map(rows.map(row => [row.day, row.views]));
  const daily = dates.map(day => ({ day, views: byDay.get(day) || 0 }));
  const rankings = db.prepare("SELECT project_id AS id, SUM(views) AS views FROM public_page_views WHERE day BETWEEN ? AND ? AND project_id != '' GROUP BY project_id ORDER BY views DESC, project_id")
    .all(dates[0], today) as unknown as { id: string; views: number }[];
  const { publicCategories, publicProjects } = getPublicPortfolioContent();
  const projects = rankings.map(row => {
    const project = publicProjects.find(p => p.id === row.id);
    const category = publicCategories.find(c => c.id === project?.category);
    return { ...row, title: project?.title.fr || "Projet indisponible", category: category?.title.fr || "—", href: project && category ? getPortfolioProjectUrl(project, "fr", publicCategories) : null };
  });
  const { applied_at } = db.prepare("SELECT applied_at FROM gallery_schema WHERE version=9").get() as { applied_at: number };
  return { period, total: daily.reduce((sum, day) => sum + day.views, 0), daily, projects, collectedSince: applied_at };
}
