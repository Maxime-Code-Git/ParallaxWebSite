import { Link } from "react-router";
import type { CommonContent } from "../../lib/site-content.shared";
import type { SocialProfileUrls } from "../../lib/social-profiles";
import { SocialLinks } from "./SocialLinks";
import styles from "./footer.module.css";

interface FooterProps {
  common: CommonContent;
  lang: "fr" | "en";
  socials?: SocialProfileUrls;
  theme?: "dark" | "sempra";
  serviceLinks?: { href: string; label: string }[];
}

export function Footer({ common, lang, socials, theme = "dark", serviceLinks }: FooterProps) {
  const isSempra = theme === "sempra";
  const containerClass = isSempra ? styles.footerSempra : styles.footerDark;
  const linkClass = isSempra ? styles.linkSempra : styles.linkDark;

  const legalNoticeHref = lang === "fr" ? "/fr/mentions-legales" : "/en/legal-notice";
  const privacyHref = lang === "fr" ? "/fr/confidentialite" : "/en/privacy-policy";
  const termsHref = lang === "fr" ? "/fr/cgv" : "/en/terms";
  const cookiesHref = `/${lang}/cookies`;
  const prefsHref = `/${lang}/cookies#preferences`;
  const prefsLabel = lang === "fr" ? "Gérer mes préférences" : "Manage preferences";

  return (
    <footer className={containerClass}>
      {serviceLinks && <nav aria-label={lang === "fr" ? "Prestations" : "Services"} className={styles.services}>
        <h2>{lang === "fr" ? "Prestations" : "Services"}</h2>
        <div>{serviceLinks.map(link => <Link key={link.href} to={link.href} className={linkClass}>{link.label}</Link>)}</div>
      </nav>}
      <span className={styles.copyright}>{common.footer.copyright[lang]}</span>
      {socials && (
        <SocialLinks
          profiles={socials}
          label={lang === "fr" ? "Réseaux sociaux de Parallax" : "Parallax social media"}
          theme={theme}
        />
      )}
      <nav className={styles.nav}>
        <Link to={legalNoticeHref} className={linkClass}>
          {common.footer.legalNotice[lang]}
        </Link>
        <Link to={privacyHref} className={linkClass}>
          {common.footer.privacy[lang]}
        </Link>
        <Link to={termsHref} className={linkClass}>
          {common.footer.terms[lang]}
        </Link>
        <Link to={cookiesHref} className={linkClass}>
          {common.footer.cookies[lang]}
        </Link>
        <Link to={prefsHref} className={linkClass}>
          {prefsLabel}
        </Link>
      </nav>
    </footer>
  );
}
