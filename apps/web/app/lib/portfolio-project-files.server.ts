import fs from "node:fs";
import path from "node:path";
import { getActivePortfolioMediaIds, getPortfolioMediaPath } from "./portfolio-content.server";
import { PORTFOLIO_VARIANT_NAMES, UUID_REGEX, type PortfolioContent, type PortfolioVariantName } from "./portfolio-content.shared";
import { cleanupMediaDirectory, verifySecurePathChain } from "./media-image.server";

const projectSlots = ["gallery", "cover", "video_cover"] as const;
export type ProjectImageSlot = typeof projectSlots[number];
export type StoredProjectImage = {
  id: string;
  slot: ProjectImageSlot;
  active: boolean;
  bytes: number;
  storedAt: number;
  variant: PortfolioVariantName | null;
  extension: "webp" | "avif" | null;
};

export function isProjectImageSlot(slot: string): slot is ProjectImageSlot {
  return projectSlots.includes(slot as ProjectImageSlot);
}

export function listStoredProjectImages(content: PortfolioContent, projectId: string): StoredProjectImage[] {
  if (!UUID_REGEX.test(projectId) || !content.projects.some(p => p.id === projectId)) return [];
  const base = getPortfolioMediaPath();
  const active = getActivePortfolioMediaIds(content);
  const images: StoredProjectImage[] = [];
  for (const slot of projectSlots) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(verifySecurePathChain(base, ["projects", projectId, slot], "directory"), { withFileTypes: true }); }
    catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !UUID_REGEX.test(entry.name)) continue;
      try {
        const segments = ["projects", projectId, slot, entry.name];
        const directory = verifySecurePathChain(base, segments, "directory");
        let variant: StoredProjectImage["variant"] = null;
        let extension: StoredProjectImage["extension"] = null;
        let bytes = 0;
        for (const name of PORTFOLIO_VARIANT_NAMES) {
          for (const ext of ["webp", "avif"] as const) {
            try {
              const file = verifySecurePathChain(base, [...segments, `${name}.${ext}`], "file");
              bytes += fs.statSync(file).size;
              if (!variant) { variant = name; extension = ext; }
            } catch { /* Missing or unsafe variant. */ }
          }
        }
        images.push({ id: entry.name, slot, active: active.has(entry.name), bytes,
          storedAt: content.media[entry.name]?.createdAt || fs.statSync(directory).mtimeMs, variant, extension });
      } catch { /* Ignore inaccessible or unsafe directories. */ }
    }
  }
  return images.sort((a, b) => Number(a.active) - Number(b.active) || b.storedAt - a.storedAt || a.id.localeCompare(b.id));
}

export function deleteStoredProjectImage(content: PortfolioContent, projectId: string, slot: ProjectImageSlot, imageId: string): void {
  if (!UUID_REGEX.test(projectId) || !UUID_REGEX.test(imageId) || !isProjectImageSlot(slot) || !content.projects.some(p => p.id === projectId)) {
    throw new Error("Image ou projet introuvable.");
  }
  if (getActivePortfolioMediaIds(content).has(imageId)) throw new Error("Cette image est encore utilisée par le portfolio. Retirez-la avant de la supprimer.");
  const base = getPortfolioMediaPath();
  verifySecurePathChain(base, ["projects", projectId, slot, imageId], "directory");
  const directory = path.join(base, "projects", projectId, slot, imageId);
  cleanupMediaDirectory(directory, base);
  if (fs.existsSync(directory)) throw new Error("Impossible de supprimer complètement les fichiers de cette image.");
}
