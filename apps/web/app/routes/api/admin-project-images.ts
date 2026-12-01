import type { ActionFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { validateOrigin, readStrictFormUrlEncoded, ActionSecurityError } from "../../lib/security.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { getRawPortfolioContent, savePortfolioContent } from "../../lib/portfolio-content.server";
import { listStoredProjectImages, deleteStoredProjectImage, isProjectImageSlot } from "../../lib/portfolio-project-files.server";
import { UUID_REGEX } from "../../lib/portfolio-content.shared";
import { RevisionConflictError } from "../../lib/site-content.server";

export async function action({ request, params }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  if (request.method !== "POST" || !validateOrigin(request)) return Response.json({ error: "Requête interdite." }, { status: 403, headers });
  try {
    const form = await readStrictFormUrlEncoded(request, 8192, ["csrfToken", "revision", "intent", "imageId", "slot", "confirmed"]);
    const csrf = form.get("csrfToken");
    const expected = session.get("csrfToken");
    if (!csrf || typeof expected !== "string" || !constantTimeEqual(csrf, expected)) return Response.json({ error: "Session expirée." }, { status: 403, headers });
    const { content } = getRawPortfolioContent();
    const project = content.projects.find(p => p.id === params.id);
    if (!project) return Response.json({ error: "Projet introuvable." }, { status: 404, headers });
    if (form.get("revision") !== content.revision) throw new RevisionConflictError("Le portfolio a été modifié. Rechargez la page.");
    const imageId = form.get("imageId") || "";
    if (!UUID_REGEX.test(imageId)) return Response.json({ error: "Image invalide." }, { status: 400, headers });

    if (form.get("intent") === "remove") {
      if (!project.galleryImageIds.includes(imageId)) return Response.json({ error: "Photo absente de la galerie." }, { status: 404, headers });
      project.galleryImageIds = project.galleryImageIds.filter(id => id !== imageId);
      if (project.galleryAlt) delete project.galleryAlt[imageId];
      project.updatedAt = Date.now();
      const saved = await savePortfolioContent(content, content.revision);
      return Response.json({ newRevision: saved.newRevision, storedImages: listStoredProjectImages(saved.content, project.id) }, { headers });
    }
    if (form.get("intent") === "delete") {
      const slot = form.get("slot") || "";
      if (form.get("confirmed") !== "yes" || !isProjectImageSlot(slot)) return Response.json({ error: "Confirmation ou emplacement invalide." }, { status: 400, headers });
      deleteStoredProjectImage(content, project.id, slot, imageId);
      return Response.json({ newRevision: content.revision, storedImages: listStoredProjectImages(content, project.id) }, { headers });
    }
    return Response.json({ error: "Action inconnue." }, { status: 400, headers });
  } catch (error) {
    const status = error instanceof RevisionConflictError ? 409 : error instanceof ActionSecurityError ? error.status : 400;
    return Response.json({ error: error instanceof Error ? error.message : "Impossible de modifier l'image." }, { status, headers });
  }
}
