import { Form, Link, useActionData, useLoaderData, useNavigation, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders, validateSecureAdminMutation, composeAdminHeaders } from "../../lib/admin-auth.server";
import { getGalleryById } from "../../lib/gallery.server";
import { configureReview, getAdminReviews, reviewEnabled, setReviewEnabled } from "../../lib/gallery-client-tools.server";
import { ClientToolsError, reviewStatus } from "../../lib/gallery-client-tools.shared";
import { ActionSecurityError } from "../../lib/security.server";
import styles from "./galleries.module.css";
import toolsStyles from "./gallery-client-tools.module.css";

export const headers = composeAdminHeaders;
export function meta() { return [{ title: "Validation client | Parallax" }, { name: "robots", content: "noindex, nofollow" }]; }

export async function loader({ request, params }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const gallery = getGalleryById(params.id || "");
  if (!gallery) throw new Response("Galerie introuvable", { status: 404, headers: createAdminHeaders() });
  return Response.json({ gallery: { id: gallery.id, title: gallery.title }, enabled: reviewEnabled(gallery.id),
    items: getAdminReviews(gallery.id), csrfToken: session.get("csrfToken") }, { headers: createAdminHeaders() });
}

export async function action({ request, params }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  const gallery = getGalleryById(params.id || "");
  if (!gallery) return Response.json({ error: "Galerie introuvable." }, { status: 404, headers });
  try {
    const form = await validateSecureAdminMutation(request, session.get("csrfToken") || "");
    const intent = form.get("intent");
    if (intent === "toggle") {
      const enabled = form.get("enabled");
      if (enabled !== "true" && enabled !== "false") throw new ClientToolsError("Option invalide.");
      setReviewEnabled(gallery.id, enabled === "true");
    } else {
      const kind = form.get("kind"), id = form.get("id"), revision = Number(form.get("revision"));
      if (!id || (kind !== "photo" && kind !== "video" && kind !== "social") ||
          (intent !== "enable" && intent !== "disable" && intent !== "reopen") || !Number.isSafeInteger(revision) || revision < 1) {
        throw new ClientToolsError("Action invalide.");
      }
      configureReview(gallery.id, kind, id, intent, revision);
    }
    return Response.json({ success: "Validation mise à jour." }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof ClientToolsError ? error.message : "Impossible d'enregistrer." },
      { status: error instanceof ClientToolsError || error instanceof ActionSecurityError ? error.status : 400, headers });
  }
}

type Data = { gallery: { id: string; title: string }; items: ReturnType<typeof getAdminReviews>; enabled: boolean; csrfToken: string };
const kinds = { photo: "Photo", video: "Vidéo", social: "Publication" };
const eventDate = new Intl.DateTimeFormat("fr-BE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Brussels" });

export default function ReviewPage() {
  const { gallery, enabled, items, csrfToken } = useLoaderData<Data>();
  const result = useActionData<{ error?: string; success?: string }>();
  const busy = useNavigation().state !== "idle";
  return <div className={styles.container}>
    <header className={styles.header}><div className={styles.headerLeft}>
      <Link to={"/admin/galleries/" + gallery.id} className={styles.backLink}>← Gérer la galerie</Link>
      <h1 className={styles.pageTitle}>Validation client · {gallery.title}</h1>
    </div></header>
    <main className={styles.content}>
      {result?.error && <p role="alert" className={styles.alertError}>{result.error}</p>}
      {result?.success && <p role="status" className={styles.alertSuccess}>{result.success}</p>}
      <section className={styles.sectionCard}>
        <h2>Validation client</h2>
        <Form method="post" className={toolsStyles.inlineForm}>
          <input type="hidden" name="csrfToken" value={csrfToken} /><input type="hidden" name="intent" value="toggle" />
          <input type="hidden" name="enabled" value={String(!enabled)} />
          <p>{enabled ? "Validation activée" : "Validation désactivée"}</p>
          <button type="submit" className={styles.btn} disabled={busy}>{enabled ? "Désactiver la validation client" : "Activer la validation client"}</button>
        </Form>
        <p>Choisissez les contenus à soumettre. Les décisions sont associées à la galerie et à la version du contenu.</p>
      </section>
      <section className={styles.sectionCard}>
        <h2>Contenus et décisions</h2>
        {items.length === 0 && <p>Aucun contenu à soumettre.</p>}
        {items.map(item => {
          const latest = item.history.find(event => event.revision === item.revision);
          return <article className={toolsStyles.item} key={item.kind + item.id}>
            <div className={toolsStyles.itemTitle}><div className={toolsStyles.itemIdentity}>{item.kind === "photo" && item.available && <img alt="" loading="lazy" src={"/api/admin/galleries/" + gallery.id + "/media/" + item.id + "?width=480"} />}<strong>{item.title}</strong></div><span>{kinds[item.kind]} · {item.available ? (item.enabled ? reviewStatus(latest?.decision || null, "fr") : "Non soumis") : "Indisponible"}</span></div>
            <Form method="post" className={toolsStyles.inlineForm}>
              <input type="hidden" name="csrfToken" value={csrfToken} /><input type="hidden" name="kind" value={item.kind} />
              <input type="hidden" name="id" value={item.id} /><input type="hidden" name="revision" value={item.revision} />
              {item.available && !item.enabled && <button className={styles.btn} name="intent" value="enable" disabled={busy}>Soumettre à validation</button>}
              {item.enabled && <button className={styles.btn} name="intent" value="disable" disabled={busy}>Retirer de la validation</button>}
              {item.available && item.enabled && <button className={styles.btn} name="intent" value="reopen" disabled={busy}>Rouvrir pour une nouvelle version</button>}
            </Form>
            {item.history.length > 0 && <details open={Boolean(latest)}>
              <summary>Historique ({item.history.length})</summary>
              <ul className={toolsStyles.history}>{item.history.map(event => <li key={event.revision}>
                <strong>Version {event.revision} · {reviewStatus(event.decision, "fr")}</strong> · {eventDate.format(event.occurred_at)}
                {event.comment && <p>{event.comment}</p>}{event.timecode && <p>Repère : {event.timecode}</p>}
              </li>)}</ul>
            </details>}
          </article>;
        })}
      </section>
    </main>
  </div>;
}
