import { Link, useLoaderData, type LoaderFunctionArgs, type HeadersArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders, composeAdminHeaders } from "../../lib/admin-auth.server";
import { getPublicStatistics, statisticsPeriods, type StatisticsPeriod } from "../../lib/public-statistics.server";
import styles from "./statistics.module.css";

export function meta() {
  return [{ title: "Statistiques publiques | Administration Parallax" }, { name: "robots", content: "noindex, nofollow" }];
}
export function headers(args: HeadersArgs) { return composeAdminHeaders(args); }

export async function loader({ request }: LoaderFunctionArgs) {
  await requireValidAdminSession(request);
  const raw = Number(new URL(request.url).searchParams.get("days"));
  const period = statisticsPeriods.includes(raw as StatisticsPeriod) ? raw as StatisticsPeriod : 30;
  return Response.json(getPublicStatistics(period), { headers: createAdminHeaders() });
}

const dayLabel = (day: string) => new Intl.DateTimeFormat("fr-BE", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(day + "T00:00:00Z"));
const number = new Intl.NumberFormat("fr-BE");

export default function StatisticsPage() {
  const { period, total, daily, projects, collectedSince } = useLoaderData<ReturnType<typeof getPublicStatistics>>();
  const peak = Math.max(1, ...daily.map(day => day.views));
  const points = daily.map((day, index) => (24 + index * 672 / (daily.length - 1)) + "," + (160 - 132 * day.views / peak)).join(" ");
  return <main className={styles.container}>
    <Link to="/admin/dashboard" className={styles.back}>← Tableau de bord</Link>
    <h1>Statistiques du site</h1>
    <nav aria-label="Période" className={styles.periods}>
      {[7, 30, 90].map(days => <Link key={days} to={"?days=" + days} aria-current={days === period ? "page" : undefined} className={days === period ? styles.active : ""}>{days} jours</Link>)}
    </nav>
    <section className={styles.card}>
      <h2>Consultations publiques</h2>
      <strong className={styles.total}>{number.format(total)}</strong>
      <p>Pages vues comptabilisées sur les {period} derniers jours, en incluant aujourd'hui. Les visiteurs distincts ne sont pas mesurés.</p>
      <p>Collecte depuis le {new Intl.DateTimeFormat("fr-BE", { dateStyle: "medium", timeZone: "Europe/Brussels" }).format(collectedSince)}.</p>
    </section>
    <section className={styles.card}>
      <h2>Évolution quotidienne</h2>
      {total === 0 ? <p>Aucune consultation enregistrée sur cette période.</p> : <>
        <svg className={styles.chart} viewBox="0 0 720 180" role="img" aria-label="Évolution quotidienne des consultations publiques">
          <line x1="24" y1="160" x2="696" y2="160" className={styles.axis} />
          <line x1="24" y1="28" x2="696" y2="28" className={styles.axis} />
          <polyline points={points} className={styles.line} />
          <text x="24" y="20" className={styles.axisText}>{number.format(peak)}</text>
          <text x="24" y="178" className={styles.axisText}>0</text>
        </svg>
        <div className={styles.chartLabels}><span>{dayLabel(daily[0].day)}</span><span>{dayLabel(daily[Math.floor(daily.length / 2)].day)}</span><span>{dayLabel(daily[daily.length - 1].day)}</span></div>
      </>}
      <details className={styles.dailyDetails}><summary>Voir les chiffres par jour</summary>
        <table className={styles.table}><thead><tr><th>Date</th><th>Consultations</th></tr></thead>
          <tbody>{daily.map(day => <tr key={day.day}><td>{dayLabel(day.day)}</td><td>{number.format(day.views)}</td></tr>)}</tbody>
        </table>
      </details>
    </section>
    <section className={styles.card}>
      <h2>Projets les plus consultés</h2>
      {projects.length === 0 ? <p>Aucune fiche projet consultée sur cette période.</p> : <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Projet</th><th>Catégorie</th><th>Consultations</th></tr></thead>
        <tbody>{projects.map(project => <tr key={project.id}><td>{project.href ? <Link to={project.href}>{project.title}</Link> : project.title}</td><td>{project.category}</td><td>{number.format(project.views)}</td></tr>)}</tbody>
      </table></div>}
    </section>
  </main>;
}
