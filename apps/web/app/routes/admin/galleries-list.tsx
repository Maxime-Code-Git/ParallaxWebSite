import {
  Link,
  useLoaderData,
  type LoaderFunctionArgs,
} from "react-router";
import {
  requireValidAdminSession,
  createAdminHeaders,
} from "../../lib/admin-auth.server";
import { getGalleries } from "../../lib/gallery.server";
import { getGroups, getGroupMembers } from "../../lib/gallery-groups.server";
import { getGalleryActivitySummaries, type GalleryActivitySummary } from "../../lib/gallery-activity.server";
import styles from "./galleries.module.css";
import groupStyles from "./gallery-client-tools.module.css";

export function meta() {
  return [
    { title: "Galeries clients | Administration Parallax" },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

interface LoaderData {
  galleries: ReturnType<typeof getGalleries>;
  activity: Record<string, GalleryActivitySummary>;
  groups: { id: string; name: string; memberIds: string[] }[];
}

export async function loader({ request }: LoaderFunctionArgs) {
  await requireValidAdminSession(request);
  const galleries = getGalleries();
  const groups = getGroups().map(group => ({ id: group.id, name: group.name, memberIds: getGroupMembers(group.id).map(member => member.id) }));
  return Response.json({ galleries, groups, activity: getGalleryActivitySummaries() }, { headers: createAdminHeaders() });
}

export default function AdminGalleriesListPage() {
  const { galleries, activity, groups } = useLoaderData<LoaderData>();
  const galleryById = new Map(galleries.map(gallery => [gallery.id, gallery]));
  const groupedIds = new Set(groups.flatMap(group => group.memberIds));
  const ungrouped = galleries.filter(gallery => !groupedIds.has(gallery.id));
  const now = Date.now();

  function galleryCard(g: LoaderData["galleries"][number], grouped = false) {
    const isExpired = g.expires_at !== null && g.expires_at < now;
    let statusLabel = "Brouillon";
    let statusClass = styles.statusDraft;

    if (g.status === "published") {
      statusLabel = isExpired ? "Expirée" : "Publiée";
      statusClass = isExpired ? styles.statusDraft : styles.statusPublished;
    } else if (g.status === "archived") {
      statusLabel = "Archivée";
      statusClass = styles.statusArchived;
    }

    return (
      <div key={g.id} className={styles.galleryCard}>
        <div>
          <div className={styles.cardTop}>
            <div>
              {grouped ? <h3 className={styles.cardTitle}>{g.title}</h3> : <h2 className={styles.cardTitle}>{g.title}</h2>}
              <p className={styles.cardSubtitle}>
                Client : {g.client_name} · {g.project_date}
              </p>
            </div>
            <span className={`${styles.statusPill} ${statusClass}`}>
              {statusLabel}
            </span>
          </div>

          <div className={styles.cardStats}>
            <span>📷 {g.photoCount} photo{g.photoCount > 1 ? "s" : ""}</span>
            <span>🎬 {g.videoCount} vidéo{g.videoCount > 1 ? "s" : ""}</span>
            <span>🔑 Code v{g.codeVersion}</span>
            <span>{activity[g.id]?.visits ?? 0} consultations</span>
            <span>{activity[g.id]?.downloads ?? 0} demandes de téléchargement</span>
          </div>

          {g.expires_at && (
            <p className={`${styles.codeMeta} ${styles.codeMetaSpaced}`}>
              Expiration : {new Date(g.expires_at).toLocaleDateString("fr-FR")}
            </p>
          )}
        </div>

        <div className={styles.cardActions}>
          <Link to={`/admin/galleries/${g.id}/statistics`} className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSmall}`}>
            Statistiques
          </Link>
          <Link
            to={`/admin/galleries/${g.id}`}
            className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSmall}`}
          >
            Gérer la galerie
          </Link>
          {g.status === "published" && (
            <Link
              to={`/fr/galerie/${g.public_id}`}
              target="_blank"
              rel="noreferrer"
              className={`${styles.btn} ${styles.btnSmall} ${styles.btnSecondaryAccent}`}
            >
              Voir client ↗
            </Link>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <Link to="/admin/dashboard" className={styles.backLink}>
            ← Tableau de bord
          </Link>
          <h1 className={styles.pageTitle}>Galeries clients</h1>
        </div>
        <div className={styles.headerActions}>
          <Link to="/admin/gallery-groups" className={`${styles.btn} ${styles.btnSecondary}`}>Groupes clients</Link>
          <Link to="/admin/galleries/new" className={`${styles.btn} ${styles.btnPrimary}`}>
            + Nouvelle galerie
          </Link>
        </div>
      </header>

      <main className={styles.content}>
        {galleries.length === 0 ? (
          <div className={styles.sectionCard}>
            <p>Aucune galerie client enregistrée pour le moment.</p>
            <Link to="/admin/galleries/new" className={`${styles.btn} ${styles.btnPrimary}`}>
              Créer la première galerie
            </Link>
          </div>
        ) : (
          <div className={styles.grid}>
            {groups.filter(group => group.memberIds.length > 0).map(group => (
              <section key={group.id} className={groupStyles.galleryGroup} aria-label={group.name}>
                <header className={groupStyles.groupHeading}>
                  <div className={groupStyles.groupIdentity}>
                    <span className={groupStyles.folderIcon} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M3 7V5h7l2 3h9v12H3z" /></svg></span>
                    <div><h2>{group.name}</h2><p>{group.memberIds.length} galerie{group.memberIds.length === 1 ? "" : "s"}</p></div>
                  </div>
                  <Link to={"/admin/gallery-groups?group=" + group.id} className={`${styles.btn} ${styles.btnSecondary}`}>Paramètres du groupe</Link>
                </header>
                <div className={groupStyles.memberGrid}>
                  {group.memberIds.map(id => galleryById.get(id)).filter((gallery): gallery is LoaderData["galleries"][number] => Boolean(gallery)).map(gallery => galleryCard(gallery, true))}
                </div>
              </section>
            ))}
            {ungrouped.map(gallery => galleryCard(gallery))}
          </div>
        )}
      </main>
    </div>
  );
}
