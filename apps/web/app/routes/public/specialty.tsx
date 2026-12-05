import { Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import type { Route } from "./+types/specialty";
import { SPECIALTY_IDS } from "@parallax/shared";
import { Header } from "../../components/public/Header";
import { Footer } from "../../components/public/Footer";
import { ScrollToTop } from "../../components/public/ScrollToTop";
import { ResponsivePortfolioImage } from "../../components/public/ResponsivePortfolioImage";
import { ENV } from "../../lib/env.server";
import { getHomePortfolioDestinations } from "../../lib/home-activity-links.server";
import { getPortfolioOverviewUrl, getPortfolioProjectUrl, getPortfolioSectionUrl } from "../../lib/localized-urls";
import { getProjectVideos } from "../../lib/portfolio-content.shared";
import { getSpecialty, specialtyLinks, specialtyPaths, specialtyRelations, relatedProjectSpecialties, categorySpecialties } from "../../lib/specialty-content";
import { getSiteContent } from "../../lib/site-content.server";
import { getServicesContent, services } from "../../lib/service-content";
import { getMonthlyContent, monthlyPaths } from "../../lib/monthly-content";
import { cleanCommonContent, resolveSempraButtonUrl } from "../../lib/site-content.shared";
import { getParallaxSocialProfiles } from "../../lib/social-profiles";
import styles from "./service.module.css";

export function loader({ url }: LoaderFunctionArgs) {
  const path = url.pathname.replace(/\/$/, "").toLowerCase();
  const lang = path.startsWith("/en/") ? "en" as const : "fr" as const;
  const id = SPECIALTY_IDS.find(key => specialtyPaths[key][lang] === path);
  if (!id) throw new Response("Not Found", { status: 404 });
  const site = getSiteContent();
  const page = getSpecialty(site, id);
  const { categories, projects, media } = getHomePortfolioDestinations();
  const chosen = page.projectIds === undefined ? projects.filter(project => relatedProjectSpecialties(project, categories.find(cat => cat.id === project.category)).includes(id)) : page.projectIds.map(key => projects.find(project => project.id === key)).filter(project => project !== undefined);
  const selected = chosen.flatMap(project => {
    const video = getProjectVideos(project).find(item => item.coverImageId);
    const imageId = project.coverImageId ?? video?.coverImageId;
    if (!imageId || !media[imageId]) return [];
    return [{ id: project.id, title: project.title[lang], href: getPortfolioProjectUrl(project, lang, categories), imageId,
      slot: project.coverImageId ? "cover" as const : "video_cover" as const, image: media[imageId], alt: project.coverImageId ? project.coverAlt[lang] : project.title[lang] }];
  }).slice(0, 4);
  const serviceContent = getServicesContent(site);
  const links = [...specialtyLinks(site, lang, specialtyRelations[id]), ...(["photo", "video"] as const).map(key => ({ href: services[key].paths[lang], label: serviceContent[key].linkLabel[lang] }))];
  if (["businesses", "food", "digital"].includes(id)) links.push({ href: monthlyPaths[lang], label: getMonthlyContent(site).linkLabel[lang] });
  const category = categories.find(c => categorySpecialties(c)[0] === id);
  if (category) links.push({ href: getPortfolioSectionUrl(category, lang), label: category.title[lang] });
  return { id, lang, page, selected, links, footerLinks: specialtyLinks(site, lang), area: serviceContent.area[lang], siteUrl: ENV.PUBLIC_SITE_URL,
    common: cleanCommonContent(site.common), socials: getParallaxSocialProfiles(site.home.contact), sempra: resolveSempraButtonUrl(site.home.sempra.buttonUrl) };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: "Parallax" }];
  const { id, lang, page, siteUrl, common } = loaderData;
  const base = siteUrl.replace(/\/$/, "");
  const paths = specialtyPaths[id];
  const canonical = base + paths[lang];
  const title = `${page.seoTitle[lang]} | ${common.brandName}`;
  const description = page.description[lang];
  const image = `${base}/img/index-0ff090a6e4.jpg`;
  return [{ title }, { name: "description", content: description }, { name: "robots", content: "index, follow" },
    { tagName: "link", rel: "canonical", href: canonical }, ...(["fr", "en", "x-default"] as const).map(key => ({ tagName: "link", rel: "alternate", hrefLang: key, href: base + paths[key === "x-default" ? "fr" : key] })),
    { property: "og:type", content: "website" }, { property: "og:site_name", content: common.brandName }, { property: "og:title", content: title }, { property: "og:description", content: description }, { property: "og:url", content: canonical }, { property: "og:image", content: image }, { property: "og:locale", content: lang === "fr" ? "fr_BE" : "en_GB" },
    { name: "twitter:card", content: "summary_large_image" }, { name: "twitter:title", content: title }, { name: "twitter:description", content: description }, { name: "twitter:image", content: image },
    { "script:ld+json": { "@context": "https://schema.org", "@type": "Service", name: page.title[lang], description, url: canonical, provider: { "@type": "Organization", "@id": `${base}/fr#organization`, name: "Parallax Creative Studio" } } }];
}

export default function SpecialtyPage() {
  const { id, lang, page, common, socials, selected, links, footerLinks, area, sempra } = useLoaderData<typeof loader>();
  const fr = lang === "fr";
  const contact = `/${lang}/contact`;
  return <div className={styles.page}>
    <Header common={common} lang={lang} currentRoute="service" alternateUrls={specialtyPaths[id]} />
    <main className={styles.main}>
      <section className={styles.hero}><h1>{page.title[lang]}</h1><p>{page.intro[lang]}</p><p>{area}</p><Link className={styles.quote} to={contact}>{page.quoteLabel[lang]}</Link></section>
      <section className={styles.section}><h2>{fr ? "Prestations" : "Services"}</h2><ul className={`${styles.grid} ${styles.offers}`}>{page.offerings.map((offer, index) => <li key={index}><h3>{offer.title[lang]}</h3><p>{offer.text[lang]}</p></li>)}</ul></section>
      <section className={styles.section}><h2>{fr ? "Nos réalisations" : "Selected work"}</h2>
        {selected.length > 0 && <ul className={styles.grid}>{selected.map(project => <li key={project.id}><Link to={project.href} className={styles.project}><ResponsivePortfolioImage imageId={project.imageId} ownerType="project" ownerId={project.id} mediaSlot={project.slot} mediaMetadata={project.image} alt={project.alt} sizes="(max-width: 640px) 100vw, (max-width: 920px) 50vw, 400px" /><span>{project.title}</span></Link></li>)}</ul>}
        <div className={styles.links}><Link to={getPortfolioOverviewUrl(lang)}>{fr ? "Découvrir le portfolio" : "Explore the portfolio"}</Link></div>
      </section>
      <section className={styles.section}><h2>{fr ? "Déroulement" : "How we work"}</h2><p>{page.process[lang]}</p></section>
      <section className={styles.section}><h2>{fr ? "Questions fréquentes" : "Frequently asked questions"}</h2><div className={styles.faq}>{page.faq.map((item, index) => <details key={index}><summary>{item.question[lang]}</summary><p>{item.answer[lang]}</p></details>)}</div></section>
      <section className={styles.section}><h2>{fr ? "Prestations complémentaires" : "Related services"}</h2><div className={styles.links}>{links.map(link => <Link key={link.href} to={link.href}>{link.label}</Link>)}{id === "individuals" && <a href={sempra}>{fr ? "Sempra · Photo et film de mariage" : "Sempra · Wedding photography and film"}</a>}</div><Link className={styles.quote} to={contact}>{page.quoteLabel[lang]}</Link></section>
    </main>
    <Footer common={common} lang={lang} socials={socials} serviceLinks={footerLinks} /><ScrollToTop lang={lang} />
  </div>;
}
