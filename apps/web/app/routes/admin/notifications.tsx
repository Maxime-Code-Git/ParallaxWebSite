import { randomUUID } from "node:crypto";
import { Form, Link, useActionData, useLoaderData, useNavigation, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders, composeAdminHeaders, validateSecureAdminMutation } from "../../lib/admin-auth.server";
import { commitSession } from "../../lib/session.server";
import { ActionSecurityError } from "../../lib/security.server";
import { isBrowserExcluded } from "../../lib/activity-preferences.server";
import { getSmtpDiagnostic } from "../../lib/mailer.server";
import { getNotificationSettings, saveNotificationSettings, getNotificationHistory, testNotificationSmtp, notificationsAreSimulated, NotificationSettingsError, type DeliveryStatus } from "../../lib/notifications.server";
import { notificationKinds, notificationLabels, type NotificationSettings } from "../../lib/notifications.shared";
import styles from "./galleries.module.css";
import pageStyles from "./notifications.module.css";

export const headers = composeAdminHeaders;
export function meta() { return [{ title: "Notifications | Parallax" }, { name: "robots", content: "noindex, nofollow" }]; }

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  let csrfToken = session.get("csrfToken");
  if (!csrfToken) {
    csrfToken = randomUUID();
    session.set("csrfToken", csrfToken);
    headers.set("Set-Cookie", await commitSession(session));
  }
  return Response.json({ settings: getNotificationSettings(), history: getNotificationHistory(), csrfToken, excluded: isBrowserExcluded(request),
    smtp: getSmtpDiagnostic(), simulated: notificationsAreSimulated() }, { headers });
}

export async function action({ request }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  try {
    const form = await validateSecureAdminMutation(request, session.get("csrfToken") || "");
    if (form.get("intent") === "test") {
      const { recipients } = getNotificationSettings();
      if (!recipients.length) throw new NotificationSettingsError("Enregistrez au moins une adresse avant le test.");
      return Response.json({ test: await testNotificationSmtp(recipients) }, { headers });
    }
    if (form.get("intent") !== "save") throw new NotificationSettingsError("Action invalide.");
    const revision = Number(form.get("revision"));
    if (!form.has("revision") || !Number.isSafeInteger(revision) || revision < 0) throw new NotificationSettingsError("Révision invalide.");
    const events = Object.fromEntries(notificationKinds.map(kind => [kind, form.get(kind) === "on"])) as NotificationSettings["events"];
    saveNotificationSettings({
      revision, enabled: form.get("enabled") === "on", events,
      recipients: (form.get("recipients") || "").split(/[,;\n]+/),
      expiryDays: Number(form.get("expiryDays")), storageFreePercent: Number(form.get("storageFreePercent")),
    });
    return Response.json({ success: "Réglages enregistrés." }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof NotificationSettingsError ? error.message : "Impossible de traiter la demande." },
      { status: error instanceof NotificationSettingsError || error instanceof ActionSecurityError ? error.status : 400, headers });
  }
}

type Data = {
  settings: NotificationSettings; history: ReturnType<typeof getNotificationHistory>; csrfToken: string; excluded: boolean;
  smtp: ReturnType<typeof getSmtpDiagnostic>; simulated: boolean;
};
type ActionData = { success?: string; error?: string; test?: Awaited<ReturnType<typeof testNotificationSmtp>> };
const descriptions = {
  first_visit: "Première consultation externe d'une galerie, si elle n'a pas déjà été consultée.",
  first_download: "Premier transfert entièrement terminé. Les téléchargements interrompus sont ignorés.",
  approved: "Nouvelle validation d'une photo, d'une vidéo ou d'un contenu.",
  changes: "Nouvelle demande de modification, avec le commentaire du client.",
  expiry: "Alerte unique par échéance d'une galerie publiée.",
  storage: "Alerte par volume lorsque l'espace libre devient insuffisant.",
};
const statusLabels: Record<DeliveryStatus, string> = {
  queued: "En attente", sending: "En cours", sent: "Envoyé", failed: "Échec", skipped: "Ignoré", uncertain: "Résultat incertain", simulated: "Simulé",
};
const formatDate = new Intl.DateTimeFormat("fr-BE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Brussels" });

function Toggle({ name, label, description, checked }: { name: string; label: string; description?: string; checked: boolean }) {
  return <label className={pageStyles.toggleRow}>
    <span><strong>{label}</strong>{description && <span className={pageStyles.description}>{description}</span>}</span>
    <input className={pageStyles.switchInput} name={name} type="checkbox" role="switch" aria-label={label} defaultChecked={checked} />
    <span className={pageStyles.switchTrack} aria-hidden="true" />
  </label>;
}

export default function NotificationsPage() {
  const { settings, history, csrfToken, smtp, simulated, excluded } = useLoaderData<Data>();
  const result = useActionData<ActionData>();
  const busy = useNavigation().state !== "idle";
  return <div className={styles.container}>
    <header className={styles.header}><div className={styles.headerLeft}>
      <Link to="/admin/dashboard" className={styles.backLink}>← Tableau de bord</Link>
      <h1 className={styles.pageTitle}>Notifications internes</h1>
    </div></header>
    <main className={styles.content}>
      {result?.error && <p className={styles.alertError} role="alert">{result.error}</p>}
      {result?.success && <p className={styles.alertSuccess} role="status">{result.success}</p>}
      <div className={pageStyles.layout}>
        <Form method="post" className={pageStyles.panel} key={settings.revision}>
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <input type="hidden" name="revision" value={settings.revision} />
          <h2>Réglages</h2>
          <fieldset disabled={busy} className={pageStyles.fieldset}>
            <Toggle name="enabled" label="Activer les notifications" description="Recevoir uniquement les types d'alertes sélectionnés." checked={settings.enabled} />
            <label className={pageStyles.field}>Destinataires
              <textarea name="recipients" className={styles.textarea} rows={3} maxLength={2800} defaultValue={settings.recipients.join("\n")} placeholder="Une adresse par ligne" />
              <span className={pageStyles.description}>Jusqu'à 10 adresses. Les destinataires sont enregistrés avec les réglages.</span>
            </label>
            <h3>Événements</h3>
            {notificationKinds.map(kind => <Toggle key={kind} name={kind} label={notificationLabels[kind]} description={descriptions[kind]} checked={settings.events[kind]} />)}
            <div className={pageStyles.thresholds}>
              <label className={pageStyles.field}>Expiration (jours)
                <input className={styles.input} name="expiryDays" type="number" min={1} max={90} required defaultValue={settings.expiryDays} />
              </label>
              <label className={pageStyles.field}>Espace libre minimal (%)
                <input className={styles.input} name="storageFreePercent" type="number" min={1} max={95} required defaultValue={settings.storageFreePercent} />
              </label>
            </div>
            <button type="submit" name="intent" value="save" className={styles.btn + " " + styles.btnPrimary}>Enregistrer les réglages</button>
          </fieldset>
        </Form>
        <aside className={pageStyles.sidebar}>
          <section className={pageStyles.panel}>
            <h2>Transport SMTP</h2>
            <span className={smtp.status === "configured" ? pageStyles.good : pageStyles.warning}>
              {smtp.status === "configured" ? "Configuration disponible" : smtp.status === "invalid" ? "Configuration invalide" : "Configuration incomplète"}
            </span>
            {smtp.status !== "configured" && <p className={pageStyles.description}>Vérifiez les paramètres SMTP de Parallax.</p>}
            {simulated && <p className={pageStyles.notice}>Mode local : tous les envois, y compris le test, sont simulés. Aucun e-mail réel ne part depuis cet environnement.</p>}
            <Form method="post" className={pageStyles.testForm}>
              <input type="hidden" name="csrfToken" value={csrfToken} />
              <button type="submit" name="intent" value="test" disabled={busy || settings.recipients.length === 0} className={styles.btn + " " + styles.btnSecondaryAccent}>Tester SMTP</button>
            </Form>
            <p className={pageStyles.description}>Utilise les destinataires enregistrés. Ce test ne crée aucun événement de galerie.</p>
            {result?.test && <ul className={pageStyles.testResults} role="status">{result.test.map(item => <li key={item.recipient}>{item.recipient} · {statusLabels[item.status]}</li>)}</ul>}
          </section>
          <section className={pageStyles.panel}>
            <h2>Ce navigateur</h2>
            <span className={excluded ? pageStyles.good : pageStyles.warning}>{excluded ? "Exclu des alertes" : "Activités prises en compte"}</span>
            <p className={pageStyles.description}>Les consultations, téléchargements et décisions effectués depuis un navigateur exclu ne déclenchent pas de notifications.</p>
            <Link to="/admin/dashboard" className={styles.btn + " " + styles.btnSecondary}>Gérer l'exclusion</Link>
          </section>
        </aside>
      </div>
      <section className={pageStyles.panel + " " + pageStyles.history}>
        <h2>Derniers envois</h2>
        {history.length === 0 ? <p className={pageStyles.description}>Aucun envoi enregistré.</p> :
          <div className={pageStyles.historyList}>{history.map(item => <article key={item.id} className={pageStyles.historyRow}>
            <div><strong>{notificationLabels[item.kind]}</strong>
              <Link to={item.admin_path}>{item.title}</Link>
              <span className={pageStyles.description}>{item.recipient} · {formatDate.format(item.occurred_at)}</span>
            </div>
            <div className={pageStyles.delivery}><span className={pageStyles.status} data-status={item.status}>{statusLabels[item.status]}</span>
              <span className={pageStyles.description}>{item.attempts} tentative(s) · {formatDate.format(item.updated_at)}</span>
              {item.last_result && <span className={pageStyles.description}>{item.last_result}</span>}
            </div>
          </article>)}</div>}
      </section>
    </main>
  </div>;
}
