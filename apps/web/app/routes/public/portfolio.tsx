import { specialtyLinks, categorySpecialties, relatedProjectSpecialties } from "../../lib/specialty-content";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  type LoaderFunctionArgs,
  type MetaArgs,
  Link,
  useLoaderData,
  useLocation,
  useNavigate,
} from "react-router";
import { Header } from "../../components/public/Header";
import { Footer } from "../../components/public/Footer";
import { ScrollToTop } from "../../components/public/ScrollToTop";
import { usePhotoSwipe } from "../../components/public/usePhotoSwipe";
import { getVideoOrientation, type VideoOrientation } from "../../lib/video";
import { VideoModal } from "../../components/public/VideoModal";
import { ResponsivePortfolioImage } from "../../components/public/ResponsivePortfolioImage";
import {
  type PortfolioContent,
  type PortfolioProject,
  type PortfolioCategory,
  resolveProjectPresentationMode,
  getProjectVideos,
  type PortfolioVideo,
  comparePortfolioProjects,
} from "../../lib/portfolio-content.shared";
import { getPublicPortfolioContent } from "../../lib/portfolio-content.server";
import { getSiteContent, type CommonContent } from "../../lib/site-content.server";
import { cleanTypography, cleanCommonContent } from "../../lib/site-content.shared";
import { getParallaxSocialProfiles, type SocialProfileUrls } from "../../lib/social-profiles";
import { ENV } from "../../lib/env.server";
import {
  getPortfolioOverviewUrl,
  getPortfolioSectionUrl,
  getPortfolioProjectUrl,
  getPortfolioAlternateUrls,
} from "../../lib/localized-urls";
import styles from "./portfolio.module.css";

export interface LoaderData {
  lang: "fr" | "en";
  common: CommonContent;
  content: PortfolioContent;
  showcaseProjects: PortfolioProject[];
  socials?: SocialProfileUrls;
  panelState: {
    isOpen: boolean;
    activeCategory: PortfolioCategory | null;
    activeProject: PortfolioProject | null;
    direction: "left" | "right";
  };
  alternateUrls: {
    fr: string;
    en: string;
  };
  seoUrls?: {
    fr: string;
    en: string;
  };
  siteUrl: string;
  specialties?: ReturnType<typeof specialtyLinks>;
}

function videoPoster(project: PortfolioProject, video: PortfolioVideo) {
  return {
    imageId: video.coverImageId || project.video?.coverImageId || project.coverImageId,
    slot: video.coverImageId || project.video?.coverImageId ? "video_cover" as const : "cover" as const,
  };
}

function ProjectDetailVideo({
  project, video, index, lang, media, onPlay, featured = false,
}: {
  project: PortfolioProject;
  video: PortfolioVideo;
  index: number;
  lang: "fr" | "en";
  media: PortfolioContent["media"];
  onPlay: (video: PortfolioVideo) => void;
  featured?: boolean;
}) {
  const poster = videoPoster(project, video);
  const title = video.title?.[lang]?.trim();
  const playLabel = lang === "fr" ? "Lire la vidéo" : "Play video";

  const orientation = getVideoOrientation(video.url, video.orientation);
  const Heading = featured ? "h2" : "h3";

  return (
    <div className={featured ? undefined : styles.detailVideoSection}>
      {title && <Heading className={styles.detailVideoTitle}>{title}</Heading>}
      <div className={featured ? `${styles.detailCoverWrap} ${styles.detailVideoCover}` : undefined}>
        <div className={styles.showreelCard} data-video-orientation={orientation}>
          {poster.imageId && (
            <ResponsivePortfolioImage
              imageId={poster.imageId}
              ownerType="project"
              ownerId={project.id}
              mediaSlot={poster.slot}
              mediaMetadata={media[poster.imageId]}
              alt={title || project.title[lang]}
              className={styles.showreelImg}
              sizes={orientation === "portrait" ? "(max-width: 380px) 100vw, 340px" : undefined}
              loading={featured ? "eager" : "lazy"}
            />
          )}
          <div className={styles.showreelOverlay}>
            <button
              type="button"
              className={styles.playBtn}
              onClick={() => onPlay(video)}
              aria-label={title ? `${playLabel} : ${title}` : index === 0 ? playLabel : `${playLabel} ${index + 1}`}
            >
              <svg width="26" height="28" viewBox="0 0 26 28" fill="none" aria-hidden="true">
                <path d="M4 3 L23 14 L4 25 Z" fill="#F5F6F7" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function meta({ loaderData }: MetaArgs<() => LoaderData>) {
  if (!loaderData) return [{ title: "Portfolio | Parallax" }];
  const { lang, content, panelState, siteUrl, alternateUrls, seoUrls } = loaderData;

  let pageTitle = cleanTypography(
    content.overview.seo.title[lang] || `${content.overview.title[lang]} | Parallax`
  );
  let pageDesc = cleanTypography(
    content.overview.seo.description[lang] || content.overview.intro[lang]
  );

  if (panelState.activeProject) {
    pageTitle = cleanTypography(
      panelState.activeProject.seo.title[lang] ||
        `${panelState.activeProject.title[lang]} | Parallax`
    );
    pageDesc = cleanTypography(
      panelState.activeProject.seo.description[lang] ||
        panelState.activeProject.summary[lang]
    );
  } else if (panelState.activeCategory) {
    const sec =
      content.categories?.find((c) => c.id === panelState.activeCategory) ||
      content.sections?.[panelState.activeCategory];
    if (sec) {
      pageTitle = cleanTypography(
        sec.seo.title[lang] || `${sec.title[lang]} | Parallax`
      );
      pageDesc = cleanTypography(sec.seo.description[lang] || sec.intro[lang]);
    }
  }

  const base = (siteUrl || "").replace(/\/$/, "");
  const cleanPathFr = (seoUrls?.fr || alternateUrls?.fr || "/fr/projets").split("?")[0].replace(/\/+$/, "") || "/fr/projets";
  const cleanPathEn = (seoUrls?.en || alternateUrls?.en || "/en/projects").split("?")[0].replace(/\/+$/, "") || "/en/projects";

  const canonicalUrl = `${base}${lang === "fr" ? cleanPathFr : cleanPathEn}`;
  const frUrl = `${base}${cleanPathFr}`;
  const enUrl = `${base}${cleanPathEn}`;

  const ogImageUrl = `${base}/img/projets-141c16b0a2.jpg`;

  return [
    { title: pageTitle },
    { name: "description", content: pageDesc },
    { name: "robots", content: "index, follow" },
    { tagName: "link", rel: "canonical", href: canonicalUrl },
    { tagName: "link", rel: "alternate", hrefLang: "fr", href: frUrl },
    { tagName: "link", rel: "alternate", hrefLang: "en", href: enUrl },
    { tagName: "link", rel: "alternate", hrefLang: "x-default", href: frUrl },
    // Open Graph
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Parallax" },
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

export async function loader({ request, params }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const lang: "fr" | "en" = pathname.startsWith("/en") ? "en" : "fr";

  const { content, publicProjects, publicCategories } = getPublicPortfolioContent();
  const siteContent = getSiteContent();
  const common = cleanCommonContent(siteContent.common);

  // Use route params: client navigations keep the .data suffix in request.url.
  let activeCategory: PortfolioCategory | null = null;
  let activeCategoryItem: (typeof publicCategories)[number] | null = null;
  let activeProject: PortfolioProject | null = null;

  if (params.rubrique || params.category) {
    const raw = (params.rubrique || params.category || "").toLowerCase();

    // 1. Match active published category by slug
    const found = publicCategories.find((c) =>
      lang === "fr" ? c.slugFr.toLowerCase() === raw : c.slugEn.toLowerCase() === raw
    );

    // 2. If not found, check alias redirect
    if (!found) {
      const aliasMatch = publicCategories.find((c) => {
        const aliases = lang === "fr" ? c.slugAliases?.fr : c.slugAliases?.en;
        return Array.isArray(aliases) && aliases.some((a) => a.toLowerCase() === raw);
      });

      if (aliasMatch) {
        const canonicalSlug = lang === "fr" ? aliasMatch.slugFr : aliasMatch.slugEn;
        const projectSlug = lang === "fr" ? params.slugFr : params.slugEn;
        const dirQuery = url.searchParams.get("dir") ? `?dir=${url.searchParams.get("dir")}` : "";
        const targetUrl = projectSlug
          ? (lang === "fr"
              ? `/fr/projets/${canonicalSlug}/${projectSlug}${dirQuery}`
              : `/en/projects/${canonicalSlug}/${projectSlug}${dirQuery}`)
          : (lang === "fr"
              ? `/fr/projets/${canonicalSlug}${dirQuery}`
              : `/en/projects/${canonicalSlug}${dirQuery}`);
        return new Response(null, {
          status: 301,
          headers: { Location: targetUrl },
        });
      }

      throw new Response(lang === "fr" ? "Rubrique introuvable" : "Category not found", { status: 404 });
    }

    activeCategory = found.id;
    activeCategoryItem = found;

    const slug = lang === "fr" ? params.slugFr : params.slugEn;
    if (slug) {
      const foundProject = publicProjects.find(
        (p) => (lang === "fr" ? p.slugFr === slug : p.slugEn === slug) && p.category === found.id
      );
      if (!foundProject) {
        throw new Response(lang === "fr" ? "Projet introuvable" : "Project not found", { status: 404 });
      }
      activeProject = foundProject;
    }
  }

  // Direction: read query parameter 'dir' or infer from category default
  let direction: "left" | "right" = "right";
  const queryDir = url.searchParams.get("dir");
  if (queryDir === "left" || queryDir === "right") {
    direction = queryDir;
  } else if (activeCategoryItem) {
    const catIndex = publicCategories.findIndex((c) => c.id === activeCategoryItem.id);
    const effectiveSide =
      activeCategoryItem.entrySide === "left" || activeCategoryItem.entrySide === "right"
        ? activeCategoryItem.entrySide
        : catIndex % 2 === 0
        ? "left"
        : "right";
    direction = effectiveSide === "left" ? "right" : "left";
  }

  const isOpen = activeCategory !== null;

  // Build showcase projects (featured or top 3)
  const showcaseProjects = publicProjects.filter((p) => p.showcase);

  const alternateUrls = getPortfolioAlternateUrls(activeProject, activeCategoryItem || activeCategory, null, publicCategories);
  const seoUrls = getPortfolioAlternateUrls(activeProject, activeCategoryItem || activeCategory, null, publicCategories);

  return Response.json(
    {
      lang,
      common,
      specialties: specialtyLinks(siteContent, lang),
      socials: getParallaxSocialProfiles(siteContent.home.contact),
      content,
      showcaseProjects,
      panelState: {
        isOpen,
        activeCategory,
        activeProject,
        direction,
      },
      alternateUrls,
      seoUrls,
      siteUrl: ENV.PUBLIC_SITE_URL,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=60",
      },
    }
  );
}

export default function PortfolioPage() {
  const { lang, common, content, panelState, alternateUrls, socials, specialties = specialtyLinks({}, lang) } =
    useLoaderData<LoaderData>();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationDirection = location.state?.portfolioDirection;
  const direction = !new URLSearchParams(location.search).has("dir") &&
    (navigationDirection === "left" || navigationDirection === "right")
    ? navigationDirection
    : panelState.direction;

  // Persistent panel lifecycle: "closed" | "opening" | "open" | "closing"
  type PanelPhase = "closed" | "opening" | "open" | "closing";
  const [phase, setPhase] = useState<PanelPhase>(
    panelState.isOpen ? "open" : "closed"
  );
  const [panelDirection, setPanelDirection] = useState<"left" | "right">(direction);
  const [showGallery, setShowGallery] = useState(false);
  const [showVideos, setShowVideos] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxLoading, setLightboxLoading] = useState(false);
  const [lightboxError, setLightboxError] = useState(false);
  const [activeVideo, setActiveVideo] = useState<Pick<PortfolioVideo, "url" | "orientation"> | null>(null);
  const [isReducedMotion, setIsReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    try {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      setIsReducedMotion(Boolean(mq?.matches));
      const handler = (e: MediaQueryListEvent) => setIsReducedMotion(e.matches);
      mq.addEventListener?.("change", handler);
      return () => mq.removeEventListener?.("change", handler);
    } catch {
      // safe fallback
    }
  }, []);

  // Cached content ref to keep content rendered during closing animation
  const cachedContentRef = useRef<{
    activeCategory: PortfolioCategory | null;
    activeProject: PortfolioProject | null;
  }>({
    activeCategory: panelState.activeCategory,
    activeProject: panelState.activeProject,
  });

  if (panelState.isOpen) {
    cachedContentRef.current = {
      activeCategory: panelState.activeCategory,
      activeProject: panelState.activeProject,
    };
  }

  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const entryFocusRef = useRef<HTMLElement | null>(null);
  const triggerPhotoRef = useRef<HTMLElement | null>(null);
  const prevLightboxIndexRef = useRef<number | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const lightboxCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const isClosingRef = useRef(false);
  const isInitialMountRef = useRef(true);
  const prevIsOpenRef = useRef(panelState.isOpen);

  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false;
      prevIsOpenRef.current = panelState.isOpen;
      if (panelState.isOpen) {
        document.body.classList.add(styles.bodyScrollLocked);
      }
      return;
    }

    const wasOpen = prevIsOpenRef.current;
    const isOpenNow = panelState.isOpen;
    prevIsOpenRef.current = isOpenNow;

    // Transition from CLOSED to OPEN: Real entrance animation
    if (!wasOpen && isOpenNow) {
      isClosingRef.current = false;
      setPanelDirection(direction);
      setShowGallery(false);
      setShowVideos(false);
      setLightboxIndex(null);
      // Frame 1: Mount visible off-screen without transition
      setPhase("opening");
      document.body.classList.add(styles.bodyScrollLocked);
      if (panelRef.current) {
        panelRef.current.scrollTop = 0;
      }

      // Frame 2: Trigger transition into translateX(0)
      let raf2Id = 0;
      const raf1Id = requestAnimationFrame(() => {
        raf2Id = requestAnimationFrame(() => {
          setPhase("open");
          setTimeout(() => {
            entryFocusRef.current?.focus();
          }, 50);
        });
      });

      return () => {
        cancelAnimationFrame(raf1Id);
        if (raf2Id) cancelAnimationFrame(raf2Id);
      };
    }

    // Already OPEN, navigating between category and project
    if (wasOpen && isOpenNow) {
      setPanelDirection(direction);
      setShowGallery(false);
      setShowVideos(false);
      setLightboxIndex(null);
      if (phase !== "open") {
        setPhase("open");
      }
      if (panelRef.current) {
        panelRef.current.scrollTop = 0;
      }
      return;
    }

    // Transition from OPEN to CLOSED (e.g. browser back button)
    if (wasOpen && !isOpenNow) {
      if (phase === "open" || phase === "opening") {
        setPhase("closing");
        const delay = isReducedMotion ? 50 : 500;
        const timer = setTimeout(() => {
          setPhase("closed");
          document.body.classList.remove(styles.bodyScrollLocked);
        }, delay);
        return () => clearTimeout(timer);
      } else {
        setPhase("closed");
        document.body.classList.remove(styles.bodyScrollLocked);
      }
    }
  }, [panelState.isOpen, direction, location.pathname, isReducedMotion]);

  function handleClosePanel() {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    setPhase("closing");

    const delay = isReducedMotion ? 50 : 500;
    setTimeout(() => {
      setPhase("closed");
      document.body.classList.remove(styles.bodyScrollLocked);
      navigate(getPortfolioOverviewUrl(lang), { replace: false, preventScrollReset: true });
    }, delay);
  }

  // Active or cached category/project for panel display
  const effectiveCategory = panelState.isOpen
    ? panelState.activeCategory
    : cachedContentRef.current.activeCategory;
  const effectiveProject = panelState.isOpen
    ? panelState.activeProject
    : cachedContentRef.current.activeProject;
  const effectiveProjectPresentationMode = effectiveProject
    ? resolveProjectPresentationMode(effectiveProject)
    : "photo";

  const effectiveProjectVideos = effectiveProject ? getProjectVideos(effectiveProject) : [];

  // Collect photos available for enlargement inside the active project detail
  const detailPhotos: {
    imageId: string;
    slot: "cover" | "gallery";
    alt: string;
    ownerId: string;
  }[] = [];

  if (effectiveProject) {
    const seenImageIds = new Set<string>();
    if (effectiveProjectPresentationMode === "photo" && effectiveProject.coverImageId) {
      seenImageIds.add(effectiveProject.coverImageId);
      detailPhotos.push({
        imageId: effectiveProject.coverImageId,
        slot: "cover",
        alt: effectiveProject.coverAlt?.[lang] || effectiveProject.title[lang],
        ownerId: effectiveProject.id,
      });
    }
    for (const gid of effectiveProject.galleryImageIds) {
      if (!seenImageIds.has(gid)) {
        seenImageIds.add(gid);
        detailPhotos.push({
          imageId: gid,
          slot: "gallery",
          alt: effectiveProject.galleryAlt?.[gid]?.[lang] || effectiveProject.title[lang],
          ownerId: effectiveProject.id,
        });
      }
    }
  }

  const photoCount = detailPhotos.length;
  const lightboxOpen = lightboxIndex !== null;
  const navigatePhoto = useCallback((direction: -1 | 1) => {
    if (photoCount < 2) return false;
    setLightboxIndex((index) => index === null ? null : (index + direction + photoCount) % photoCount);
    setLightboxLoading(true);
    setLightboxError(false);
    return true;
  }, [photoCount]);
  const photoSwipe = usePhotoSwipe(lightboxRef, navigatePhoto, lightboxOpen && photoCount > 1);

  // Restore focus to overview tile after panel closes and React removes inert
  useEffect(() => {
    if (phase === "closed" && triggerRef.current?.isConnected) {
      triggerRef.current.focus();
    }
  }, [phase]);

  // Restore focus to photo trigger after lightbox closes and inert is removed
  useEffect(() => {
    const prev = prevLightboxIndexRef.current;
    prevLightboxIndexRef.current = lightboxIndex;
    if (prev !== null && lightboxIndex === null && triggerPhotoRef.current?.isConnected) {
      triggerPhotoRef.current.focus();
    }
  }, [lightboxIndex]);

  // Reset lightbox whenever project, category, or language changes
  useEffect(() => {
    setLightboxIndex(null);
  }, [panelState.activeProject?.id, panelState.activeCategory, lang]);

  // Focus lightbox close button on open
  useEffect(() => {
    if (!lightboxOpen) return;
    const timer = window.setTimeout(() => lightboxCloseBtnRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [lightboxOpen]);

  // Handle ESC and Arrow keys (with priority to VideoModal, then Lightbox, then Panel)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (activeVideo) {
        // Handled by VideoModal
        return;
      }

      if (lightboxIndex !== null) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setLightboxIndex(null);
          return;
        }
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && photoCount > 1) {
          e.preventDefault();
          navigatePhoto(e.key === "ArrowLeft" ? -1 : 1);
          return;
        }
        return;
      }

      if (e.key === "Escape" && phase === "open") {
        handleClosePanel();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [phase, activeVideo, lightboxIndex, photoCount, navigatePhoto, lang, isReducedMotion]);

  // Focus trap within lightboxRef
  useEffect(() => {
    if (lightboxIndex === null || !lightboxRef.current) return;
    const dialogEl = lightboxRef.current;

    function handleLightboxTab(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      const focusable = dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href]:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", handleLightboxTab);
    return () => window.removeEventListener("keydown", handleLightboxTab);
  }, [lightboxIndex]);

  // Focus trap within panelRef when open (inactive if video modal or lightbox is open)
  useEffect(() => {
    if (phase !== "open" || !panelRef.current) return;
    const panelEl = panelRef.current;

    function handleTab(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      if (activeVideo || lightboxIndex !== null) return;

      const focusable = Array.from(
        panelEl.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
        )
      ).filter(
        (el) =>
          el.getAttribute("tabindex") !== "-1" &&
          !el.hasAttribute("disabled") &&
          el.getAttribute("aria-hidden") !== "true"
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", handleTab);
    return () => window.removeEventListener("keydown", handleTab);
  }, [phase, activeVideo, lightboxIndex]);


  const activeSec = effectiveCategory
    ? (content.categories?.find((c) => c.id === effectiveCategory) || content.sections?.[effectiveCategory])
    : null;

  // Category Entries for Portfolio Overview: all published categories in their administered order
  const categoriesList = content.categories || [];
  const rowsToRender = categoriesList.map((sec, idx) => {
    const defaultSide = idx % 2 === 0 ? "left" : "right";
    const effectiveSide = sec.entrySide && sec.entrySide !== "auto" ? sec.entrySide : defaultSide;
    const imageId = sec.entryImageId || sec.coverImageId;
    const isEntrySlot = Boolean(sec.entryImageId);
    const alt = sec.entryAlt?.[lang] || sec.coverAlt?.[lang] || sec.title[lang];
    const summary = sec.entrySummary?.[lang] || sec.intro[lang];

    return {
      category: sec.id,
      categoryTitle: sec.title[lang],
      summary,
      imageId,
      isEntrySlot,
      alt,
      side: effectiveSide,
      sectionUrl: getPortfolioSectionUrl(sec, lang, categoriesList),
    };
  });

  // Projects in active section
  const categoryProjects = effectiveCategory
    ? content.projects
        .filter(
          (p) => p.category === effectiveCategory && p.status === "published" && !p.archived
        )
        .sort(comparePortfolioProjects)
    : [];

  // Collect all gallery images in this category
  const categoryGalleryImages: { imageId: string; alt: string; projectId: string }[] = [];
  if (categoryProjects.length > 0) {
    for (const p of categoryProjects) {
      for (const gid of p.galleryImageIds) {
        categoryGalleryImages.push({
          imageId: gid,
          alt: p.coverAlt[lang] || p.title[lang],
          projectId: p.id,
        });
      }
    }
  }

  // Collect all eligible videos in this category from published non-archived projects
  const categoryVideos: {
    provider: "youtube" | "vimeo";
    videoId: string;
    url: string;
    orientation: VideoOrientation;
    posterImageId: string | null;
    posterOwnerId: string;
    posterMediaSlot: "video_cover" | "cover";
    title: string;
    projectTitle: string;
    projectSlug: string;
  }[] = [];

  if (categoryProjects.length > 0) {
    const seenVideoKeys = new Set<string>();
    for (const p of categoryProjects) {
      const videos = getProjectVideos(p);
      for (const video of videos) {
        const key = `${video.provider}:${video.videoId}`;
        if (seenVideoKeys.has(key)) continue;
        seenVideoKeys.add(key);
        const poster = videoPoster(p, video);
        categoryVideos.push({
          provider: video.provider,
          videoId: video.videoId,
          url: video.url,
          orientation: getVideoOrientation(video.url, video.orientation),
          posterImageId: poster.imageId,
          posterOwnerId: p.id,
          posterMediaSlot: poster.slot,
          title: video.title?.[lang]?.trim() || "",
          projectTitle: p.title[lang],
          projectSlug: lang === "fr" ? p.slugFr : p.slugEn,
        });
      }
    }
  }


  return (
    <div className={styles.pageRoot}>
      <div
        className={styles.overviewPage}
        data-portfolio-overview=""
        data-direction={panelDirection}
        data-state={phase}
      >
      <div inert={phase !== "closed" ? true : undefined}>
        <Header common={common} lang={lang} currentRoute="portfolio" alternateUrls={alternateUrls} alternateState={panelState.isOpen ? { portfolioDirection: direction } : undefined} />
      </div>

      {/* Main Showcase Feed */}
      <main className={styles.showcaseSection} inert={phase !== "closed" ? true : undefined}>
        {/* Prototype Hero Title */}
        <section className={styles.heroSection}>
          <h1 className={styles.heroTitle}>{content.overview.title[lang]}</h1>
        </section>

        {rowsToRender.length > 0 ? (
          rowsToRender.map((row, idx) => {
            const isLeftImage = row.side === "left";
            const rowClass = `${styles.showcaseRow} ${
              isLeftImage ? styles.rowLayoutLeft : styles.rowLayoutRight
            } ${idx > 0 ? styles.rowOverlap : ""}`;
            return (
              <section key={`${row.category}-${idx}`} className={rowClass}>
                {isLeftImage ? (
                  <>
                    {/* Left: Image block */}
                    <div className={styles.imageCol}>
                      <Link
                        to={row.sectionUrl}
                        preventScrollReset
                        className={styles.imageLink}
                        onClick={(e) => {
                          triggerRef.current = e.currentTarget;
                        }}
                        aria-label={`Ouvrir la rubrique ${row.categoryTitle}`}
                      >
                        <div className={`${styles.imageWrapper} ${styles.imageWrapperDiagonalLeft}`}>
                          {row.imageId && (
                            <ResponsivePortfolioImage
                              imageId={row.imageId}
                              ownerType="section"
                              ownerId={row.category}
                              mediaSlot={row.isEntrySlot ? "category_entry" : "cover"}
                              mediaMetadata={content.media[row.imageId]}
                              alt={row.alt}
                              className={styles.showcaseImg}
                              loading={idx === 0 ? "eager" : "lazy"}
                            />
                          )}
                        </div>
                      </Link>
                    </div>

                    {/* Right: Text Content block (overlapping dark side of image) */}
                    <div className={styles.textColLeft}>
                      <div className={styles.textCard}>
                        <div className={styles.categoryTag}>{row.categoryTitle}</div>
                        <p className={styles.projectSummary}>{row.summary}</p>
                        <Link
                          to={row.sectionUrl}
                          preventScrollReset
                          className={`${styles.seeMoreBtn} ${styles.seeMoreBtnLeft}`}
                          onClick={(e) => {
                            triggerRef.current = e.currentTarget;
                          }}
                          aria-label={`${lang === "fr" ? "Voir les projets" : "View projects"} - ${row.categoryTitle}`}
                        >
                          <span className={styles.btnLabelDesktop}>
                            {content.overview.seeMoreButton[lang]}
                          </span>
                          <span className={styles.btnLabelMobile}>
                            {lang === "fr" ? "Voir les projets" : "View projects"}
                          </span>
                          <span className={styles.circleIcon}>
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                              <path
                                d="M5 12 H19 M12 5 L19 12 L12 19"
                                stroke="#F5F6F7"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                        </Link>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {/* Left: Text Content block (overlapping dark side of image) */}
                    <div className={styles.textColRight}>
                      <div className={styles.textCard}>
                        <div className={styles.categoryTag}>{row.categoryTitle}</div>
                        <p className={styles.projectSummary}>{row.summary}</p>
                        <Link
                          to={row.sectionUrl}
                          preventScrollReset
                          className={`${styles.seeMoreBtn} ${styles.seeMoreBtnRight}`}
                          onClick={(e) => {
                            triggerRef.current = e.currentTarget;
                          }}
                          aria-label={`${lang === "fr" ? "Voir les projets" : "View projects"} - ${row.categoryTitle}`}
                        >
                          <span className={styles.circleIcon}>
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                              <path
                                d="M19 12 H5 M12 5 L5 12 L12 19"
                                stroke="#F5F6F7"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                          <span className={styles.btnLabelDesktop}>
                            {content.overview.seeMoreButton[lang]}
                          </span>
                          <span className={styles.btnLabelMobile}>
                            {lang === "fr" ? "Voir les projets" : "View projects"}
                          </span>
                        </Link>
                      </div>
                    </div>

                    {/* Right: Image block */}
                    <div className={styles.imageCol}>
                      <Link
                        to={row.sectionUrl}
                        preventScrollReset
                        className={styles.imageLink}
                        onClick={(e) => {
                          triggerRef.current = e.currentTarget;
                        }}
                        aria-label={`Ouvrir la rubrique ${row.categoryTitle}`}
                      >
                        <div className={`${styles.imageWrapper} ${styles.imageWrapperDiagonalRight}`}>
                          {row.imageId && (
                            <ResponsivePortfolioImage
                              imageId={row.imageId}
                              ownerType="section"
                              ownerId={row.category}
                              mediaSlot={row.isEntrySlot ? "category_entry" : "cover"}
                              mediaMetadata={content.media[row.imageId]}
                              alt={row.alt}
                              className={styles.showcaseImg}
                              loading="lazy"
                            />
                          )}
                        </div>
                      </Link>
                    </div>
                  </>
                )}
              </section>
            );
          })
        ) : (
          <div className={styles.emptyOverview}>
            <p>
              {lang === "fr"
                ? "Aucune réalisation en vitrine pour le moment."
                : "No showcase projects available at this time."}
            </p>
          </div>
        )}
      </main>

      <div inert={phase !== "closed" ? true : undefined}>
        <Footer serviceLinks={specialties} common={common} lang={lang} socials={socials} />
      </div>
      </div>

      {/* Directional Sliding Panel Overlay */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={
          effectiveProject
            ? effectiveProject.title[lang]
            : activeSec
            ? activeSec.title[lang]
            : "Portfolio"
        }
        className={styles.panelOverlay}
        data-direction={panelDirection}
        data-state={phase}
        hidden={phase === "closed"}
      >
        <div className={styles.panelContent} inert={lightboxIndex !== null ? true : undefined}>
          {/* Top navigation buttons */}
          <div className={styles.panelNavButtons}>
            {effectiveProject ? (
              <>
                <Link
                  ref={(node) => {
                    entryFocusRef.current = node;
                  }}
                  to={getPortfolioSectionUrl(effectiveProject.category, lang, content.categories)}
                  state={{ portfolioDirection: direction }}
                  preventScrollReset
                  className={styles.backBtn}
                >
                  <span className={`${styles.circleIcon} ${styles.circleIconLarge}`}>
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#F5F6F7"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M19 12 H5" />
                      <path d="M11 6 L5 12 L11 18" />
                    </svg>
                  </span>
                  <span>
                    {(() => {
                      const cat =
                        content.categories?.find((c) => c.id === effectiveProject.category) ||
                        content.sections?.[effectiveProject.category];
                      const catTitle = cat?.title[lang] || "";
                      return lang === "fr" ? `Retour à ${catTitle}` : `Back to ${catTitle}`;
                    })()}
                  </span>
                </Link>

                {/* Deterministic Close Button in project view */}
                <a
                  href={getPortfolioOverviewUrl(lang)}
                  onClick={(e) => {
                    e.preventDefault();
                    handleClosePanel();
                  }}
                  className={styles.closeBtn}
                  aria-label="Fermer le panneau"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M18 6 L6 18 M6 6 L18 18"
                      stroke="#F5F6F7"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </a>
              </>
            ) : (
              <button
                ref={(node) => {
                  entryFocusRef.current = node;
                }}
                type="button"
                onClick={handleClosePanel}
                className={styles.backBtn}
              >
                <span className={`${styles.circleIcon} ${styles.circleIconLarge}`}>
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#F5F6F7"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M19 12 H5" />
                    <path d="M11 6 L5 12 L11 18" />
                  </svg>
                </span>
                <span>{activeSec?.backButton[lang] || (lang === "fr" ? "Retour aux projets" : "Back to projects")}</span>
              </button>
            )}
          </div>

          {effectiveProject ? (
            /* VIEW 1: Project Detail View */
            <div className={styles.detailContainer}>
              <div className={styles.detailCategory}>
                {(content.categories?.find((c) => c.id === effectiveProject.category) ||
                  content.sections?.[effectiveProject.category])?.title[lang] || ""}
              </div>
              <h1 className={styles.detailTitle}>{effectiveProject.title[lang]}</h1>
              <p className={styles.detailSummary}>{effectiveProject.summary[lang]}</p>

              {/* Hero Media according to Presentation Mode */}
              {effectiveProjectPresentationMode === "video" && effectiveProject.video?.url ? (
                <ProjectDetailVideo
                  project={effectiveProject}
                  video={effectiveProject.video}
                  index={0}
                  lang={lang}
                  media={content.media}
                  onPlay={setActiveVideo}
                  featured
                />
              ) : effectiveProject.coverImageId ? (
                <div className={styles.detailCoverWrap}>
                  <button
                    type="button"
                    className={styles.photoExpandBtn}
                    onClick={(e) => {
                      triggerPhotoRef.current = e.currentTarget;
                      const coverIndex = detailPhotos.findIndex(
                        (p) => p.imageId === effectiveProject.coverImageId
                      );
                      setLightboxLoading(true);
                      setLightboxError(false);
                      setLightboxIndex(coverIndex >= 0 ? coverIndex : 0);
                    }}
                    aria-label={
                      lang === "fr"
                        ? `Agrandir la photo : ${effectiveProject.coverAlt?.[lang] || effectiveProject.title[lang]}`
                        : `Enlarge photo: ${effectiveProject.coverAlt?.[lang] || effectiveProject.title[lang]}`
                    }
                  >
                    <ResponsivePortfolioImage
                      imageId={effectiveProject.coverImageId}
                      ownerType="project"
                      ownerId={effectiveProject.id}
                      mediaSlot="cover"
                      mediaMetadata={content.media[effectiveProject.coverImageId]}
                      alt={effectiveProject.coverAlt?.[lang] || effectiveProject.title[lang]}
                      className={styles.detailCoverImg}
                      loading="eager"
                    />
                    <span className={styles.zoomBadge} aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                        <line x1="11" y1="8" x2="11" y2="14" />
                        <line x1="8" y1="11" x2="14" y2="11" />
                      </svg>
                    </span>
                  </button>
                </div>
              ) : null}

              {/* Typed Editorial Paragraphs */}
              <div className={styles.detailBody}>
                {effectiveProject.description.map((block, bIdx) => (
                  <p key={bIdx} className={styles.detailParagraph}>
                    {block.text[lang]}
                  </p>
                ))}
              </div>

              {effectiveProjectPresentationMode === "photo" && effectiveProjectVideos[0] && (
                <ProjectDetailVideo
                  project={effectiveProject}
                  video={effectiveProjectVideos[0]}
                  index={0}
                  lang={lang}
                  media={content.media}
                  onPlay={setActiveVideo}
                />
              )}

              {/* Gallery Photos */}
              {effectiveProject.galleryImageIds.length > 0 && (
                <div className={styles.detailGallerySection}>
                  <h3 className={styles.galleryTitle}>
                    {lang === "fr" ? "Galerie photos" : "Photo gallery"}
                  </h3>
                  <div className={styles.detailPhotoGrid}>
                    {effectiveProject.galleryImageIds.map((gid) => {
                      const photoIndex = detailPhotos.findIndex((p) => p.imageId === gid);
                      return (
                        <div key={gid} className={styles.photoGridItem}>
                          <button
                            type="button"
                            className={styles.photoGridBtn}
                            onClick={(e) => {
                              triggerPhotoRef.current = e.currentTarget;
                              setLightboxLoading(true);
                              setLightboxError(false);
                              setLightboxIndex(photoIndex >= 0 ? photoIndex : 0);
                            }}
                            aria-label={
                              lang === "fr"
                                ? `Agrandir la photo : ${effectiveProject.galleryAlt?.[gid]?.[lang] || effectiveProject.title[lang]}`
                                : `Enlarge photo: ${effectiveProject.galleryAlt?.[gid]?.[lang] || effectiveProject.title[lang]}`
                            }
                          >
                            <ResponsivePortfolioImage
                              imageId={gid}
                              ownerType="project"
                              ownerId={effectiveProject.id}
                              mediaSlot="gallery"
                              mediaMetadata={content.media[gid]}
                              alt={effectiveProject.galleryAlt?.[gid]?.[lang] || effectiveProject.title[lang]}
                            />
                            <span className={styles.zoomBadge} aria-hidden="true">
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <circle cx="11" cy="11" r="8" />
                                <line x1="21" y1="21" x2="16.65" y2="16.65" />
                                <line x1="11" y1="8" x2="11" y2="14" />
                                <line x1="8" y1="11" x2="14" y2="11" />
                              </svg>
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {effectiveProjectVideos.length > 1 && (
                <section className={styles.detailVideos} aria-label={lang === "fr" ? "Vidéos supplémentaires" : "Additional videos"}>
                  {effectiveProjectVideos.slice(1).map((video, index) => (
                    <ProjectDetailVideo
                      key={`${video.provider}:${video.videoId}:${index}`}
                      project={effectiveProject}
                      video={video}
                      index={index + 1}
                      lang={lang}
                      media={content.media}
                      onPlay={setActiveVideo}
                    />
                  ))}
                </section>
              )}
              <section className={styles.projectContact}>
                <h2>{lang === "fr" ? "Vous souhaitez réaliser un projet similaire ?" : "Interested in a similar project?"}</h2>
                <Link to={`/${lang}/contact?project=${encodeURIComponent(effectiveProject.id)}`} className={styles.projectContactLink}>
                  {lang === "fr" ? "Parlons de votre projet" : "Let's discuss your project"}
                </Link>
                <div className={styles.relatedServices}>{specialties.filter(link => relatedProjectSpecialties(effectiveProject, content.categories.find(category => category.id === effectiveProject.category)).includes(link.id)).map(link => <Link key={link.href} to={link.href}>{link.label}</Link>)}</div>
              </section>
            </div>
          ) : activeSec ? (
            /* VIEW 2: Section Category Overview (Documentaire / Publicité) */
            <div>
              {/* Category Header Hero */}
              <div
                className={`${styles.sectionHero} ${
                  !activeSec.bannerImageId && !activeSec.coverImageId
                    ? ((activeSec.order ?? 0) % 2 === 0 ? styles.sectionHeroDocu : styles.sectionHeroPub)
                    : ""
                }`}
              >
                {(activeSec.bannerImageId || activeSec.coverImageId) && (
                  <ResponsivePortfolioImage
                    imageId={activeSec.bannerImageId || activeSec.coverImageId!}
                    ownerType="section"
                    ownerId={activeSec.id}
                    mediaSlot={activeSec.bannerImageId ? "category_banner" : "cover"}
                    mediaMetadata={content.media[activeSec.bannerImageId || activeSec.coverImageId!]}
                    alt={activeSec.bannerAlt?.[lang] || activeSec.coverAlt?.[lang] || activeSec.title[lang]}
                    className={styles.showcaseImg}
                  />
                )}
                <div className={styles.sectionGradient} />
                <div className={styles.sectionTitleWrap}>
                  <h2 className={styles.sectionTitle}>{activeSec.title[lang]}</h2>
                </div>
              </div>

              {/* Category Intro */}
              <div className={styles.sectionIntroWrap}>
                <p className={styles.sectionIntro}>{activeSec.intro[lang]}</p>
                <div className={styles.relatedServices}>{specialties.filter(link => categorySpecialties(activeSec).includes(link.id)).map(link => <Link key={link.href} to={link.href}>{link.label}</Link>)}</div>
              </div>

              {/* Projects in this section */}
              <div className={styles.projectsList}>
                {categoryProjects.length > 0 ? (
                  categoryProjects.map((p, pIdx) => {
                    const isVideoMode = resolveProjectPresentationMode(p) === "video";
                    const isEven = pIdx % 2 === 0;

                    if (isVideoMode && p.video?.url) {
                      const video = p.video;
                      const posterImageId =
                        video.coverImageId || p.coverImageId;

                      return (
                        <div key={p.id} className={styles.videoProjectRow}>
                          <div className={styles.videoCardWrapper}>
                            <div className={styles.videoCard169} data-video-orientation={getVideoOrientation(video.url, video.orientation)}>
                              {posterImageId ? (
                                <ResponsivePortfolioImage
                                  imageId={posterImageId}
                                  ownerType="project"
                                  ownerId={p.id}
                                  mediaSlot={video.coverImageId ? "video_cover" : "cover"}
                                  mediaMetadata={content.media[posterImageId]}
                                  alt={p.coverAlt[lang] || p.title[lang]}
                                  className={styles.videoPosterImg}
                                />
                              ) : (
                                <div className={styles.videoPosterPlaceholder} />
                              )}
                              <div className={styles.videoOverlay}>
                                <button
                                  type="button"
                                  className={styles.videoPlayBtn}
                                  onClick={() => setActiveVideo(video)}
                                  aria-label={`Lire la vidéo : ${p.title[lang]}`}
                                >
                                  <svg width="22" height="24" viewBox="0 0 26 28" fill="none">
                                    <path d="M4 3 L23 14 L4 25 Z" fill="#F5F6F7" />
                                  </svg>
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className={styles.videoProjectMeta}>
                            <Link
                              to={getPortfolioProjectUrl(p, lang, content.categories)}
                              state={{ portfolioDirection: direction }}
                              preventScrollReset
                              className={styles.videoProjectTitleLink}
                            >
                              <h3 className={styles.projectInfoTitle}>{p.title[lang]}</h3>
                            </Link>
                            <p className={styles.projectVideoDesc}>{p.summary[lang]}</p>
                            <Link
                              to={getPortfolioProjectUrl(p, lang, content.categories)}
                              state={{ portfolioDirection: direction }}
                              preventScrollReset
                              className={`${styles.projectCtaBtn} ${styles.projectCtaBtnVideo}`}
                            >
                              <span>{lang === "fr" ? "Découvrir le projet" : "Discover the project"}</span>
                              <span className={`${styles.circleIcon} ${styles.circleIconLarge}`} aria-hidden="true">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#F5F6F7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M5 12 H19" />
                                  <path d="M13 6 L19 12 L13 18" />
                                </svg>
                              </span>
                            </Link>
                          </div>
                        </div>
                      );
                    }

                    // PHOTO PRESENTATION MODE (Alternating sides, customizable aspect ratio, text alongside)
                    const isLeft = p.side === "left" || (p.side === "auto" && isEven);
                    const isPortrait = p.aspectRatio === "4:5";
                    const isSquare = p.aspectRatio === "1:1";
                    const photoBoxClass = isPortrait
                      ? styles.photoBoxPortrait
                      : isSquare
                      ? styles.photoBoxSquare
                      : styles.photoBoxLandscape;
                    const ratioClass =
                      p.aspectRatio === "4:5"
                        ? styles.aspect45
                        : p.aspectRatio === "1:1"
                        ? styles.aspect11
                        : p.aspectRatio === "16:9"
                        ? styles.aspect169
                        : styles.aspect32;

                    return (
                      <div
                        key={p.id}
                        className={`${styles.projectRow} ${
                          isLeft ? styles.projectRowEven : styles.projectRowOdd
                        }`}
                      >
                        <div className={photoBoxClass}>
                          <Link
                            to={getPortfolioProjectUrl(p, lang, content.categories)}
                            state={{ portfolioDirection: direction }}
                            preventScrollReset
                            className={styles.projectImageLink}
                            aria-label={`Voir le projet ${p.title[lang]}`}
                          >
                            <div className={`${styles.imageBox} ${ratioClass}`}>
                              {p.coverImageId && (
                                <ResponsivePortfolioImage
                                  imageId={p.coverImageId}
                                  ownerType="project"
                                  ownerId={p.id}
                                  mediaSlot="cover"
                                  mediaMetadata={content.media[p.coverImageId]}
                                  alt={p.coverAlt[lang] || p.title[lang]}
                                />
                              )}
                            </div>
                          </Link>
                        </div>

                        <div className={isLeft ? styles.projectTextEven : styles.projectTextOdd}>
                          <Link
                            to={getPortfolioProjectUrl(p, lang, content.categories)}
                            state={{ portfolioDirection: direction }}
                            preventScrollReset
                            className={styles.projectTitleLink}
                          >
                            <h3 className={styles.projectInfoTitle}>{p.title[lang]}</h3>
                          </Link>
                          <p
                            className={`${styles.projectInfoDesc} ${
                              isLeft ? styles.projectDescEven : styles.projectDescOdd
                            }`}
                          >
                            {p.summary[lang]}
                          </p>
                          <Link
                            to={getPortfolioProjectUrl(p, lang, content.categories)}
                            state={{ portfolioDirection: direction }}
                            preventScrollReset
                            className={`${styles.projectCtaBtn} ${
                              isLeft ? styles.projectCtaBtnEven : styles.projectCtaBtnOdd
                            }`}
                          >
                            <span>{lang === "fr" ? "Découvrir le projet" : "Discover the project"}</span>
                            <span className={`${styles.circleIcon} ${styles.circleIconLarge}`} aria-hidden="true">
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#F5F6F7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M5 12 H19" />
                                <path d="M13 6 L19 12 L13 18" />
                              </svg>
                            </span>
                          </Link>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className={styles.emptyState}>
                    {lang === "fr"
                      ? "Aucune réalisation publiée dans cette rubrique pour le moment."
                      : "No published projects in this category yet."}
                  </p>
                )}
              </div>

              {/* Media Toggle Buttons (Photos & Videos) */}
              {(categoryGalleryImages.length > 0 || categoryVideos.length > 0) && (
                <div className={styles.galleryToggleWrap}>
                  {categoryGalleryImages.length > 0 && (
                    <button
                      type="button"
                      className={styles.togglePhotosBtn}
                      onClick={() => setShowGallery(!showGallery)}
                      aria-expanded={showGallery}
                      aria-controls="category-photos-panel"
                    >
                      <span>
                        {showGallery
                          ? activeSec.lessPhotosButton?.[lang] || (lang === "fr" ? "Voir moins de photos" : "See fewer photos")
                          : activeSec.morePhotosButton?.[lang] || (lang === "fr" ? "Voir plus de photos" : "See more photos")}
                      </span>
                      <span
                        className={`${styles.chevronIcon} ${
                          showGallery ? styles.chevronOpen : styles.chevronClosed
                        }`}
                        aria-hidden="true"
                      >
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M6 9 L12 15 L18 9" />
                        </svg>
                      </span>
                    </button>
                  )}

                  {categoryVideos.length > 0 && (
                    <button
                      type="button"
                      className={styles.toggleMediaBtn}
                      onClick={() => setShowVideos(!showVideos)}
                      aria-expanded={showVideos}
                      aria-controls="category-videos-panel"
                    >
                      <span>
                        {showVideos
                          ? activeSec.lessVideosButton?.[lang] ||
                            (lang === "fr" ? "Voir moins de vidéos" : "See fewer videos")
                          : activeSec.moreVideosButton?.[lang] ||
                            (lang === "fr" ? "Voir plus de vidéos" : "See more videos")}
                      </span>
                      <span
                        className={`${styles.chevronIcon} ${
                          showVideos ? styles.chevronOpen : styles.chevronClosed
                        }`}
                        aria-hidden="true"
                      >
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M6 9 L12 15 L18 9" />
                        </svg>
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Photos Panel */}
              {categoryGalleryImages.length > 0 && showGallery && (
                <div id="category-photos-panel" className={styles.masonryGrid}>
                  {categoryGalleryImages.map((imgItem, idx) => (
                    <div key={`${imgItem.imageId}-${idx}`} className={styles.masonryItem}>
                      <div className={styles.masonryThumb}>
                        <ResponsivePortfolioImage
                          imageId={imgItem.imageId}
                          ownerType="project"
                          ownerId={imgItem.projectId}
                          mediaSlot="gallery"
                          mediaMetadata={content.media[imgItem.imageId]}
                          alt={imgItem.alt}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Videos Panel */}
              {categoryVideos.length > 0 && showVideos && (
                <div id="category-videos-panel" className={styles.videosGrid}>
                  {categoryVideos.map((vid, idx) => (
                    <div key={`${vid.provider}:${vid.videoId}-${idx}`} className={styles.videoGridItem}>
                      <div className={styles.videoThumbCard} data-video-orientation={vid.orientation}>
                        {vid.posterImageId ? (
                          <ResponsivePortfolioImage
                            imageId={vid.posterImageId}
                            ownerType="project"
                            ownerId={vid.posterOwnerId}
                            mediaSlot={vid.posterMediaSlot}
                            mediaMetadata={content.media[vid.posterImageId]}
                            alt={vid.title}
                            className={styles.videoPosterImg}
                          />
                        ) : (
                          <div className={styles.videoPosterPlaceholder} />
                        )}
                        <div className={styles.videoOverlay}>
                          <button
                            type="button"
                            className={styles.videoPlayBtn}
                            onClick={() => setActiveVideo(vid)}
                            aria-label={`${lang === "fr" ? "Lire la vidéo" : "Play video"} : ${vid.title || vid.projectTitle}`}
                          >
                            <svg width="22" height="24" viewBox="0 0 26 28" fill="none">
                              <path d="M4 3 L23 14 L4 25 Z" fill="#F5F6F7" />
                            </svg>
                          </button>
                        </div>
                      </div>
                      {vid.title && <p className={styles.videoItemTitle}>{vid.title}</p>}
                    </div>
                  ))}
                </div>
              )}

              {/* Showreel Section - only if showreel video is configured! */}
              {activeSec.showreelVideo?.url && (
                <div className={styles.showreelSection}>
                  <div className={styles.showreelDivider}>
                    <h3 className={styles.showreelHeader}>
                      {activeSec.showreelTitle[lang]}
                    </h3>
                    <div className={`${styles.showreelCard} ${styles.showreelCardMargin}`}>
                      {activeSec.showreelCoverImageId && (
                        <ResponsivePortfolioImage
                          imageId={activeSec.showreelCoverImageId}
                          ownerType="section"
                          ownerId={activeSec.id}
                          mediaSlot="showreel_cover"
                          mediaMetadata={content.media[activeSec.showreelCoverImageId]}
                          alt={activeSec.showreelTitle[lang]}
                          className={styles.showreelImg}
                        />
                      )}
                      <div className={styles.showreelOverlay}>
                        <button
                          type="button"
                          className={styles.playBtn}
                          onClick={() =>
                            setActiveVideo(activeSec.showreelVideo)
                          }
                          aria-label="Lire le showreel"
                        >
                          <svg width="26" height="28" viewBox="0 0 26 28" fill="none">
                            <path d="M4 3 L23 14 L4 25 Z" fill="#F5F6F7" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Panel ScrollToTop within the modal dialog perimeter */}
        {phase !== "closed" && (
          <ScrollToTop
            targetRef={panelRef}
            hidden={phase !== "open" || Boolean(activeVideo) || lightboxIndex !== null}
            className={styles.portfolioScrollToTop}
            lang={lang}
            viewKey={location.pathname}
          />
        )}
      </div>

      {/* Overview ScrollToTop for the public overview page */}
      {phase === "closed" && (
        <ScrollToTop
          className={styles.portfolioScrollToTop}
          lang={lang}
          viewKey={location.pathname}
        />
      )}

      {/* Video Modal with explicit consent */}
      {activeVideo && (
        <VideoModal
          isOpen={Boolean(activeVideo)}
          onClose={() => setActiveVideo(null)}
          videoUrl={activeVideo.url}
          orientation={activeVideo.orientation}
          lang={lang}
        />
      )}

      {/* Photo Lightbox Dialog */}
      {lightboxIndex !== null && detailPhotos[lightboxIndex] && (
        <div
          ref={lightboxRef}
          role="dialog"
          aria-modal="true"
          aria-label={
            lang === "fr"
              ? `Photo ${lightboxIndex + 1} sur ${detailPhotos.length}`
              : `Photo ${lightboxIndex + 1} of ${detailPhotos.length}`
          }
          className={styles.lightboxOverlay}
          onClick={() => setLightboxIndex(null)}
        >
          <span className={styles.lightboxCounter} aria-hidden="true">
            {lightboxIndex + 1} / {detailPhotos.length}
          </span>

          <button
            ref={lightboxCloseBtnRef}
            type="button"
            className={styles.lightboxCloseBtn}
            onClick={() => setLightboxIndex(null)}
            aria-label={lang === "fr" ? "Fermer la visionneuse" : "Close photo viewer"}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M18 6 L6 18 M6 6 L18 18"
                stroke="#F5F6F7"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          {detailPhotos.length > 1 && (
            <>
              <button
                type="button"
                className={`${styles.lightboxNavBtn} ${styles.lightboxPrevBtn}`}
                onClick={(e) => {
                  e.stopPropagation();
                  navigatePhoto(-1);
                }}
                aria-label={lang === "fr" ? "Photo précédente" : "Previous photo"}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 18 L9 12 L15 6" />
                </svg>
              </button>

              <button
                type="button"
                className={`${styles.lightboxNavBtn} ${styles.lightboxNextBtn}`}
                onClick={(e) => {
                  e.stopPropagation();
                  navigatePhoto(1);
                }}
                aria-label={lang === "fr" ? "Photo suivante" : "Next photo"}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 18 L15 12 L9 6" />
                </svg>
              </button>
            </>
          )}

          <div className={styles.lightboxContent} {...photoSwipe.touchHandlers} onClick={(e) => e.stopPropagation()}>
            {lightboxLoading && !lightboxError && (
              <div className={styles.lightboxStatus} role="status" aria-live="polite">
                {lang === "fr" ? "Chargement de la photo..." : "Loading photo..."}
              </div>
            )}

            {lightboxError && (
              <div className={styles.lightboxError} role="alert">
                {lang === "fr"
                  ? "Impossible de charger la photo en haute définition."
                  : "Unable to load high-resolution photo."}
              </div>
            )}

            <ResponsivePortfolioImage
              imageId={detailPhotos[lightboxIndex].imageId}
              ownerType="project"
              ownerId={detailPhotos[lightboxIndex].ownerId}
              mediaSlot={detailPhotos[lightboxIndex].slot}
              mediaMetadata={content.media[detailPhotos[lightboxIndex].imageId]}
              alt={detailPhotos[lightboxIndex].alt}
              className={styles.lightboxImage}
              sizes="100vw"
              loading="eager"
              preferLargest
              onLoad={() => {
                setLightboxLoading(false);
                photoSwipe.onPhotoLoad();
              }}
              onError={() => {
                photoSwipe.onPhotoError();
                setLightboxLoading(false);
                setLightboxError(true);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
