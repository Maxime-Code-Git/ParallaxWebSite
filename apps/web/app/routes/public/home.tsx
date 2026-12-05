import { specialtyLinks } from "../../lib/specialty-content";
import { useState } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import type { Route } from "./+types/home";
import { getSiteContent } from "../../lib/site-content.server";
import { Header } from "../../components/public/Header";
import { SocialLinks } from "../../components/public/SocialLinks";
import { Footer } from "../../components/public/Footer";
import { ScrollToTop } from "../../components/public/ScrollToTop";
import { VideoModal } from "../../components/public/VideoModal";
import { ResponsiveSiteImage } from "../../components/public/ResponsiveSiteImage";
import { getHomeActivityLinks, getHomePortfolioDestinations } from "../../lib/home-activity-links.server";
import { getParallaxSocialProfiles } from "../../lib/social-profiles";
import { getMonthlyContent, monthlyPaths } from "../../lib/monthly-content";
import { getServicesContent, services } from "../../lib/service-content";
import { ENV } from "../../lib/env.server";
import {
  resolveSempraButtonUrl,
  cleanCommonContent,
  cleanHomeContent,
  cleanTypography,
} from "../../lib/site-content.shared";
import styles from "./home.module.css";

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const isEn = url.pathname.startsWith("/en");
  const lang: "fr" | "en" = isEn ? "en" : "fr";

  const siteContent = getSiteContent();
  const serviceContent = getServicesContent(siteContent);
  const monthlyContent = getMonthlyContent(siteContent);
  const home = cleanHomeContent(siteContent.home);
  const { photoItems, videoItems, ...savoirFaire } = home.savoirFaire;
  const portfolio = photoItems.some((item) => item.destination) || videoItems.some((item) => item.destination)
    ? getHomePortfolioDestinations()
    : undefined;

  return {
    lang,
    specialties: specialtyLinks(siteContent, lang),
    serviceArea: serviceContent.area[lang],
    monthly: { title: monthlyContent.title[lang], intro: monthlyContent.intro[lang], link: monthlyContent.linkLabel[lang] },
    serviceLabels: { photo: serviceContent.photo.linkLabel[lang], video: serviceContent.video.linkLabel[lang] },
    common: cleanCommonContent(siteContent.common),
    home: {
      ...home,
      savoirFaire: {
        ...savoirFaire,
        photoItems: getHomeActivityLinks(photoItems, lang, portfolio),
        videoItems: getHomeActivityLinks(videoItems, lang, portfolio),
      },
    },
    socials: getParallaxSocialProfiles(home.contact),
    media: siteContent.media || {},
    siteUrl: ENV.PUBLIC_SITE_URL,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) {
    return [{ title: "Parallax" }];
  }
  const { home, common, lang, siteUrl, socials } = loaderData;
  const base = (siteUrl || "").replace(/\/$/, "");
  const configuredTitle = cleanTypography(home.seo.title[lang]);
  const pageTitle = configuredTitle.includes("Photo, Film & Content") ? configuredTitle : `${configuredTitle} | Photo, Film & Content`;
  const pageDesc = cleanTypography(home.seo.description[lang]);

  const canonicalUrl = `${base}/${lang}`;
  const frUrl = `${base}/fr`;
  const enUrl = `${base}/en`;
  const ogImageUrl = `${base}/img/index-0ff090a6e4.jpg`;
  const brand = cleanTypography(common?.brandName) || "Parallax";

  const profiles = [socials?.instagramUrl, socials?.youtubeUrl].filter((url): url is string => Boolean(url));

  return [
    { title: pageTitle },
    ...(lang === "fr" ? [{
      "script:ld+json": {
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": `${frUrl}#organization`,
        name: "Parallax Creative Studio",
        alternateName: brand,
        url: frUrl,
        logo: `${base}/img/logo-parallax.png`,
        ...(profiles.length > 0 && { sameAs: profiles }),
      },
    }] : []),
    { name: "description", content: pageDesc },
    { name: "robots", content: "index, follow" },
    { tagName: "link", rel: "canonical", href: canonicalUrl },
    { tagName: "link", rel: "alternate", hrefLang: "fr", href: frUrl },
    { tagName: "link", rel: "alternate", hrefLang: "en", href: enUrl },
    { tagName: "link", rel: "alternate", hrefLang: "x-default", href: frUrl },
    // Open Graph
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: brand },
    { property: "og:title", content: pageTitle },
    { property: "og:description", content: pageDesc },
    { property: "og:url", content: canonicalUrl },
    { property: "og:image", content: ogImageUrl },
    { property: "og:locale", content: lang === "fr" ? "fr_FR" : "en_US" },
    { property: "og:locale:alternate", content: lang === "fr" ? "en_US" : "fr_FR" },
    // Twitter Card
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: pageTitle },
    { name: "twitter:description", content: pageDesc },
    { name: "twitter:image", content: ogImageUrl },
  ];
}

export default function HomePage() {
  const { lang, common, home, media, socials, serviceArea, serviceLabels, monthly, specialties } = useLoaderData<typeof loader>();
  const [showreelOpen, setShowreelOpen] = useState(false);
  const brandSignature = "Photo, Film & Content";
  const configuredBadge = home.hero.badge[lang].trim();
  const badge = configuredBadge.includes(brandSignature)
    ? configuredBadge
    : [configuredBadge, brandSignature].filter(Boolean).join(" · ");

  return (
    <div className={styles.container}>
      <Header common={common} lang={lang} currentRoute="home" />

      {/* Hero Section */}
      <section className={styles.heroSection}>
        <div className={styles.heroBadge}>
          {badge === brandSignature ? badge : (
            <>
              <span className={styles.desktopBadge}>{badge}</span>
              <span className={styles.mobileCopy}>{brandSignature}</span>
            </>
          )}
        </div>
        <h1 className={styles.heroTitle}>{home.hero.title[lang]}</h1>
        <p className={styles.heroSubtitle}>{home.hero.subtitle[lang]}</p>
        {(socials.instagramUrl || socials.youtubeUrl) && (
          <div className={styles.heroSocials}>
            <SocialLinks profiles={socials} label={home.contact.socialLabel[lang]} />
          </div>
        )}
      </section>

      {/* Showreel Section */}
      <section className={styles.showreelSection}>
        <div
          className={styles.showreelCard}
          role="region"
          aria-label={home.showreel.coverImageAlt[lang]}
        >
          <ResponsiveSiteImage
            imageId={home.showreel.coverImageId}
            location="showreel_cover"
            mediaMetadata={media[home.showreel.coverImageId]}
            fallbackSrc="/img/index-36b7cd6c87.jpg"
            alt={home.showreel.coverImageAlt[lang]}
            className={styles.showreelCoverImg}
            sizes="(max-width: 768px) 100vw, 1440px"
            loading="lazy"
          />
          <div className={styles.showreelOverlay} />
          <button
            type="button"
            className={styles.playButton}
            onClick={() => setShowreelOpen(true)}
            aria-label="Lire le showreel"
          >
            <svg
              className={styles.playIcon}
              viewBox="0 0 26 28"
              fill="none"
              aria-hidden="true"
            >
              <path d="M4 3 L23 14 L4 25 Z" fill="#F5F6F7" />
            </svg>
          </button>
          <div className={styles.showreelLabel}>{home.showreel.title[lang]}</div>
        </div>
      </section>

      {/* Duo Maxime & Ludovic */}
      <section className={styles.duoSection}>
        <div className={styles.duoGrid}>
          <div className={styles.duoImageWrapper}>
            <ResponsiveSiteImage
              imageId={home.duo.imageId}
              location="duo"
              mediaMetadata={media[home.duo.imageId]}
              fallbackSrc="/img/index-0ff090a6e4.jpg"
              alt={home.duo.imageAlt[lang]}
              className={styles.duoImage}
              sizes="(max-width: 768px) 100vw, 800px"
              loading="lazy"
            />
          </div>
          <div className={styles.duoContent}>
            <h2 className={styles.duoTitle}>{home.duo.title[lang]}</h2>
            <p className={styles.duoText}>{home.duo.text[lang]}</p>
          </div>
        </div>
      </section>

      {/* Savoir-faire Section */}
      <section className={styles.savoirFaireSection}>
        <h2 className={styles.sectionHeader}>{home.savoirFaire.title[lang]}</h2>
        <div className={styles.audiences}><p><span className={styles.mobileCopy}>{lang === "fr" ? "Studio photo et vidéo à Bruxelles. " : "Photo and video studio in Brussels. "}</span>{lang === "fr" ? "Parallax Creative Studio réalise des photos, films et contenus pour les entreprises, les événements et les particuliers." : "Parallax Creative Studio creates photography, film and content for businesses, events and individuals."}</p><div>{specialties?.slice(0,3).map(link => <Link key={link.href} to={link.href} className={styles.serviceLink}>{link.label}</Link>)}</div></div>
        <div className={styles.savoirFaireGrid}>
          {[
            { key: "photo" as const, title: home.savoirFaire.photoTitle[lang], items: home.savoirFaire.photoItems },
            { key: "video" as const, title: home.savoirFaire.videoTitle[lang], items: home.savoirFaire.videoItems },
          ].map(({ key, title, items }) => (
            <div key={key}>
              <h3 className={styles.categoryTitle}>{title}</h3>
              {items.length > 0 && (
                <ul className={styles.categoryList}>
                  {items.map(({ label, href }, index) => (
                    <li key={index}>
                      <Link to={href} className={styles.activityLink}>
                        <span>{label}</span>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 12h14m-6-6 6 6-6 6" />
                        </svg>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link className={styles.serviceLink} to={services[key].paths[lang]}>
                {serviceLabels[key]}
              </Link>
            </div>
          ))}
        </div>
        <div className={styles.monthlyOffer}>
          <div><h3 className={styles.categoryTitle}>{monthly.title}</h3><p>{monthly.intro}</p></div>
          <Link to={monthlyPaths[lang]} className={styles.serviceLink}>{monthly.link}</Link>
        </div>
      </section>

      {/* Contact Section */}
      <section id="contact" className={styles.contactSection}>
        <h2 className={styles.contactTitle}>{home.contact.title[lang]}</h2>
        <p className={styles.contactArea}>{serviceArea}</p>
        <div className={styles.contactItems}>
          <div>
            <div className={styles.contactBlockLabel}>{home.contact.emailLabel[lang]}</div>
            {home.contact.email ? (
              <a href={`mailto:${home.contact.email}`} className={styles.contactEmailLink}>
                {home.contact.email}
              </a>
            ) : (
              <span className={styles.contactDivider}>
                {lang === "fr" ? "À renseigner dans l'administration" : "To be configured in admin"}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Transition gradient to SEMPRA */}
      <div className={styles.transitionGradient} />

      {/* SEMPRA Section */}
      <section id="sempra" className={styles.sempraSection}>
        <div className={styles.sempraBadge}>{home.sempra.badge[lang]}</div>
        <img
          src="/img/img-73c121e112.png"
          alt="SEMPRA - studio photo & vidéo de mariage"
          className={styles.sempraLogo}
        />
        <p className={styles.sempraTitle}>{home.sempra.title[lang]}</p>
        <a href={resolveSempraButtonUrl(home.sempra.buttonUrl)} rel="noopener noreferrer" className={styles.sempraButton}>
          <span>{home.sempra.buttonText[lang]}</span>
          <span className={styles.sempraButtonIcon}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#FBF6F0"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12 H19" />
              <path d="M13 6 L19 12 L13 18" />
            </svg>
          </span>
        </a>
      </section>

      {/* Footer matching SEMPRA styling */}
      <Footer serviceLinks={specialties} common={common} lang={lang} theme="sempra" socials={socials} />

      {/* Floating scroll to top button */}
      <ScrollToTop checkSempra={true} lang={lang} hidden={showreelOpen} />

      {/* Showreel video modal with explicit consent */}
      <VideoModal
        isOpen={showreelOpen}
        onClose={() => setShowreelOpen(false)}
        videoUrl={home.showreel.videoUrl}
        lang={lang}
      />
    </div>
  );
}
