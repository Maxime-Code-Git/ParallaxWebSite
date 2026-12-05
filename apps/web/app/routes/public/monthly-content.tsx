import { specialtyLinks } from "../../lib/specialty-content";
import { Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import type { Route } from "./+types/monthly-content";
import type { LocalizedString, MonthlyProduction, MonthlySocial } from "@parallax/shared";
import { Footer } from "../../components/public/Footer";
import { Header } from "../../components/public/Header";
import { ScrollToTop } from "../../components/public/ScrollToTop";
import { ENV } from "../../lib/env.server";
import { getMonthlyContent, monthlyPaths, productionLabels, socialLabels } from "../../lib/monthly-content";
import { getServicesContent, services } from "../../lib/service-content";
import { getSiteContent } from "../../lib/site-content.server";
import { cleanCommonContent } from "../../lib/site-content.shared";
import { getParallaxSocialProfiles } from "../../lib/social-profiles";
import base from "./service.module.css";
import styles from "./monthly-content.module.css";

export function loader({ url }: LoaderFunctionArgs) {
  const lang = url.pathname.startsWith("/en/") ? "en" as const : "fr" as const;
  const site = getSiteContent();
  const serviceContent = getServicesContent(site);
  return { lang, specialties: specialtyLinks(site, lang), page: getMonthlyContent(site), area: serviceContent.area[lang],
    serviceLinks: { photo: serviceContent.photo.linkLabel[lang], video: serviceContent.video.linkLabel[lang] },
    common: cleanCommonContent(site.common), socials: getParallaxSocialProfiles(site.home.contact), siteUrl: ENV.PUBLIC_SITE_URL };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Parallax" }];
  const { lang, page, common, siteUrl } = loaderData;
  const baseUrl = siteUrl.replace(/\/$/, "");
  const canonical = baseUrl + monthlyPaths[lang];
  const title = `${page.seoTitle[lang]} | ${common.brandName}`;
  const description = page.seoDescription[lang];
  return [
    { title }, { name: "description", content: description },
    { tagName: "link", rel: "canonical", href: canonical },
    { tagName: "link", rel: "alternate", hrefLang: "fr", href: baseUrl + monthlyPaths.fr },
    { tagName: "link", rel: "alternate", hrefLang: "en", href: baseUrl + monthlyPaths.en },
    { tagName: "link", rel: "alternate", hrefLang: "x-default", href: baseUrl + monthlyPaths.fr },
    { property: "og:type", content: "website" }, { property: "og:site_name", content: common.brandName },
    { property: "og:title", content: title }, { property: "og:description", content: description },
    { property: "og:url", content: canonical }, { property: "og:image", content: `${baseUrl}/img/index-0ff090a6e4.jpg` },
  ];
}

function PlanCard<T extends MonthlyProduction | MonthlySocial>({ plan, labels, lang }: {
  plan: T; labels: Partial<Record<keyof T, LocalizedString>>; lang: "fr" | "en";
}) {
  const price = (plan.priceCents / 100).toLocaleString(lang === "fr" ? "fr-BE" : "en-BE", {
    style: "currency", currency: "EUR", minimumFractionDigits: plan.priceCents % 100 ? 2 : 0,
  });
  return <article className={styles.card}>
    <h3>{plan.title[lang]}</h3>
    <p className={styles.price}><strong>{price}</strong><span> / {lang === "fr" ? "mois" : "month"}</span></p>
    <p className={styles.tax}>{lang === "fr" ? "Tarif indicatif HTVA" : "Indicative price excl. VAT"}</p>
    <dl className={styles.features}>
      {(Object.keys(labels) as (keyof T)[]).map(key => {
        const label = labels[key];
        const value = plan[key] as LocalizedString;
        return <div key={String(key)}><dt>{label?.[lang]}</dt><dd>{value[lang]}</dd></div>;
      })}
    </dl>
    {"scope" in plan && <p className={styles.scope}>{plan.scope[lang]}</p>}
  </article>;
}

export default function MonthlyContentPage() {
  const { lang, page, area, common, socials, serviceLinks, specialties } = useLoaderData<typeof loader>();
  const contactUrl = `/${lang}/contact`;
  return <div className={base.page}>
    <Header common={common} lang={lang} currentRoute="service" alternateUrls={monthlyPaths} />
    <main className={base.main}>
      <section className={`${base.hero} ${styles.hero}`}>
        <p className={styles.subtitle}>{page.subtitle[lang]}</p>
        <h1>{page.title[lang]}</h1>
        <p>{page.intro[lang]}</p>
        <p>{area}</p>
        <Link to={contactUrl} className={base.quote}>{page.quoteLabel[lang]}</Link>
      </section>
      <section className={base.section} aria-labelledby="production-title">
        <h2 id="production-title">{page.productionTitle[lang]}</h2>
        <div className={styles.cards}>{page.production.map((plan, index) => <PlanCard key={index} plan={plan} labels={productionLabels} lang={lang} />)}</div>
        <div className={styles.notes}>
          <div><h3>{lang === "fr" ? "Inclus dans chaque formule" : "Included in every package"}</h3><p>{page.included[lang]}</p></div>
          <div><h3>{lang === "fr" ? "Modalités" : "Terms"}</h3><p>{page.terms[lang]}</p></div>
        </div>
      </section>
      <section className={base.section} aria-labelledby="social-title">
        <h2 id="social-title">{page.socialTitle[lang]}</h2>
        <p className={styles.sectionIntro}>{page.socialIntro[lang]}</p>
        <div className={styles.cards}>{page.social.map((plan, index) => <PlanCard key={index} plan={plan} labels={socialLabels} lang={lang} />)}</div>
        <div className={styles.notes}><div><h3>{lang === "fr" ? "Modalités de publication" : "Publishing terms"}</h3><p>{page.socialTerms[lang]}</p></div></div>
      </section>
      <section className={`${base.section} ${styles.contact}`}>
        <h2>{lang === "fr" ? "Une formule adaptée à votre entreprise" : "A package tailored to your business"}</h2>
        <Link className={base.quote} to={contactUrl}>{page.quoteLabel[lang]}</Link>
        <div className={base.links}>
          <Link to={services.photo.paths[lang]}>{serviceLinks.photo}</Link>
          <Link to={services.video.paths[lang]}>{serviceLinks.video}</Link>
          {specialties.filter(link => link.id === "businesses" || link.id === "digital").map(link => <Link key={link.href} to={link.href}>{link.label}</Link>)}
        </div>
      </section>
    </main>
    <Footer serviceLinks={specialties} common={common} lang={lang} theme="dark" socials={socials} />
    <ScrollToTop lang={lang} />
  </div>;
}
