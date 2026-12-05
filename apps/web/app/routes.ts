import { specialtyPaths } from "./lib/specialty-content";
import { monthlyPaths } from "./lib/monthly-content";
import { services } from "./lib/service-content";
import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  // Root redirects to /fr
  index("routes/root-redirect.tsx"),

  // Public vitrine FR/EN
  route("fr", "routes/public/home.tsx", { id: "fr-home" }),
  route("en", "routes/public/home.tsx", { id: "en-home" }),
  route("fr/studio", "routes/public/studio.tsx", { id: "fr-studio" }),
  route("en/studio", "routes/public/studio.tsx", { id: "en-studio" }),
  route("fr/contact", "routes/public/contact.tsx", { id: "fr-contact" }),
  route("en/contact", "routes/public/contact.tsx", { id: "en-contact" }),

  route(monthlyPaths.fr.slice(1), "routes/public/monthly-content.tsx", { id: "fr-monthly-content" }),
  route(monthlyPaths.en.slice(1), "routes/public/monthly-content.tsx", { id: "en-monthly-content" }),

  ...Object.entries(specialtyPaths).flatMap(([id, paths]) => [
    route(paths.fr.slice(1), "routes/public/specialty.tsx", { id: `fr-specialty-${id}` }),
    route(paths.en.slice(1), "routes/public/specialty.tsx", { id: `en-specialty-${id}` }),
  ]),
  // Public service landing pages
  ...Object.entries(services).flatMap(([service, { paths }]) => [
    route(paths.fr.slice(1), "routes/public/service.tsx", { id: `fr-service-${service}` }),
    route(paths.en.slice(1), "routes/public/service.tsx", { id: `en-service-${service}` }),
  ]),

  // Public portfolio FR (Persistent single route container)
  route("fr/projets/:rubrique?/:slugFr?", "routes/public/portfolio.tsx", { id: "fr-portfolio" }),

  // Public portfolio EN (Persistent single route container)
  route("en/projects/:category?/:slugEn?", "routes/public/portfolio.tsx", { id: "en-portfolio" }),

  // Public Legal Pages FR/EN
  route("fr/mentions-legales", "routes/public/legal-page.tsx", { id: "fr-mentions" }),
  route("en/legal-notice", "routes/public/legal-page.tsx", { id: "en-mentions" }),
  route("fr/confidentialite", "routes/public/legal-page.tsx", { id: "fr-privacy" }),
  route("en/privacy-policy", "routes/public/legal-page.tsx", { id: "en-privacy" }),
  route("fr/cgv", "routes/public/legal-page.tsx", { id: "fr-terms" }),
  route("en/terms", "routes/public/legal-page.tsx", { id: "en-terms" }),
  route("fr/cookies", "routes/public/legal-page.tsx", { id: "fr-cookies" }),
  route("en/cookies", "routes/public/legal-page.tsx", { id: "en-cookies" }),

  // Legacy Legal Redirects (301)
  route("en/mentions-legales", "routes/public/legal-redirect.tsx", { id: "redirect-en-mentions" }),
  route("en/confidentialite", "routes/public/legal-redirect.tsx", { id: "redirect-en-privacy" }),
  route("en/cgv", "routes/public/legal-redirect.tsx", { id: "redirect-en-terms" }),
  route("fr/politique-de-confidentialite", "routes/public/legal-redirect.tsx", { id: "redirect-fr-privacy-alias" }),

  // Administration
  route("admin", "routes/admin/login.tsx"),
  route("admin/dashboard", "routes/admin/dashboard.tsx"),
  route("admin/notifications", "routes/admin/notifications.tsx"),
  route("admin/statistics", "routes/admin/statistics.tsx"),
  route("admin/home", "routes/admin/home.tsx"),
  route("admin/services", "routes/admin/services.tsx"),
  route("admin/services/:specialty", "routes/admin/specialty.tsx"),
  route("admin/monthly-content", "routes/admin/monthly-content.tsx"),
  route("admin/studio", "routes/admin/studio.tsx"),
  route("admin/studios", "routes/admin/studios.tsx"),
  route("admin/contact", "routes/admin/contact.tsx"),
  route("admin/company", "routes/admin/company.tsx"),
  route("admin/legal", "routes/admin/legal-list.tsx"),
  route("admin/legal/:pageKey", "routes/admin/legal-edit.tsx"),
  route("admin/legal/:pageKey/preview", "routes/admin/legal-preview.tsx"),
  route("admin/portfolio", "routes/admin/portfolio.tsx"),
  route("admin/portfolio/:id", "routes/admin/portfolio-edit.tsx"),
  route("admin/portfolio/section/:category", "routes/admin/portfolio-section.tsx"),
  route("admin/galleries", "routes/admin/galleries-list.tsx"),
  route("admin/gallery-groups", "routes/admin/gallery-groups.tsx"),
  route("admin/galleries/:id/review", "routes/admin/galleries-review.tsx"),
  route("admin/galleries/new", "routes/admin/galleries-new.tsx"),
  route("admin/galleries/:id", "routes/admin/galleries-edit.tsx"),
  route("admin/galleries/:id/social", "routes/admin/galleries-social.tsx"),
  route("admin/galleries/:id/statistics", "routes/admin/galleries-statistics.tsx"),
  route("admin/galleries/:id/preview", "routes/admin/galleries-preview.tsx"),
  route("admin/data-retention", "routes/admin/data-retention.tsx"),
  route("admin/data-retention/settings", "routes/admin/data-retention-settings.tsx"),
  route("admin/logout", "routes/admin/logout.tsx"),

  // Privacy Preferences API
  route("api/privacy/preferences", "routes/api/privacy-preferences.ts"),
  route("api/statistics/view", "routes/api/public-page-view.ts"),

  // Client Area Login FR/EN
  route("fr/espace-client", "routes/public/client-login.tsx", { id: "fr-client-login" }),
  route("en/client-area", "routes/public/client-login.tsx", { id: "en-client-login" }),

  // Client Gallery FR/EN
  route("fr/groupe/:groupId", "routes/public/gallery-group.tsx", { id: "fr-gallery-group" }),
  route("en/group/:groupId", "routes/public/gallery-group.tsx", { id: "en-gallery-group" }),
  route("fr/galerie/:publicId", "routes/public/gallery.tsx", { id: "fr-gallery" }),
  route("en/gallery/:publicId", "routes/public/gallery.tsx", { id: "en-gallery" }),

  // Client Gallery APIs
  route("api/gallery/logout", "routes/api/gallery-logout.ts"),
  route("api/gallery/:publicId/review", "routes/api/gallery-review.ts"),
  route("api/gallery/:publicId/photos", "routes/api/gallery-photos.ts"),
  route("api/gallery/:publicId/media/:mediaId", "routes/api/gallery-media.ts"),
  route("api/gallery/:publicId/media/:mediaId/poster", "routes/api/gallery-media-poster.ts"),
  route("api/gallery/:publicId/download/original/:mediaId", "routes/api/gallery-download-original.ts"),
  route("api/gallery/:publicId/download", "routes/api/gallery-download.ts"),

  route("api/gallery/:publicId/social/:postId/:assetId?", "routes/api/gallery-social.ts", { id: "client-gallery-social" }),

  // Admin Gallery APIs
  route("api/admin/galleries/:id/social/:postId/upload", "routes/api/admin-gallery-upload.ts", { id: "admin-social-upload" }),
  route("api/admin/galleries/:id/social/:postId/:assetId/cover", "routes/api/admin-social-cover.ts"),
  route("api/admin/galleries/:id/social/:postId/:assetId?", "routes/api/gallery-social.ts", { id: "admin-gallery-social" }),
  route("api/admin/gallery-upload/:id", "routes/api/admin-gallery-upload.ts", { id: "api-gallery-upload" }),
  route("api/admin/galleries/:id/upload", "routes/api/admin-gallery-upload.ts", { id: "api-galleries-id-upload" }),
  route("api/admin/galleries/:id/import", "routes/api/admin-gallery-import.ts"),
  route("api/admin/galleries/:id/imports/:importId", "routes/api/admin-gallery-import-status.ts"),
  route("api/admin/galleries/:id/media/:mediaId/poster", "routes/api/admin-gallery-media-poster.ts"),
  route("api/admin/galleries/:id/media/:mediaId", "routes/api/admin-gallery-media.ts"),
  route("api/admin/data-retention/gallery-export", "routes/api/admin-gallery-export.ts"),

  // Media API & Public variants serving
  route("api/admin/media-upload", "routes/api/admin-media-upload.ts"),
  route("api/admin/portfolio-upload", "routes/api/admin-portfolio-upload.ts"),
  route("api/admin/portfolio/:id/images", "routes/api/admin-project-images.ts"),
  route("media/site/:location/:imageId/:variant/:ext", "routes/media/site-variant.ts"),
  route("media/portfolio/:ownerType/:ownerId/:slot/:imageId/:variant/:ext", "routes/media/portfolio-variant.ts"),
  route("admin/media/portfolio/:ownerType/:ownerId/:slot/:imageId/:variant/:ext", "routes/admin/portfolio-media.ts"),

  // Autonomous Studios Gateway (QR Code)
  route("studios", "routes/public/studios.tsx", { id: "studios-gateway" }),

  // Technical SEO & Discovery
  route("robots.txt", "routes/public/robots.ts", { id: "robots-txt" }),
  route("sitemap.xml", "routes/public/sitemap.ts", { id: "sitemap-xml" }),
  route("api/health", "routes/api/health.ts", { id: "health-check" }),
] satisfies RouteConfig;
