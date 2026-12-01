import { Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { getGalleryById } from "../../lib/gallery.server";
import { emptyActivitySummary, getGalleryActivity, getGalleryActivitySummaries, type GalleryActivityEvent, type GalleryActivitySummary } from "../../lib/gallery-activity.server";
import styles from "./galleries.module.css";
import statisticsStyles from "./galleries-statistics.module.css";

const PAGE_SIZE = 50;
const kinds: Record<GalleryActivityEvent["kind"], string> = {
  visit: "Consultation", photo: "Photo originale", video: "Vidéo originale", original: "Fichier original", photos: "ZIP photos",
  videos: "ZIP vidéos", all: "ZIP galerie complète", social: "Publication réseaux sociaux",
};
const statuses: Record<GalleryActivityEvent["status"], string> = {
  viewed: "Consultée", started: "En cours ou état inconnu", completed: "Transfert terminé",
  interrupted: "Interrompu", historical: "Historique · résultat inconnu",
};
const dateFormat = new Intl.DateTimeFormat("fr-BE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Brussels" });
const countries = new Intl.DisplayNames(["fr"], { type: "region" });

function formatDate(date: number | null) { return date === null ? "Date inconnue" : dateFormat.format(date); }
function formatLocation(city: string | null, country: string | null) { return [city, country ? countries.of(country) : null].filter(Boolean).join(", ") || "—"; }
function formatBytes(bytes: number | null) {
  if (bytes === null) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} Go`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${bytes} octets`;
}

export function meta() { return [{ title: "Statistiques de galerie | Parallax Admin" }, { name: "robots", content: "noindex, nofollow" }]; }

export async function loader({ request, params }: LoaderFunctionArgs) {
  await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  const gallery = getGalleryById(params.id || "");
  if (!gallery) throw new Response("Galerie introuvable", { status: 404, headers });
  const raw = Number(new URL(request.url).searchParams.get("page") || 1);
  const page = Number.isSafeInteger(raw) && raw >= 1 && raw <= 1_000_000 ? raw : 1;
  return Response.json({ galleryId: gallery.id, title: gallery.title, page,
    summary: getGalleryActivitySummaries()[gallery.id] || emptyActivitySummary,
    ...getGalleryActivity(gallery.id, (page - 1) * PAGE_SIZE, PAGE_SIZE),
  }, { headers });
}

type LoaderData = { galleryId: string; title: string; page: number; summary: GalleryActivitySummary } & ReturnType<typeof getGalleryActivity>;

export default function GalleryStatisticsPage() {
  const { galleryId, title, page, summary, events, total, breakdown, locations } = useLoaderData<LoaderData>();
  const metrics = [
    ["Consultations", summary.visits], ["Demandes de téléchargement", summary.downloads],
    ["Transferts terminés", summary.completed], ["Transferts interrompus", summary.interrupted],
    ["Historique récupéré", summary.historical], ["En cours ou état inconnu", summary.started],
    ["Médias transférés", summary.deliveredFiles], ["Dernière consultation datée", summary.lastVisit ? formatDate(summary.lastVisit) : "—"],
    ["Volume transféré", formatBytes(summary.bytes)], ["Dernière demande datée", summary.lastDownload ? formatDate(summary.lastDownload) : "—"],
  ];
  return <div className={styles.container}>
    <header className={styles.header}>
      <div className={styles.headerLeft}>
        <Link to={`/admin/galleries/${galleryId}`} className={styles.backLink}>← Gérer la galerie</Link>
        <h1 className={styles.pageTitle}>Statistiques · {title}</h1>
      </div>
      <Link to="/admin/galleries" className={`${styles.btn} ${styles.btnSecondary}`}>Toutes les galeries</Link>
    </header>
    <main className={styles.content}>
      <div className={statisticsStyles.metrics}>{metrics.map(([label, value]) => <div key={label} className={styles.sectionCard}>
        <p className={statisticsStyles.metricLabel}>{label}</p><strong>{value}</strong>
      </div>)}</div>
      <section className={styles.sectionCard}>
        <h2>Activité par catégorie</h2>
        <div className={statisticsStyles.breakdown}>{breakdown.map(item => <span key={item.kind}>{kinds[item.kind]} <strong>{item.count}</strong></span>)}</div>
        {!breakdown.length && <p>Aucune activité enregistrée.</p>}
      </section>
      {!!locations.length && <section className={styles.sectionCard}>
        <h2>Provenance de l’activité</h2>
        <div className={statisticsStyles.breakdown}>{locations.map(location => <span key={`${location.country}/${location.city}`}>
          <strong>{formatLocation(location.city, location.country)}</strong> · {location.visits} consultation(s), {location.downloads} téléchargement(s)
        </span>)}</div>
      </section>}
      <section className={styles.sectionCard}>
        <h2>Historique ({total})</h2>
        <p className={statisticsStyles.note}>Une consultation correspond à un chargement de la galerie. Un transfert terminé signifie que Parallax a envoyé le flux complet. La localisation est approximative et dépend des informations disponibles. Les anciens logs peuvent ne pas contenir de date ou de résultat fiable.</p>
        {events.length ? <div className={statisticsStyles.tableScroll}><table className={statisticsStyles.table}>
          <thead><tr><th>Date (Belgique)</th><th>Action</th><th>Fichier / publication</th><th>Fichiers</th><th>Volume</th><th>Localisation</th><th>État</th></tr></thead>
          <tbody>{events.map(event => <tr key={event.id}>
            <td>{formatDate(event.occurred_at)}</td><td>{kinds[event.kind]}</td><td>{event.label || "—"}</td>
            <td>{event.item_count ?? "—"}</td><td>{formatBytes(event.bytes)}</td>
            <td>{formatLocation(event.city, event.country)}</td>
            <td className={statisticsStyles[event.status]}>{statuses[event.status]}</td>
          </tr>)}</tbody>
        </table></div> : <p>Aucun événement sur cette page.</p>}
        <nav className={statisticsStyles.pagination} aria-label="Pages de l'historique">
          {page > 1 && <Link className={`${styles.btn} ${styles.btnSecondary}`} to={`?page=${page - 1}`}>Précédent</Link>}
          <span>Page {page} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
          {page * PAGE_SIZE < total && <Link className={`${styles.btn} ${styles.btnSecondary}`} to={`?page=${page + 1}`}>Suivant</Link>}
        </nav>
      </section>
    </main>
  </div>;
}
