import {
  type LoaderFunctionArgs,
  type ActionFunctionArgs,
  redirect,
  type HeadersArgs,
  Form,
  Link,
  useLoaderData,
  useNavigation,
} from "react-router";
import * as crypto from "node:crypto";
import {
  requireValidAdminSession,
  createAdminHeaders,
  composeAdminHeaders,
} from "../../lib/admin-auth.server";
import { commitSession } from "../../lib/session.server";
import styles from "./dashboard.module.css";
import { isBrowserExcluded, activityExclusionCookie } from "../../lib/activity-preferences.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { validateOrigin, readStrictFormUrlEncoded, ActionSecurityError } from "../../lib/security.server";
import { getRecentlyViewedGalleries } from "../../lib/gallery-activity.server";
import { getStorageOverview, type StorageOverview } from "../../lib/admin-storage.server";
import { formatStorageBytes } from "../../lib/admin-statistics.shared";

export function meta() {
  return [
    { title: "Tableau de bord | Administration Parallax" },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export function headers(args: HeadersArgs): Headers {
  return composeAdminHeaders(args);
}

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();

  let csrfToken = session.get("csrfToken");
  if (!csrfToken) {
    csrfToken = crypto.randomUUID();
    session.set("csrfToken", csrfToken);
    headers.set("Set-Cookie", await commitSession(session));
  }

  let recentGalleries: ReturnType<typeof getRecentlyViewedGalleries> = [];
  try { recentGalleries = getRecentlyViewedGalleries(); } catch { /* Dashboard remains accessible. */ }
  return Response.json({ csrfToken, excluded: isBrowserExcluded(request), recentGalleries, storage: await getStorageOverview() }, { headers });
}

export async function action({ request }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  if (request.method !== "POST" || !validateOrigin(request)) return new Response(null, { status: 403, headers });
  try {
    const form = await readStrictFormUrlEncoded(request, 8192, ["csrfToken", "excluded"]);
    const expected = session.get("csrfToken");
    const csrf = form.get("csrfToken");
    if (typeof expected !== "string" || !csrf || !constantTimeEqual(csrf, expected)) return new Response(null, { status: 403, headers });
    const excluded = form.get("excluded");
    if (excluded !== "true" && excluded !== "false") return new Response(null, { status: 400, headers });
    headers.append("Set-Cookie", activityExclusionCookie(excluded === "true"));
    return redirect("/admin/dashboard", { status: 303, headers });
  } catch (error) {
    return new Response(null, { status: error instanceof ActionSecurityError ? error.status : 400, headers });
  }
}

interface DashboardModule {
  id: string;
  title: string;
  description: string;
  status: string;
  isActive: boolean;
  href?: string;
}

const MODULES: DashboardModule[] = [
  { id: "monthly-content", title: "Offres mensuelles", description: "Formules de production, gestion des publications, tarifs et textes FR/EN.", status: "Actif", isActive: true, href: "/admin/monthly-content" },
  { id: "notifications", title: "Notifications", description: "Alertes internes, destinataires et historique des envois.", status: "Actif", isActive: true, href: "/admin/notifications" },
  { id: "gallery-groups", title: "Groupes clients", description: "Regrouper des galeries et gérer leurs codes d’accès.", status: "Actif", isActive: true, href: "/admin/gallery-groups" },
  { id: "statistics", title: "Statistiques du site", description: "Consultations publiques et projets les plus consultés sur 7, 30 ou 90 jours.", status: "Actif", isActive: true, href: "/admin/statistics" },
  {
    id: "home",
    title: "Accueil",
    description: "Gestion des accroches, showreel, duo, savoir-faire, contact et bloc SEMPRA.",
    status: "Actif",
    isActive: true,
    href: "/admin/home",
  },
  {
    id: "portfolio",
    title: "Projets et portfolio",
    description: "Création des fiches projets, catégorisation, photos et vidéos associées.",
    status: "Actif",
    isActive: true,
    href: "/admin/portfolio",
  },
  {
    id: "services",
    title: "Services photo et vidéo",
    description: "Textes, prestations, appels au devis et référencement des pages FR et EN.",
    status: "Actif",
    isActive: true,
    href: "/admin/services",
  },
  {
    id: "studio",
    title: "Studio",
    description: "Présentation de l'équipe, portraits Ludovic & Maxime, rôles et approche.",
    status: "Actif",
    isActive: true,
    href: "/admin/studio",
  },
  {
    id: "studios",
    title: "Passerelle StudioLM",
    description: "Photographies d'arrière-plan et cadrages des panneaux SEMPRA et Parallax (/studios).",
    status: "Actif",
    isActive: true,
    href: "/admin/studios",
  },
  {
    id: "contact",
    title: "Contact",
    description: "Coordonnées professionnelles, formulaire, types de projet et statut SMTP.",
    status: "Actif",
    isActive: true,
    href: "/admin/contact",
  },
  {
    id: "company",
    title: "Paramètres de l'entreprise",
    description: "Dénomination, siège social, TVA, BCE, contacts et hébergement.",
    status: "Actif",
    isActive: true,
    href: "/admin/company",
  },
  {
    id: "galleries",
    title: "Galeries clients",
    description: "Création des galeries privées, codes uniques et gestion des accès clients.",
    status: "Actif",
    isActive: true,
    href: "/admin/galleries",
  },
  {
    id: "retention",
    title: "Conservation et suppression",
    description: "Cycle de conservation, prévision des purges, exports privés et suppression sécurisée des galeries.",
    status: "Actif",
    isActive: true,
    href: "/admin/data-retention",
  },
  {
    id: "legal",
    title: "Pages légales et cookies",
    description: "Édition bilingue FR/EN, mentions légales, confidentialité, CGV et inventaire des traceurs.",
    status: "Actif",
    isActive: true,
    href: "/admin/legal",
  },
];

type DashboardData = { csrfToken: string; excluded: boolean; recentGalleries: ReturnType<typeof getRecentlyViewedGalleries>; storage: StorageOverview };

export default function AdminDashboardPage() {
  const { csrfToken, excluded = false, recentGalleries = [], storage } = useLoaderData<DashboardData>();
  const navigation = useNavigation();
  const isLoggingOut = navigation.state === "submitting" && navigation.formAction === "/admin/logout";

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <h1 className={styles.brandTitle}>Administration Parallax</h1>
          <span className={styles.statusBadge}>Session active</span>
        </div>
        <Form method="post" action="/admin/logout" className={styles.logoutForm}>
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <button
            type="submit"
            disabled={isLoggingOut}
            className={styles.logoutButton}
          >
            {isLoggingOut ? "Deconnexion..." : "Se deconnecter"}
          </button>
        </Form>
      </header>

      <main className={styles.mainContent}>
        <div className={styles.leadSection}>
          <h2 className={styles.pageTitle}>Modules d'administration</h2>
          <p className={styles.pageSubtitle}>
            Sélectionnez un module pour administrer le contenu, les galeries et les paramètres du site Parallax.
          </p>
        </div>

        <div className={styles.overviewGrid}>
          <section className={styles.overviewCard}>
            <h3>Activité de ce navigateur</h3>
            <p className={styles.preferenceStatus} role="status">{excluded ? "Exclusion active" : "Consultations comptabilisées"}</p>
            <Form method="post" action="/admin/dashboard">
              <input type="hidden" name="csrfToken" value={csrfToken} />
              <input type="hidden" name="excluded" value={excluded ? "false" : "true"} />
              <button type="submit" className={styles.secondaryButton} disabled={navigation.state !== "idle"}>
                {excluded ? "Désactiver l'exclusion" : "Exclure ce navigateur des statistiques et des notifications"}
              </button>
            </Form>
            <p>Le réglage reste actif après déconnexion. Chaque navigateur ou profil doit être réglé séparément. Les données historiques sont conservées.</p>
          </section>
          <section className={styles.overviewCard}>
            <h3>Stockage</h3>
            <strong className={styles.storageAmount}>{storage?.dataBytes != null ? formatStorageBytes(storage.dataBytes) : "Indisponible"}</strong>
            <p>Données Parallax mesurées{storage?.partial ? " (mesure partielle)" : ""}.</p>
            {storage?.volumes.map((volume, index) => <div key={index} className={styles.volume}>
              <h4>{volume.labels.join(" · ")}</h4>
              <meter className={styles.storageMeter} value={volume.total - volume.free} max={volume.total} aria-label="Espace occupé ou réservé" />
              <p>{formatStorageBytes(volume.used)} utilisés · {formatStorageBytes(volume.free)} libres · {formatStorageBytes(volume.total)} au total</p>
              {volume.low && <p className={styles.lowStorage} role="status">Espace faible (moins de 20 Go ou de 10 % libres).</p>}
            </div>)}
            {storage?.measuredAt && <p>Mesuré le {new Intl.DateTimeFormat("fr-BE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Brussels" }).format(storage.measuredAt)}. Actualisé toutes les 5 minutes à la consultation.</p>}
          </section>
          <section className={styles.overviewCard}>
            <h3>Galeries récemment consultées</h3>
            {recentGalleries.length ? <ul className={styles.recentList}>
              {recentGalleries.map(gallery => <li key={gallery.id}>
                <Link to={"/admin/galleries/" + gallery.id + "/statistics"}>{gallery.title}</Link>
                <span>{new Intl.DateTimeFormat("fr-BE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Brussels" }).format(gallery.lastVisit)}</span>
              </li>)}
            </ul> : <p>Aucune consultation datée enregistrée.</p>}
            <Link to="/admin/galleries" className={styles.cardActionActive}>Toutes les galeries →</Link>
          </section>
        </div>

        <div className={styles.grid}>
          {MODULES.map((mod) => {
            if (mod.isActive && mod.href) {
              return (
                <Link
                  key={mod.id}
                  to={mod.href}
                  className={`${styles.card} ${styles.cardActive}`}
                >
                  <div>
                    <span className={`${styles.cardBadge} ${styles.cardBadgeActive}`}>
                      {mod.status}
                    </span>
                    <h3 className={styles.cardTitle}>{mod.title}</h3>
                    <p className={styles.cardDescription}>{mod.description}</p>
                  </div>
                  <div className={styles.cardFooter}>
                    <span className={styles.cardActionActive}>
                      Administrer →
                    </span>
                  </div>
                </Link>
              );
            }

            return (
              <article key={mod.id} className={styles.card}>
                <div>
                  <span className={styles.cardBadge}>{mod.status}</span>
                  <h3 className={styles.cardTitle}>{mod.title}</h3>
                  <p className={styles.cardDescription}>{mod.description}</p>
                </div>
                <div className={styles.cardFooter}>
                  <button
                    type="button"
                    disabled
                    className={styles.cardActionDisabled}
                  >
                    Indisponible dans ce lot
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </main>
    </div>
  );
}
