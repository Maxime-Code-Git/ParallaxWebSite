import { data, Form, Link, useActionData, useLoaderData, useNavigation, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { SPECIALTY_IDS, SPECIALTY_PAGE_FIELDS, SPECIALTY_OFFER_COUNT, SPECIALTY_FAQ_COUNT, SPECIALTY_FAQ_FIELDS, SERVICE_OFFER_FIELDS, type SpecialtyId, type LocalizedString } from "@parallax/shared";
import { composeAdminHeaders, createAdminHeaders, requireValidAdminSession } from "../../lib/admin-auth.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { ActionSecurityError, readStrictFormUrlEncoded, validateOrigin } from "../../lib/security.server";
import { getRawSiteContent, RevisionConflictError, saveSpecialtyContent, ValidationError } from "../../lib/site-content.server";
import { getHomePortfolioOptions } from "../../lib/home-activity-links.server";
import { getSpecialty, specialtyPaths } from "../../lib/specialty-content";
import styles from "./adminForms.module.css";

const languages = ["fr", "en"] as const;
const pageLabels: Record<string, string> = { title: "Titre H1", seoTitle: "Titre SEO", description: "Meta description", intro: "Introduction", linkLabel: "Libellé du lien", quoteLabel: "Bouton de contact", process: "Déroulement" };
const prefixes = [...Object.keys(SPECIALTY_PAGE_FIELDS), ...Array.from({ length: SPECIALTY_OFFER_COUNT }, (_, i) => Object.keys(SERVICE_OFFER_FIELDS).map(key => `offerings.${i}.${key}`)).flat(), ...Array.from({ length: SPECIALTY_FAQ_COUNT }, (_, i) => Object.keys(SPECIALTY_FAQ_FIELDS).map(key => `faq.${i}.${key}`)).flat()];
const projectFields = Array.from({ length: 4 }, (_, i) => `project.${i}`);
function parseId(value: string | undefined): SpecialtyId {
  const id = SPECIALTY_IDS.find(item => item === value);
  if (!id) throw new Response("Not Found", { status: 404 });
  return id;
}
export const headers = composeAdminHeaders;
export function meta() { return [{ title: "Prestations spécialisées | Parallax" }, { name: "robots", content: "noindex, nofollow" }]; }
export async function loader({ request, params }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const id = parseId(params.specialty);
  const { content, isCorrupted } = getRawSiteContent();
  return data({ id, page: getSpecialty(content, id), csrfToken: session.get("csrfToken") || "", revision: content.revision, isCorrupted, projects: getHomePortfolioOptions().projects }, { headers: createAdminHeaders() });
}
export async function action({ request, params }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const id = parseId(params.specialty);
  const headers = createAdminHeaders();
  try {
    if (!validateOrigin(request)) throw new ActionSecurityError("Origine invalide.", 403);
    const form = await readStrictFormUrlEncoded(request, 192 * 1024, ["csrfToken", "revision", "selection", ...projectFields, ...prefixes.flatMap(prefix => languages.map(lang => `${prefix}.${lang}`))]);
    const csrf = form.get("csrfToken"), expected = session.get("csrfToken"), revision = form.get("revision");
    if (!csrf || !expected || !constantTimeEqual(csrf, expected)) throw new ActionSecurityError("Jeton de sécurité invalide.", 403);
    if (!revision || !/^[0-9a-f]{32}$/i.test(revision)) throw new ActionSecurityError("Révision invalide.", 400);
    const localized = (name: string) => ({ fr: form.get(`${name}.fr`), en: form.get(`${name}.en`) });
    const readBlocks = (section: string, fields: Record<string, number>, count: number) => Array.from({ length: count }, (_, i) => Object.fromEntries(Object.keys(fields).map(field => [field, localized(`${section}.${i}.${field}`)])));
    const selection = form.get("selection");
    if (selection !== "auto" && selection !== "manual") throw new ValidationError("Mode de sélection invalide.");
    const projectIds = projectFields.map(field => form.get(field)).filter((id): id is string => Boolean(id));
    if (selection === "manual") {
      const available = new Set(getHomePortfolioOptions().projects.map(project => project.id));
      if (projectIds.some(id => !available.has(id))) throw new ValidationError("Sélectionnez uniquement des projets publiés.");
    }
    saveSpecialtyContent(id, { ...Object.fromEntries(Object.keys(SPECIALTY_PAGE_FIELDS).map(field => [field, localized(field)])), offerings: readBlocks("offerings", SERVICE_OFFER_FIELDS, SPECIALTY_OFFER_COUNT), faq: readBlocks("faq", SPECIALTY_FAQ_FIELDS, SPECIALTY_FAQ_COUNT), ...(selection === "manual" ? { projectIds } : {}) }, revision);
    return data({ saved: true }, { headers });
  } catch (error) {
    if (error instanceof ActionSecurityError) { if (error.status === 405) headers.set("Allow", "POST"); return data({ error: error.message }, { status: error.status, headers }); }
    if (error instanceof RevisionConflictError) return data({ error: "Le contenu a changé. Rechargez la page." }, { status: 409, headers });
    if (error instanceof ValidationError) return data({ error: error.message }, { status: 422, headers });
    return data({ error: "Impossible d’enregistrer la prestation." }, { status: 500, headers });
  }
}
function Fields({ fields, labels, values, prefix = "" }: { fields: Record<string, number>; labels: Record<string, string>; values: Record<string, LocalizedString>; prefix?: string }) {
  return <div className={styles.row2}>{languages.map(lang => <div key={lang} lang={lang}><h3 className={styles.cardTitle}>{lang === "fr" ? "Français" : "English"}</h3>{Object.entries(fields).map(([field, maxLength]) => {
    const name = `${prefix}${field}.${lang}`;
    const props = { id: name, name, defaultValue: values[field][lang], required: true, maxLength };
    return <div key={name} className={styles.fieldGroup}><label htmlFor={name} className={styles.label}>{labels[field]}</label>{maxLength > 180 ? <textarea {...props} className={styles.textarea} rows={4} /> : <input {...props} className={styles.input} />}</div>;
  })}</div>)}</div>;
}
export default function AdminSpecialty() {
  const { id, page, csrfToken, revision, isCorrupted, projects } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  return <div className={styles.container}><header className={styles.header}><div className={styles.headerLeft}><Link to="/admin/services" className={styles.backLink}>← Services photo et vidéo</Link><h1 className={styles.pageHeading}>{page.linkLabel.fr}</h1></div></header>
    <main className={styles.mainContent}><p className={styles.sectionSubtitle}>Page publique <Link to={specialtyPaths[id].fr} target="_blank" rel="noopener noreferrer">FR</Link> / <Link to={specialtyPaths[id].en} target="_blank" rel="noopener noreferrer">EN</Link></p>
      {isCorrupted && <p role="alert" className={styles.alertError}>Le fichier de contenu est illisible. L’enregistrement est désactivé.</p>}{result && "error" in result && <p role="alert" className={styles.alertError}>{result.error}</p>}{result && "saved" in result && <p role="status" className={styles.alertSuccess}>Prestation enregistrée.</p>}
      <Form method="post" key={`${id}:${revision}`}><input type="hidden" name="csrfToken" value={csrfToken} /><input type="hidden" name="revision" value={revision} />
        <section className={styles.sectionCard}><h2 className={styles.sectionTitle}>Présentation et référencement</h2><Fields fields={SPECIALTY_PAGE_FIELDS} labels={pageLabels} values={Object.fromEntries((Object.keys(SPECIALTY_PAGE_FIELDS) as (keyof typeof SPECIALTY_PAGE_FIELDS)[]).map(field => [field,page[field]]))} /></section>
        <section className={styles.sectionCard}><h2 className={styles.sectionTitle}>Prestations</h2>{page.offerings.map((offer,i) => <details key={i} className={styles.monthlyPlan}><summary className={styles.cardTitle}>{offer.title.fr}</summary><Fields fields={SERVICE_OFFER_FIELDS} labels={{title:"Titre", text:"Description"}} values={offer} prefix={`offerings.${i}.`} /></details>)}</section>
        <section className={styles.sectionCard}><h2 className={styles.sectionTitle}>Questions fréquentes</h2>{page.faq.map((item,i) => <details key={i} className={styles.monthlyPlan}><summary className={styles.cardTitle}>{item.question.fr}</summary><Fields fields={SPECIALTY_FAQ_FIELDS} labels={{question:"Question",answer:"Réponse"}} values={item} prefix={`faq.${i}.`} /></details>)}</section>
        <section className={styles.sectionCard}><h2 className={styles.sectionTitle}>Réalisations publiées</h2><label className={styles.label} htmlFor="selection">Mode de sélection</label><select className={styles.input} name="selection" id="selection" defaultValue={page.projectIds === undefined ? "auto" : "manual"}><option value="auto">Automatique selon la prestation</option><option value="manual">Sélection manuelle</option></select><p className={styles.sectionSubtitle}>En mode manuel, sélectionnez jusqu’à quatre projets. Les projets dépubliés ne sont jamais affichés.</p>{projectFields.map((field,i) => <div key={field} className={styles.fieldGroup}><label className={styles.label} htmlFor={field}>Projet {i+1}</label><select className={styles.input} name={field} id={field} defaultValue={projects.some(project=>project.id===page.projectIds?.[i]) ? page.projectIds?.[i] : ""}><option value="">Aucun</option>{projects.map(project => <option key={project.id} value={project.id}>{project.title.fr}</option>)}</select></div>)}</section>
        <button type="submit" className={styles.submitButton} disabled={busy || isCorrupted}>Enregistrer la prestation</button>
      </Form></main></div>;
}
