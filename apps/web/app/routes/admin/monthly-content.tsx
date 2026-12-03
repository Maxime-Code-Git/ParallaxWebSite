import { data, Form, Link, useActionData, useLoaderData, useNavigation, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { MONTHLY_PAGE_FIELDS, MONTHLY_PRODUCTION_FIELDS, MONTHLY_SOCIAL_FIELDS, type LocalizedString } from "@parallax/shared";
import { composeAdminHeaders, createAdminHeaders, requireValidAdminSession } from "../../lib/admin-auth.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { ActionSecurityError, readStrictFormUrlEncoded, validateOrigin } from "../../lib/security.server";
import { getRawSiteContent, RevisionConflictError, saveMonthlyContent, ValidationError } from "../../lib/site-content.server";
import { getMonthlyContent, monthlyPaths, productionLabels, socialLabels } from "../../lib/monthly-content";
import styles from "./adminForms.module.css";

const languages = ["fr", "en"] as const;
const pageLabels: Record<keyof typeof MONTHLY_PAGE_FIELDS, string> = {
  title: "Titre", subtitle: "Sous-titre", intro: "Introduction", seoTitle: "Titre SEO", seoDescription: "Description SEO",
  linkLabel: "Lien vers la page", quoteLabel: "Bouton de contact", productionTitle: "Titre de la production", included: "Prestations incluses", terms: "Modalités de production",
  socialTitle: "Titre des options", socialIntro: "Introduction des options", socialTerms: "Modalités de publication",
};
const planGroups = [
  { key: "production", name: "Production mensuelle", fields: MONTHLY_PRODUCTION_FIELDS, labels: { title: "Nom", ...Object.fromEntries(Object.entries(productionLabels).map(([key, label]) => [key, label.fr])) } },
  { key: "social", name: "Gestion des publications", fields: MONTHLY_SOCIAL_FIELDS, labels: { title: "Nom", scope: "Périmètre", ...Object.fromEntries(Object.entries(socialLabels).map(([key, label]) => [key, label.fr])) } },
] as const;
const prefixes = [
  ...Object.keys(MONTHLY_PAGE_FIELDS),
  ...planGroups.flatMap(group => Array.from({ length: 3 }, (_, index) => Object.keys(group.fields).map(field => `${group.key}.${index}.${field}`)).flat()),
];
const prices = planGroups.flatMap(group => Array.from({ length: 3 }, (_, index) => `${group.key}.${index}.price`));

export const headers = composeAdminHeaders;
export function meta() { return [{ title: "Offres mensuelles | Parallax" }, { name: "robots", content: "noindex, nofollow" }]; }

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const { content, isCorrupted } = getRawSiteContent();
  return data({ csrfToken: session.get("csrfToken") || "", revision: content.revision, page: getMonthlyContent(content), isCorrupted }, { headers: createAdminHeaders() });
}

function parsePrice(value: string | null) {
  if (!value || !/^\d{1,6}(?:[,.]\d{1,2})?$/.test(value.trim())) throw new ValidationError("Saisissez un prix mensuel positif en euros, avec au plus deux décimales.");
  return Math.round(Number(value.trim().replace(",", ".")) * 100);
}

export async function action({ request }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  try {
    if (!validateOrigin(request)) throw new ActionSecurityError("Origine invalide.", 403);
    const form = await readStrictFormUrlEncoded(request, 512 * 1024, ["csrfToken", "revision", ...prices, ...prefixes.flatMap(prefix => languages.map(lang => `${prefix}.${lang}`))]);
    const csrf = form.get("csrfToken");
    const expected = session.get("csrfToken");
    if (!csrf || !expected || !constantTimeEqual(csrf, expected)) throw new ActionSecurityError("Jeton de sécurité invalide.", 403);
    const revision = form.get("revision");
    if (!revision || !/^[0-9a-f]{32}$/i.test(revision)) throw new ActionSecurityError("Révision invalide.", 400);
    const localized = (name: string) => ({ fr: form.get(`${name}.fr`), en: form.get(`${name}.en`) });
    const readPlans = (group: typeof planGroups[number]) => Array.from({ length: 3 }, (_, index) => ({
      ...Object.fromEntries(Object.keys(group.fields).map(field => [field, localized(`${group.key}.${index}.${field}`)])),
      priceCents: parsePrice(form.get(`${group.key}.${index}.price`)),
    }));
    saveMonthlyContent({ ...Object.fromEntries(Object.keys(MONTHLY_PAGE_FIELDS).map(field => [field, localized(field)])),
      production: readPlans(planGroups[0]), social: readPlans(planGroups[1]) }, revision);
    return data({ saved: true }, { headers });
  } catch (error) {
    if (error instanceof ActionSecurityError) {
      if (error.status === 405) headers.set("Allow", "POST");
      return data({ error: error.message }, { status: error.status, headers });
    }
    if (error instanceof RevisionConflictError) return data({ error: "Le contenu a changé. Rechargez la page avant de réessayer." }, { status: 409, headers });
    if (error instanceof ValidationError) return data({ error: error.message }, { status: 422, headers });
    return data({ error: "Impossible d’enregistrer les offres mensuelles." }, { status: 500, headers });
  }
}

function LocalizedFields({ fields, labels, values, prefix = "" }: { fields: Record<string, number>; labels: Record<string, string>; values: Record<string, LocalizedString>; prefix?: string }) {
  return <div className={styles.row2}>
    {languages.map(lang => <div key={lang} lang={lang}>
      <h3 className={styles.cardTitle}>{lang === "fr" ? "Français" : "English"}</h3>
      {Object.entries(fields).map(([field, maxLength]) => {
        const name = `${prefix}${field}.${lang}`;
        const props = { id: name, name, defaultValue: values[field][lang], required: true, maxLength };
        return <div key={name} className={styles.fieldGroup}>
          <label htmlFor={name} className={styles.label}>{labels[field]}</label>
          {maxLength > 180 ? <textarea {...props} className={styles.textarea} rows={4} /> : <input {...props} className={styles.input} type="text" />}
        </div>;
      })}
    </div>)}
  </div>;
}

export default function AdminMonthlyContent() {
  const { csrfToken, revision, page, isCorrupted } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  return <div className={styles.container}>
    <header className={styles.header}><div className={styles.headerLeft}>
      <Link to="/admin/dashboard" className={styles.backLink}>← Retour au tableau de bord</Link>
      <h1 className={styles.pageHeading}>Offres mensuelles</h1>
    </div></header>
    <main className={styles.mainContent}>
      <p className={styles.sectionSubtitle}>Page publique <Link to={monthlyPaths.fr} target="_blank" rel="noopener noreferrer">FR</Link> / <Link to={monthlyPaths.en} target="_blank" rel="noopener noreferrer">EN</Link></p>
      {isCorrupted && <p role="alert" className={styles.alertError}>Le fichier de contenu est illisible. L’enregistrement est désactivé.</p>}
      {result && "error" in result && <p role="alert" className={styles.alertError}>{result.error}</p>}
      {result && "saved" in result && <p role="status" className={styles.alertSuccess}>Offres enregistrées.</p>}
      <Form method="post" key={revision}>
        <input type="hidden" name="csrfToken" value={csrfToken} /><input type="hidden" name="revision" value={revision} />
        <section className={styles.sectionCard}>
          <h2 className={styles.sectionTitle}>Présentation et modalités</h2>
          <LocalizedFields fields={MONTHLY_PAGE_FIELDS} labels={pageLabels} values={Object.fromEntries((Object.keys(MONTHLY_PAGE_FIELDS) as (keyof typeof MONTHLY_PAGE_FIELDS)[]).map(field => [field, page[field]]))} />
        </section>
        {planGroups.map(group => <section key={group.key} className={styles.sectionCard}>
          <h2 className={styles.sectionTitle}>{group.name}</h2>
          <p className={styles.sectionSubtitle}>Prix indicatif mensuel en euros HTVA, commun aux deux langues.</p>
          {page[group.key].map((plan, index) => {
            const priceName = `${group.key}.${index}.price`;
            return <details key={priceName} className={styles.monthlyPlan}>
              <summary className={styles.cardTitle}>{plan.title.fr} · {plan.priceCents / 100} €</summary>
              <div className={styles.fieldGroup}>
                <label htmlFor={priceName} className={styles.label}>Prix mensuel HTVA (€)</label>
                <input id={priceName} name={priceName} className={styles.input} inputMode="decimal" required maxLength={9} defaultValue={String(plan.priceCents / 100).replace(".", ",")} />
              </div>
              <LocalizedFields fields={group.fields} labels={group.labels} values={Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "priceCents")) as Record<string, LocalizedString>} prefix={`${group.key}.${index}.`} />
            </details>;
          })}
        </section>)}
        <button type="submit" disabled={busy || isCorrupted} className={styles.submitButton}>{busy ? "Enregistrement…" : "Enregistrer les offres"}</button>
      </Form>
    </main>
  </div>;
}
