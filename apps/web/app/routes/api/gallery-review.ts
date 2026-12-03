import type { ActionFunctionArgs } from "react-router";
import { requireGalleryAccess, getGallerySession, verifyGalleryReviewToken, GALLERY_PRIVATE_HEADERS } from "../../lib/gallery-auth.server";
import { readStrictFormUrlEncoded, validateOrigin } from "../../lib/security.server";
import { getClientReviews, submitReview } from "../../lib/gallery-client-tools.server";
import { isBrowserExcluded } from "../../lib/activity-preferences.server";
import { ClientToolsError } from "../../lib/gallery-client-tools.shared";

export async function action({ request, params }: ActionFunctionArgs) {
  const headers = GALLERY_PRIVATE_HEADERS;
  if (request.method !== "POST" || !validateOrigin(request)) return Response.json({ error: "Forbidden" }, { status: 403, headers });
  if (!params.publicId) return Response.json({ error: "Invalid gallery" }, { status: 400, headers });
  const { gallery } = await requireGalleryAccess(request, params.publicId, undefined, true);
  try {
    const form = await readStrictFormUrlEncoded(request, 12000, ["csrfToken", "kind", "id", "revision", "decision", "comment", "timecode"]);
    if (!verifyGalleryReviewToken(await getGallerySession(request), form.get("csrfToken") || "")) return Response.json({ error: "Forbidden" }, { status: 403, headers });
    const kind = form.get("kind"), decision = form.get("decision"), revision = Number(form.get("revision")), id = form.get("id") || "";
    if ((kind !== "photo" && kind !== "video" && kind !== "social") || (decision !== "approved" && decision !== "changes") || !Number.isSafeInteger(revision) || revision < 1) {
      return Response.json({ error: "Invalid decision" }, { status: 400, headers });
    }
    submitReview(gallery.id, kind, id, revision, decision, form.get("comment") || "", form.get("timecode") || "", !isBrowserExcluded(request));
    return Response.json({ review: getClientReviews(gallery.id).find(item => item.kind === kind && item.id === id) }, { headers });
  } catch (error) {
    return Response.json({ error: "Unable to save decision" }, { status: error instanceof ClientToolsError ? error.status : 400, headers });
  }
}
