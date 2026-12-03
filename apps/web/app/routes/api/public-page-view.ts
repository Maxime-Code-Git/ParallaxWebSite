import type { ActionFunctionArgs } from "react-router";
import { validateOrigin, readStrictFormUrlEncoded, ActionSecurityError } from "../../lib/security.server";
import { recordPublicPageView } from "../../lib/public-statistics.server";

export async function action({ request }: ActionFunctionArgs) {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  if (!validateOrigin(request)) return new Response(null, { status: 403, headers });
  try {
    const form = await readStrictFormUrlEncoded(request, 2048, ["pathname"]);
    recordPublicPageView(request, form.get("pathname") || "");
  } catch (error) {
    if (error instanceof ActionSecurityError) return new Response(null, { status: error.status, headers });
    console.warn("Impossible de comptabiliser la consultation publique.");
  }
  return new Response(null, { status: 204, headers });
}
