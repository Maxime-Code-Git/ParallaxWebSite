import { useState, useRef, useEffect } from "react";
import {
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { validateOrigin, readStrictFormUrlEncoded, ActionSecurityError } from "../../lib/security.server";
import {
  type PortfolioProject,
  type PortfolioVideo,
  type PortfolioCategory,
  type PortfolioCategoryItem,
  type PortfolioMediaItem,
  type PortfolioContent,
  MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS,
  slugify,
  resolveProjectPresentationMode,
} from "../../lib/portfolio-content.shared";
import {
  getRawPortfolioContent,
  savePortfolioContent,
  cleanupUnreferencedPortfolioMedia,
} from "../../lib/portfolio-content.server";
import { RevisionConflictError, ValidationError } from "../../lib/site-content.server";
import { parseVideoUrl, type VideoOrientation } from "../../lib/video";
import { ResponsivePortfolioImage } from "../../components/public/ResponsivePortfolioImage";
import { listStoredProjectImages, type StoredProjectImage } from "../../lib/portfolio-project-files.server";
import styles from "./portfolio-edit.module.css";

export function meta() {
  return [
    { title: "Édition Projet | Administration Parallax" },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const csrfToken = session.get("csrfToken");
  const responseHeaders = createAdminHeaders();

  const { content } = getRawPortfolioContent();
  const project = content.projects.find((p) => p.id === params.id);

  if (!project) {
    throw new Response("Projet introuvable", { status: 404, headers: responseHeaders });
  }

  return Response.json(
    {
      project,
      categories: content.categories || [],
      contentRevision: content.revision,
      media: content.media,
      storedImages: listStoredProjectImages(content, project.id),
      csrfToken,
    },
    { headers: responseHeaders }
  );
}

const ALLOWED_PROJECT_FIELDS = [
  "csrfToken",
  "revision",
  "titleFr",
  "titleEn",
  "slugFr",
  "slugEn",
  "category",
  "summaryFr",
  "summaryEn",
  "descriptionFr",
  "descriptionEn",
  "seoTitleFr",
  "seoTitleEn",
  "seoDescFr",
  "seoDescEn",
  "coverAltFr",
  "coverAltEn",
  "showcase",
  "side",
  "presentationMode",
  "aspectRatio",
  "status",
  "coverImageId",
  "videoCoverImageId",
  "videoUrl",
  "videoTitleFr",
  "videoTitleEn",
  "videoOrientation",
  "additionalVideos",
  "galleryImageIds",
  "galleryAlt",
] as const;

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "POST", ...createAdminHeaders() },
    });
  }

  const session = await requireValidAdminSession(request);

  if (!validateOrigin(request)) {
    return Response.json({ error: "Origine non autorisée." }, { status: 403, headers: createAdminHeaders() });
  }

  let formData: URLSearchParams;
  try {
    formData = await readStrictFormUrlEncoded(request, 500 * 1024, ALLOWED_PROJECT_FIELDS);
  } catch (err) {
    if (err instanceof ActionSecurityError) {
      const headers = createAdminHeaders();
      if (err.status === 405) headers.set("Allow", "POST");
      return Response.json({ error: err.message }, { status: err.status, headers });
    }
    return Response.json({ error: "Bad Request" }, { status: 400, headers: createAdminHeaders() });
  }

  const csrfToken = formData.get("csrfToken");
  const sessionCsrf = session.get("csrfToken");

  if (!csrfToken || !sessionCsrf || !constantTimeEqual(String(csrfToken), sessionCsrf)) {
    return Response.json({ error: "Jeton CSRF invalide ou expiré." }, { status: 403, headers: createAdminHeaders() });
  }

  const expectedRevision = String(formData.get("revision") || "");
  const { content } = getRawPortfolioContent();

  const projectIndex = content.projects.findIndex((p) => p.id === params.id);
  if (projectIndex === -1) {
    return Response.json({ error: "Projet introuvable." }, { status: 404, headers: createAdminHeaders() });
  }

  const nextContent: PortfolioContent = JSON.parse(JSON.stringify(content));
  const proj = nextContent.projects[projectIndex];

  // Extract form fields
  const titleFr = String(formData.get("titleFr") || "").trim();
  const titleEn = String(formData.get("titleEn") || "").trim();
  const slugFr = slugify(String(formData.get("slugFr") || ""));
  const slugEn = slugify(String(formData.get("slugEn") || ""));
  const category = String(formData.get("category") || "documentary") as PortfolioCategory;
  const summaryFr = String(formData.get("summaryFr") || "").trim();
  const summaryEn = String(formData.get("summaryEn") || "").trim();
  const descParagraphsFr = String(formData.get("descriptionFr") || "").trim();
  const descParagraphsEn = String(formData.get("descriptionEn") || "").trim();
  const seoTitleFr = String(formData.get("seoTitleFr") || "").trim();
  const seoTitleEn = String(formData.get("seoTitleEn") || "").trim();
  const seoDescFr = String(formData.get("seoDescFr") || "").trim();
  const seoDescEn = String(formData.get("seoDescEn") || "").trim();
  const coverAltFr = String(formData.get("coverAltFr") || "").trim();
  const coverAltEn = String(formData.get("coverAltEn") || "").trim();
  const showcase = formData.get("showcase") === "true";
  const side = String(formData.get("side") || "auto") as "auto" | "left" | "right";
  const status = String(formData.get("status") || "draft") as "draft" | "published";
  const coverImageId = formData.get("coverImageId") ? String(formData.get("coverImageId")) : null;
  const videoCoverImageId = formData.get("videoCoverImageId") ? String(formData.get("videoCoverImageId")) : null;
  const rawVideoUrl = String(formData.get("videoUrl") || "").trim();
  const rawOrientation = formData.get("videoOrientation");
  if (rawOrientation !== null && rawOrientation !== "auto" && rawOrientation !== "portrait" && rawOrientation !== "landscape") {
    return Response.json({ error: "Format vidéo invalide." }, { status: 422, headers: createAdminHeaders() });
  }

  // Strict server-side validation of galleryImageIds
  const rawGids = formData.get("galleryImageIds");
  let galleryImageIds: string[] = [];
  if (rawGids !== null && rawGids !== "") {
    try {
      galleryImageIds = JSON.parse(String(rawGids));
    } catch {
      return Response.json(
        { error: "Format JSON invalide pour la liste des photos de la galerie." },
        { status: 422, headers: createAdminHeaders() }
      );
    }
  }

  if (!Array.isArray(galleryImageIds)) {
    return Response.json(
      { error: "La liste des photos de la galerie doit être un tableau." },
      { status: 422, headers: createAdminHeaders() }
    );
  }

  if (galleryImageIds.length > MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS) {
    return Response.json(
      { error: `Un projet ne peut pas comporter plus de ${MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS} photos dans sa galerie.` },
      { status: 422, headers: createAdminHeaders() }
    );
  }

  for (const id of galleryImageIds) {
    if (typeof id !== "string" || !id.trim()) {
      return Response.json(
        { error: "Chaque identifiant de photo de la galerie doit être une chaîne non vide." },
        { status: 422, headers: createAdminHeaders() }
      );
    }
  }

  const uniqueGids = new Set(galleryImageIds);
  if (uniqueGids.size !== galleryImageIds.length) {
    return Response.json(
      { error: "La galerie ne doit pas comporter de doublons d'images." },
      { status: 422, headers: createAdminHeaders() }
    );
  }

  for (const gid of galleryImageIds) {
    const mediaItem = nextContent.media[gid];
    if (!mediaItem || mediaItem.ownerType !== "project" || mediaItem.ownerId !== proj.id) {
      return Response.json(
        { error: `L'image "${gid}" n'appartient pas à ce projet ou est introuvable.` },
        { status: 422, headers: createAdminHeaders() }
      );
    }
  }

  // Parse and validate galleryAlt if provided
  let galleryAlt: Record<string, { fr: string; en: string }> | undefined = proj.galleryAlt;
  const rawGalleryAlt = formData.get("galleryAlt");
  if (rawGalleryAlt) {
    try {
      const parsedAlt = JSON.parse(String(rawGalleryAlt));
      if (parsedAlt && typeof parsedAlt === "object" && !Array.isArray(parsedAlt)) {
        galleryAlt = parsedAlt;
      }
    } catch {
      return Response.json(
        { error: "Format JSON invalide pour les textes alternatifs de la galerie." },
        { status: 422, headers: createAdminHeaders() }
      );
    }
  }

  // Parse video if present
  let videoObj: PortfolioProject["video"] = null;
  if (rawVideoUrl) {
    const parsed = parseVideoUrl(rawVideoUrl);
    if (!parsed) {
      return Response.json(
        { error: "L'URL vidéo doit être un lien HTTPS valide YouTube ou Vimeo." },
        { status: 422, headers: createAdminHeaders() }
      );
    }
    const orientation = rawOrientation === null && proj.video?.videoId === parsed.videoId && proj.video.provider === parsed.provider
      ? proj.video.orientation
      : rawOrientation === "portrait" || rawOrientation === "landscape" ? rawOrientation : undefined;
    videoObj = {
      provider: parsed.provider,
      videoId: parsed.videoId,
      url: rawVideoUrl,
      coverImageId: videoCoverImageId,
      ...(orientation ? { orientation } : {}),
      ...(formData.has("videoTitleFr") || formData.has("videoTitleEn")
        ? { title: { fr: String(formData.get("videoTitleFr") || "").trim(), en: String(formData.get("videoTitleEn") || "").trim() } }
        : proj.video?.title ? { title: proj.video.title } : {}),
    };
  }

  // The new editor submits all additional entries. Older forms preserve existing ones.
  let additionalVideos = proj.additionalVideos || [];
  const rawAdditionalVideos = formData.get("additionalVideos");
  if (rawAdditionalVideos !== null) {
    let submitted: unknown;
    try {
      submitted = JSON.parse(rawAdditionalVideos);
    } catch {
      return Response.json({ error: "Liste des vidéos supplémentaires invalide." }, { status: 422, headers: createAdminHeaders() });
    }
    if (!Array.isArray(submitted)) {
      return Response.json({ error: "Les vidéos supplémentaires doivent être une liste." }, { status: 422, headers: createAdminHeaders() });
    }
    additionalVideos = [];
    for (const [index, value] of submitted.entries()) {
      const url = value && typeof value === "object" && typeof value.url === "string" ? value.url.trim() : "";
      const parsed = parseVideoUrl(url);
      if (!parsed) {
        return Response.json(
          { error: `La vidéo supplémentaire ${index + 1} doit être un lien HTTPS valide YouTube ou Vimeo.` },
          { status: 422, headers: createAdminHeaders() }
        );
      }
      const previousVideo = proj.additionalVideos?.find((video) => video.provider === parsed.provider && video.videoId === parsed.videoId);
      additionalVideos.push({
        ...parsed, url,
        ...(value.coverImageId !== undefined ? { coverImageId: value.coverImageId } : {}),
        title: value.title !== undefined ? value.title : previousVideo?.title,
        orientation: value.orientation === "auto" ? undefined : value.orientation !== undefined ? value.orientation : previousVideo?.orientation,
      });
    }
  }
  // If the main URL is removed, promote the next entry rather than losing its videos.
  if (!videoObj && additionalVideos.length > 0) {
    const [promoted, ...remaining] = additionalVideos;
    videoObj = { ...promoted, coverImageId: promoted.coverImageId || videoCoverImageId };
    additionalVideos = remaining;
  }

  // Build description blocks
  const frParagraphs = descParagraphsFr.split("\n\n").map((p) => p.trim()).filter(Boolean);
  const enParagraphs = descParagraphsEn.split("\n\n").map((p) => p.trim()).filter(Boolean);
  const maxBlocks = Math.max(frParagraphs.length, enParagraphs.length, 1);

  const descriptionBlocks: PortfolioProject["description"] = [];
  for (let i = 0; i < maxBlocks; i++) {
    descriptionBlocks.push({
      type: "paragraph",
      text: {
        fr: frParagraphs[i] || "",
        en: enParagraphs[i] || "",
      },
    });
  }

  // Update project in memory
  proj.title = { fr: titleFr || "Sans titre", en: titleEn || "Untitled" };
  proj.slugFr = slugFr || `projet-${Date.now().toString(36)}`;
  proj.slugEn = slugEn || `project-${Date.now().toString(36)}`;
  const validCategory = nextContent.categories?.find((c) => c.id === category);
  if (!validCategory) {
    return Response.json(
      { error: "La rubrique sélectionnée est invalide ou n'existe plus." },
      { status: 422, headers: createAdminHeaders() }
    );
  }
  if (proj.category !== category) {
    const newCatProjects = nextContent.projects.filter(
      (p: PortfolioProject) => p.category === category && p.id !== proj.id
    );
    const maxOrder = newCatProjects.reduce(
      (max: number, p: PortfolioProject) => (p.order > max ? p.order : max),
      -1
    );
    proj.order = maxOrder + 1;
    proj.category = category;
  }
  proj.summary = { fr: summaryFr, en: summaryEn };
  proj.description = descriptionBlocks;
  proj.seo = {
    title: { fr: seoTitleFr || proj.title.fr, en: seoTitleEn || proj.title.en },
    description: { fr: seoDescFr || proj.summary.fr, en: seoDescEn || proj.summary.en },
  };
  proj.coverImageId = coverImageId;
  proj.coverAlt = { fr: coverAltFr || proj.title.fr, en: coverAltEn || proj.title.en };
  proj.galleryImageIds = galleryImageIds;
  proj.galleryAlt = galleryAlt && Object.fromEntries(Object.entries(galleryAlt).filter(([id]) => galleryImageIds.includes(id)));
  proj.video = videoObj;
  if (rawAdditionalVideos !== null || proj.additionalVideos) proj.additionalVideos = additionalVideos;
  if (rawAdditionalVideos !== null) delete proj.draftAdditionalVideoCoverImageIds;
  proj.draftVideoCoverImageId = videoObj?.coverImageId || videoCoverImageId;
  const presentationMode = (String(formData.get("presentationMode") || "photo") as "photo" | "video");
  const ALLOWED_ASPECT_RATIOS = ["3:2", "4:5", "16:9", "1:1"] as const;
  type AllowedAspectRatio = (typeof ALLOWED_ASPECT_RATIOS)[number];

  const submittedAspectRatio = formData.get("aspectRatio");
  let aspectRatio: AllowedAspectRatio;
  if (submittedAspectRatio && ALLOWED_ASPECT_RATIOS.includes(submittedAspectRatio as AllowedAspectRatio)) {
    aspectRatio = submittedAspectRatio as AllowedAspectRatio;
  } else {
    aspectRatio = (proj.aspectRatio && ALLOWED_ASPECT_RATIOS.includes(proj.aspectRatio as AllowedAspectRatio))
      ? (proj.aspectRatio as AllowedAspectRatio)
      : "3:2";
  }

  // Pre-validate publication constraints before mutating
  if (status === "published") {
    if (presentationMode === "video") {
      if (!videoObj) {
        return Response.json(
          { error: "Un projet publié en mode Vidéo doit comporter une URL vidéo valide (YouTube ou Vimeo)." },
          { status: 422, headers: createAdminHeaders() }
        );
      }
      if (!videoObj?.coverImageId && !coverImageId) {
        return Response.json(
          { error: "Un projet publié en mode Vidéo doit posséder une affiche vidéo ou une image de couverture." },
          { status: 422, headers: createAdminHeaders() }
        );
      }
    } else {
      if (!coverImageId) {
        return Response.json(
          { error: "Un projet publié en mode Photo doit posséder une image de couverture." },
          { status: 422, headers: createAdminHeaders() }
        );
      }
    }
  }

  proj.presentationMode = presentationMode;
  proj.aspectRatio = aspectRatio;
  proj.showcase = showcase;
  proj.side = side;
  proj.status = status;
  proj.updatedAt = Date.now();

  try {
    const saveResult = await savePortfolioContent(nextContent, expectedRevision);
    const savedProject = saveResult.content.projects.find((project) => project.id === proj.id)!;
    void cleanupUnreferencedPortfolioMedia().catch(() => undefined);

    return Response.json(
      {
        success: "Projet enregistré avec succès !",
        newRevision: saveResult.newRevision,
        video: savedProject.video,
        additionalVideos: savedProject.additionalVideos || [],
      },
      { headers: createAdminHeaders() }
    );
  } catch (err) {
    if (err instanceof RevisionConflictError) {
      return Response.json(
        {
          error: "Conflit de révision : ce projet a été modifié par ailleurs. Veuillez recharger la page.",
          currentRevision: content.revision,
        },
        { status: 409, headers: createAdminHeaders() }
      );
    }
    if (err instanceof ValidationError) {
      return Response.json({ error: err.message }, { status: 422, headers: createAdminHeaders() });
    }
    return Response.json(
      { error: "Une erreur inattendue est survenue lors de l'enregistrement." },
      { status: 500, headers: createAdminHeaders() }
    );
  }
}

interface LoaderData {
  project: PortfolioProject;
  categories: PortfolioCategoryItem[];
  contentRevision: string;
  media: Record<string, PortfolioMediaItem>;
  storedImages: StoredProjectImage[];
  csrfToken: string;
}

function VideoOrientationField({ id, name, value, label, onChange }: {
  id: string;
  name?: string;
  value: VideoOrientation | undefined;
  label: string;
  onChange: (orientation: VideoOrientation | undefined) => void;
}) {
  return (
    <>
      <label className={styles.label} htmlFor={id}>{label}</label>
      <select id={id} name={name} className={styles.input} value={value ?? "auto"} onChange={(event) => {
        const selected = event.target.value;
        onChange(selected === "portrait" || selected === "landscape" ? selected : undefined);
      }}>
        <option value="auto">Automatique (vertical pour les liens YouTube Shorts)</option>
        <option value="portrait">Vertical (9:16)</option>
        <option value="landscape">Horizontal (16:9)</option>
      </select>
    </>
  );
}

export default function AdminPortfolioEditPage() {
  const { project, categories = [], contentRevision, media, storedImages: initialStoredImages, csrfToken } = useLoaderData<LoaderData>();
  const actionData = useActionData<{ error?: string; success?: string; newRevision?: string; video?: PortfolioVideo | null; additionalVideos?: PortfolioVideo[] }>();
  const navigation = useNavigation();
  const isSaving = navigation.state === "submitting";

  const [activeLang, setActiveLang] = useState<"fr" | "en">("fr");
  const [currentRevision, setCurrentRevision] = useState(contentRevision);
  const revisionRef = useRef(contentRevision);

  const updateRevision = (rev: string) => {
    revisionRef.current = rev;
    setCurrentRevision(rev);
  };

  // Synchronize revision only when new actionData arrives (never during render)
  const lastActionRef = useRef<unknown>(null);
  useEffect(() => {
    if (actionData && actionData !== lastActionRef.current) {
      lastActionRef.current = actionData;
      if (actionData.newRevision) {
        updateRevision(actionData.newRevision);
        if (actionData.success) {
          setVideoUrl(actionData.video?.url || "");
          setVideoOrientation(actionData.video?.orientation);
          setVideoTitle(actionData.video?.title || { fr: "", en: "" });
          setVideoCoverImageId(actionData.video?.coverImageId || null);
          setAdditionalVideos((actionData.additionalVideos || []).map((video, index) => ({ ...video, key: `existing-video-${index}` })));
        }
      }
    }
  }, [actionData]);

  // Form states initialized from project to preserve unsaved user input across uploads
  const [titleFr, setTitleFr] = useState(project.title.fr);
  const [titleEn, setTitleEn] = useState(project.title.en);
  const [slugFr, setSlugFr] = useState(project.slugFr);
  const [slugEn, setSlugEn] = useState(project.slugEn);
  const [summaryFr, setSummaryFr] = useState(project.summary.fr);
  const [summaryEn, setSummaryEn] = useState(project.summary.en);
  const [descriptionFr, setDescriptionFr] = useState(
    project.description.map((b) => b.text.fr).filter(Boolean).join("\n\n")
  );
  const [descriptionEn, setDescriptionEn] = useState(
    project.description.map((b) => b.text.en).filter(Boolean).join("\n\n")
  );
  const [seoTitleFr, setSeoTitleFr] = useState(project.seo.title.fr);
  const [seoTitleEn, setSeoTitleEn] = useState(project.seo.title.en);
  const [seoDescFr, setSeoDescFr] = useState(project.seo.description.fr);
  const [seoDescEn, setSeoDescEn] = useState(project.seo.description.en);
  const [coverAltFr, setCoverAltFr] = useState(project.coverAlt.fr);
  const [coverAltEn, setCoverAltEn] = useState(project.coverAlt.en);
  const [category, setCategory] = useState(project.category);
  const [showcase, setShowcase] = useState(project.showcase);
  const [side, setSide] = useState(project.side);
  const [presentationMode, setPresentationMode] = useState<"photo" | "video">(
    resolveProjectPresentationMode(project)
  );
  const [aspectRatio, setAspectRatio] = useState<"3:2" | "4:5" | "16:9" | "1:1">(
    project.aspectRatio || "3:2"
  );
  const [status, setStatus] = useState(project.status);
  const [videoUrl, setVideoUrl] = useState(project.video?.url || "");
  const [videoOrientation, setVideoOrientation] = useState(project.video?.orientation);
  const [videoTitle, setVideoTitle] = useState(project.video?.title || { fr: "", en: "" });
  const [additionalVideos, setAdditionalVideos] = useState(() =>
    (project.additionalVideos || []).map((video, index) => ({ ...video, key: `existing-video-${index}` }))
  );

  const activeCategory = categories.find((c) => c.id === category);
  const catSlugFr = activeCategory?.slugFr || (category === "documentary" ? "documentaire" : category === "advertising" ? "publicite" : category);
  const catSlugEn = activeCategory?.slugEn || category;

  // Media states
  const [coverImageId, setCoverImageId] = useState<string | null>(project.coverImageId);
  const [videoCoverImageId, setVideoCoverImageId] = useState<string | null>(
    project.video?.coverImageId || project.draftVideoCoverImageId || null
  );
  const [galleryImageIds, setGalleryImageIds] = useState<string[]>(project.galleryImageIds || []);
  const [galleryAlt] = useState<Record<string, { fr: string; en: string }>>(project.galleryAlt || {});
  const [mediaRegistry, setMediaRegistry] = useState(media);
  const [storedImages, setStoredImages] = useState<StoredProjectImage[]>(initialStoredImages || []);
  const [showAllStoredImages, setShowAllStoredImages] = useState(false);
  const [isChangingImage, setIsChangingImage] = useState(false);
  useEffect(() => { if (initialStoredImages) setStoredImages(initialStoredImages); }, [initialStoredImages]);

  // Upload status states
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [isUploadingVideoCover, setIsUploadingVideoCover] = useState(false);
  const [uploadingAdditionalKey, setUploadingAdditionalKey] = useState<string | null>(null);
  const [isUploadingGallery, setIsUploadingGallery] = useState(false);
  const [galleryUploadProgress, setGalleryUploadProgress] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const coverInputRef = useRef<HTMLInputElement>(null);
  const videoCoverInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const additionalCoverInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const isUploadingAny = isUploadingCover || isUploadingVideoCover || isUploadingGallery || Boolean(uploadingAdditionalKey) || isChangingImage;

  const projectImagesUrl = `/api/admin/portfolio/${project.id}/images`;

  // Upload single image helper with dynamic revision tracking
  async function uploadImageFile(
    file: File,
    mediaSlot: "cover" | "video_cover" | "gallery",
    targetRevision?: string,
    videoTarget?: "additional"
  ): Promise<{ imageId: string; newRevision: string }> {
    const formData = new FormData();
    formData.append("file", file);

    const revToUse = targetRevision ?? revisionRef.current;

    const res = await fetch("/api/admin/portfolio-upload", {
      method: "POST",
      headers: {
        "x-csrf-token": csrfToken,
        "x-portfolio-owner-type": "project",
        "x-portfolio-owner-id": project.id,
        "x-portfolio-media-slot": mediaSlot,
        "x-portfolio-revision": revToUse,
        ...(videoTarget ? { "x-portfolio-video-target": videoTarget } : {}),
      },
      body: formData,
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Échec du téléversement");
    }

    updateRevision(data.newRevision);
    setMediaRegistry((prev) => ({ ...prev, [data.imageId]: data.metadata }));
    if (Array.isArray(data.storedImages)) setStoredImages(data.storedImages);
    return { imageId: data.imageId as string, newRevision: data.newRevision as string };
  }

  async function handleCoverChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || isUploadingAny || isSaving) return;

    setIsUploadingCover(true);
    setUploadError(null);
    try {
      const result = await uploadImageFile(file, "cover");
      setCoverImageId(result.imageId);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsUploadingCover(false);
      if (coverInputRef.current) coverInputRef.current.value = "";
    }
  }

  async function handleVideoCoverChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || isUploadingAny || isSaving) return;

    setIsUploadingVideoCover(true);
    setUploadError(null);
    try {
      const result = await uploadImageFile(file, "video_cover");
      setVideoCoverImageId(result.imageId);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsUploadingVideoCover(false);
      if (videoCoverInputRef.current) videoCoverInputRef.current.value = "";
    }
  }

  async function handleAdditionalVideoCoverChange(event: React.ChangeEvent<HTMLInputElement>, key: string) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || isUploadingAny || isSaving) return;
    setUploadingAdditionalKey(key);
    setUploadError(null);
    try {
      const result = await uploadImageFile(file, "video_cover", undefined, "additional");
      setAdditionalVideos((current) => current.map((video) =>
        video.key === key ? { ...video, coverImageId: result.imageId } : video
      ));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error));
    } finally {
      setUploadingAdditionalKey(null);
      input.value = "";
    }
  }

  async function handleGalleryFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || isUploadingAny || isSaving) return;

    const MAX_GALLERY_FILES = MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS;
    if (
      files.length > MAX_GALLERY_FILES ||
      galleryImageIds.length + files.length > MAX_GALLERY_FILES
    ) {
      setUploadError(`Un projet ne peut pas comporter plus de ${MAX_GALLERY_FILES} photos dans sa galerie.`);
      if (galleryInputRef.current) galleryInputRef.current.value = "";
      return;
    }

    setIsUploadingGallery(true);
    setUploadError(null);

    let runningRevision = revisionRef.current;
    let succeededCount = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setGalleryUploadProgress(`Téléversement de l'image ${i + 1}/${files.length}...`);
      try {
        const result = await uploadImageFile(file, "gallery", runningRevision);
        runningRevision = result.newRevision;
        succeededCount++;
        // Apply immediately to local gallery as each image succeeds
        setGalleryImageIds((prev) => [...prev, result.imageId]);
      } catch (err) {
        setUploadError(
          `Erreur lors du téléversement du fichier ${file.name} (${i + 1}/${files.length}) : ${
            err instanceof Error ? err.message : String(err)
          }. Les ${succeededCount} image(s) précédente(s) ont été conservées.`
        );
        break;
      }
    }

    setIsUploadingGallery(false);
    setGalleryUploadProgress(null);
    if (galleryInputRef.current) galleryInputRef.current.value = "";
  }

  async function changeProjectImage(intent: "remove" | "delete", imageId: string, slot?: StoredProjectImage["slot"]) {
    if (isUploadingAny || isSaving) return;
    setIsChangingImage(true);
    setUploadError(null);
    try {
      const response = await fetch(projectImagesUrl, {
        method: "POST",
        body: new URLSearchParams({ csrfToken, revision: revisionRef.current, intent, imageId, ...(slot ? { slot, confirmed: "yes" } : {}) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Impossible de modifier l'image.");
      updateRevision(data.newRevision);
      setStoredImages(data.storedImages);
      if (intent === "remove") setGalleryImageIds(previous => previous.filter(id => id !== imageId));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error));
    } finally { setIsChangingImage(false); }
  }

  const unpublishedImages = storedImages.filter(image => !image.active);
  const visibleStoredImages = showAllStoredImages ? storedImages : unpublishedImages;

  function moveGalleryImage(index: number, direction: "up" | "down") {
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= galleryImageIds.length) return;
    const next = [...galleryImageIds];
    const temp = next[index];
    next[index] = next[target];
    next[target] = temp;
    setGalleryImageIds(next);
  }

  return (
    <div className={styles.container}>
      <Link to="/admin/portfolio" className={styles.backLink}>
        ← Retour aux projets
      </Link>

      <div className={styles.header}>
        <div>
          <h1 className={styles.title}>Édition : {titleFr || "Sans titre"}</h1>
          <span className={styles.projectIdTag}>ID : {project.id}</span>
        </div>

        <div>
          <span className={status === "published" ? styles.statusBadgePublished : styles.statusBadgeDraft}>
            {status === "published" ? "Publié" : "Brouillon"}
          </span>
        </div>
      </div>

      {actionData?.success && (
        <div className={styles.alertSuccess} role="status">
          {actionData.success}
        </div>
      )}

      {(actionData?.error || uploadError) && (
        <div className={styles.alertError} role="alert">
          {actionData?.error || uploadError}
        </div>
      )}

      <Form method="post">
        <input type="hidden" name="csrfToken" value={csrfToken} />
        <input type="hidden" name="revision" value={currentRevision} />
        <input type="hidden" name="coverImageId" value={coverImageId || ""} />
        <input type="hidden" name="videoCoverImageId" value={videoCoverImageId || ""} />
        <input type="hidden" name="galleryImageIds" value={JSON.stringify(galleryImageIds)} />
        <input type="hidden" name="videoTitleFr" value={videoTitle.fr} />
        <input type="hidden" name="videoTitleEn" value={videoTitle.en} />
        <input type="hidden" name="additionalVideos" value={JSON.stringify(additionalVideos.map(({ url, coverImageId, title, orientation }) => ({
          url, coverImageId, title, orientation: orientation ?? "auto",
        })))} />
        <input type="hidden" name="galleryAlt" value={JSON.stringify(galleryAlt)} />

        <div className={styles.formGrid}>
          {/* Main Left Column */}
          <div>
            {/* Language toggle for editorial fields */}
            <div className={styles.langTabs}>
              <button
                type="button"
                className={`${styles.langTab} ${activeLang === "fr" ? styles.langTabActive : ""}`}
                onClick={() => setActiveLang("fr")}
              >
                Français (FR)
              </button>
              <button
                type="button"
                className={`${styles.langTab} ${activeLang === "en" ? styles.langTabActive : ""}`}
                onClick={() => setActiveLang("en")}
              >
                English (EN)
              </button>
            </div>

            {/* General Information Card */}
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Informations générales</h2>

              <div className={`${styles.formGroup} ${activeLang === "fr" ? styles.tabContentVisible : styles.tabContentHidden}`}>
                <label className={styles.label} htmlFor="titleFr">
                  Titre du projet (FR) *
                </label>
                <input
                  id="titleFr"
                  name="titleFr"
                  type="text"
                  required
                  value={titleFr}
                  onChange={(e) => setTitleFr(e.target.value)}
                  className={styles.input}
                />
              </div>

              <div className={`${styles.formGroup} ${activeLang === "en" ? styles.tabContentVisible : styles.tabContentHidden}`}>
                <label className={styles.label} htmlFor="titleEn">
                  Project Title (EN) *
                </label>
                <input
                  id="titleEn"
                  name="titleEn"
                  type="text"
                  required
                  value={titleEn}
                  onChange={(e) => setTitleEn(e.target.value)}
                  className={styles.input}
                />
              </div>

              <div className={styles.twoCol}>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="slugFr">
                    Slug d'URL (FR)
                  </label>
                  <input
                    id="slugFr"
                    name="slugFr"
                    type="text"
                    required
                    value={slugFr}
                    onChange={(e) => setSlugFr(slugify(e.target.value))}
                    className={styles.input}
                  />
                  <div className={styles.helperText}>
                    Accessible sous : /fr/projets/{catSlugFr}/{slugFr}
                  </div>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="slugEn">
                    URL Slug (EN)
                  </label>
                  <input
                    id="slugEn"
                    name="slugEn"
                    type="text"
                    required
                    value={slugEn}
                    onChange={(e) => setSlugEn(slugify(e.target.value))}
                    className={styles.input}
                  />
                  <div className={styles.helperText}>
                    Accessible under: /en/projects/{catSlugEn}/{slugEn}
                  </div>
                </div>
              </div>

              <div className={`${styles.formGroup} ${activeLang === "fr" ? styles.tabContentVisible : styles.tabContentHidden}`}>
                <label className={styles.label} htmlFor="summaryFr">
                  Résumé court (FR) *
                </label>
                <textarea
                  id="summaryFr"
                  name="summaryFr"
                  required
                  value={summaryFr}
                  onChange={(e) => setSummaryFr(e.target.value)}
                  className={styles.textarea}
                  rows={3}
                />
              </div>

              <div className={`${styles.formGroup} ${activeLang === "en" ? styles.tabContentVisible : styles.tabContentHidden}`}>
                <label className={styles.label} htmlFor="summaryEn">
                  Short Summary (EN) *
                </label>
                <textarea
                  id="summaryEn"
                  name="summaryEn"
                  required
                  value={summaryEn}
                  onChange={(e) => setSummaryEn(e.target.value)}
                  className={styles.textarea}
                  rows={3}
                />
              </div>

              <div className={`${styles.formGroup} ${activeLang === "fr" ? styles.tabContentVisible : styles.tabContentHidden}`}>
                <label className={styles.label} htmlFor="descriptionFr">
                  Contenu détaillé (FR) : séparez les paragraphes par un saut de ligne
                </label>
                <textarea
                  id="descriptionFr"
                  name="descriptionFr"
                  value={descriptionFr}
                  onChange={(e) => setDescriptionFr(e.target.value)}
                  className={styles.textarea}
                  rows={6}
                />
              </div>

              <div className={`${styles.formGroup} ${activeLang === "en" ? styles.tabContentVisible : styles.tabContentHidden}`}>
                <label className={styles.label} htmlFor="descriptionEn">
                  Detailed Content (EN): Separate paragraphs with blank lines
                </label>
                <textarea
                  id="descriptionEn"
                  name="descriptionEn"
                  value={descriptionEn}
                  onChange={(e) => setDescriptionEn(e.target.value)}
                  className={styles.textarea}
                  rows={6}
                />
              </div>
            </div>

            {/* Media & Photos Card */}
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Médias & Photographies</h2>

              {/* Cover image uploader */}
              <div className={styles.formGroup}>
                <label className={styles.label}>Image principale / Couverture *</label>
                <div className={styles.uploaderBox}>
                  {coverImageId ? (
                    <div>
                      <div className={styles.previewImageWrap}>
                        <ResponsivePortfolioImage
                          imageId={coverImageId}
                          ownerType="project"
                          ownerId={project.id}
                          mediaSlot="cover"
                          mediaMetadata={mediaRegistry[coverImageId]}
                          alt="Aperçu couverture"
                          isAdminPreview
                        />
                      </div>
                      <div className={styles.uploadActions}>
                        <button
                          type="button"
                          className={styles.uploadBtn}
                          onClick={() => coverInputRef.current?.click()}
                          disabled={isUploadingAny || isSaving}
                        >
                          {isUploadingCover ? "Téléversement..." : "Remplacer l'image"}
                        </button>
                        <button
                          type="button"
                          className={styles.removeBtn}
                          onClick={() => setCoverImageId(null)}
                        >
                          Supprimer
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <p className={styles.metaSub}>
                        Aucune image de couverture sélectionnée.
                      </p>
                      <button
                        type="button"
                        className={styles.uploadBtn}
                        onClick={() => coverInputRef.current?.click()}
                        disabled={isUploadingAny || isSaving}
                      >
                        {isUploadingCover ? "Téléversement en cours..." : "Choisir une image"}
                      </button>
                    </div>
                  )}
                  <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className={styles.hiddenFileInput}
                    onChange={handleCoverChange}
                  />
                </div>
              </div>

              {/* Cover Alt text */}
              <div className={styles.twoCol}>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="coverAltFr">
                    Texte alternatif (Alt FR)
                  </label>
                  <input
                    id="coverAltFr"
                    name="coverAltFr"
                    type="text"
                    value={coverAltFr}
                    onChange={(e) => setCoverAltFr(e.target.value)}
                    className={styles.input}
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="coverAltEn">
                    Alternative text (Alt EN)
                  </label>
                  <input
                    id="coverAltEn"
                    name="coverAltEn"
                    type="text"
                    value={coverAltEn}
                    onChange={(e) => setCoverAltEn(e.target.value)}
                    className={styles.input}
                  />
                </div>
              </div>

              {/* Project photo gallery */}
              <div className={`${styles.formGroup} ${styles.formGroupMargin}`}>
                <label className={styles.label}>
                  Galerie photos ({galleryImageIds.length} image{galleryImageIds.length > 1 ? "s" : ""})
                </label>
                <div className={styles.uploaderBox}>
                  <p className={styles.metaSubSm}>
                    Ajoutez jusqu'à {MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS} photos à la galerie. Elles seront importées séquentiellement.
                  </p>
                  <button
                    type="button"
                    className={styles.uploadBtn}
                    onClick={() => galleryInputRef.current?.click()}
                    disabled={isUploadingAny || isSaving || galleryImageIds.length >= MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS}
                  >
                    {galleryImageIds.length >= MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS
                      ? `Limite de ${MAX_PORTFOLIO_PROJECT_GALLERY_PHOTOS} photos atteinte`
                      : isUploadingGallery
                      ? galleryUploadProgress || "Téléversement..."
                      : "+ Ajouter des photos"}
                  </button>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    className={styles.hiddenFileInput}
                    onChange={handleGalleryFiles}
                  />

                  {galleryImageIds.length > 0 && (
                    <div className={styles.galleryGrid}>
                      {galleryImageIds.map((gid, gIdx) => {
                        const isAlsoCover = gid === coverImageId;
                        return (
                          <div key={gid} className={styles.galleryCard}>
                            <div className={styles.galleryThumbWrapper}>
                              <ResponsivePortfolioImage
                                imageId={gid}
                                ownerType="project"
                                ownerId={project.id}
                                mediaSlot="gallery"
                                mediaMetadata={mediaRegistry[gid]}
                                alt={`Photo de galerie ${gIdx + 1}`}
                                isAdminPreview
                              />
                              <span className={styles.galleryOrderBadge} aria-hidden="true">
                                {gIdx + 1}
                              </span>
                              {isAlsoCover && (
                                <span
                                  className={styles.galleryCoverBadge}
                                  title="Cette photo sert aussi de couverture principale"
                                >
                                  Couverture
                                </span>
                              )}
                            </div>

                            <div className={styles.galleryActionsBar}>
                              <div className={styles.reorderBtnGroup}>
                                <button
                                  type="button"
                                  disabled={gIdx === 0}
                                  className={styles.reorderBtn}
                                  onClick={() => moveGalleryImage(gIdx, "up")}
                                  aria-label={`Déplacer la photo ${gIdx + 1} vers la gauche`}
                                  title="Déplacer vers la gauche"
                                >
                                  ←
                                </button>
                                <button
                                  type="button"
                                  disabled={gIdx === galleryImageIds.length - 1}
                                  className={styles.reorderBtn}
                                  onClick={() => moveGalleryImage(gIdx, "down")}
                                  aria-label={`Déplacer la photo ${gIdx + 1} vers la droite`}
                                  title="Déplacer vers la droite"
                                >
                                  →
                                </button>
                              </div>

                              <button
                                type="button"
                                className={styles.removeBtnText}
                                onClick={() => void changeProjectImage("remove", gid)}
                                disabled={isUploadingAny || isSaving}
                                aria-label={`Retirer la photo ${gIdx + 1} de la galerie`}
                              >
                                Retirer
                              </button>
                            </div>

                            {isAlsoCover && (
                              <p className={styles.galleryCoverNotice}>
                                Image également couverture. Le retrait de la galerie préserve la couverture.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className={styles.storedImages}>
                  <h3 className={styles.label}>Fichiers sur le Mac mini ({storedImages.length})</h3>
                  <p className={styles.metaSubSm}>Le retrait de la galerie libère immédiatement une place. Les fichiers inutilisés encore stockés peuvent être supprimés définitivement ici.</p>
                  <label className={styles.storedFilter}><input type="checkbox" checked={showAllStoredImages} onChange={event => setShowAllStoredImages(event.target.checked)} /> Afficher aussi les images utilisées</label>
                  <p className={styles.metaSubSm}>{unpublishedImages.length} image(s) inutilisée(s)</p>
                  {visibleStoredImages.length === 0 ? <p className={styles.metaSubSm}>Aucun fichier à afficher.</p> : <div className={styles.galleryGrid}>
                    {visibleStoredImages.map(image => <div key={`${image.slot}/${image.id}`} className={styles.galleryCard}>
                      <div className={styles.galleryThumbWrapper}>
                        {image.variant && image.extension ? <img loading="lazy" src={`/admin/media/portfolio/project/${project.id}/${image.slot}/${image.id}/${image.variant}/${image.extension}?stored=1`} alt="Image stockée" /> : <p>Aperçu indisponible</p>}
                      </div>
                      <strong>{image.active ? "Utilisée" : "Non utilisée"}</strong>
                      <span className={styles.metaSubSm}>{image.slot === "gallery" ? "Galerie" : image.slot === "cover" ? "Couverture" : "Couverture vidéo"} · {(image.bytes / 1024 / 1024).toFixed(2)} Mo</span>
                      {!image.active && <button type="button" className={styles.removeBtnText} disabled={isUploadingAny || isSaving || galleryImageIds.includes(image.id) || coverImageId === image.id || videoCoverImageId === image.id || additionalVideos.some(video => video.coverImageId === image.id)} onClick={() => {
                        if (window.confirm("Supprimer définitivement les fichiers de cette image du Mac mini ? Elle ne sera plus disponible pour les anciennes versions du projet.")) void changeProjectImage("delete", image.id, image.slot);
                      }}>Supprimer définitivement</button>}
                    </div>)}
                  </div>}
                </div>
              </div>
            </div>

            {/* Video Card */}
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Vidéos du projet</h2>
              <p className={styles.helperText}>
                Ajoutez autant de liens YouTube ou Vimeo que nécessaire. La première vidéo est utilisée
                dans la carte du projet ; les suivantes apparaissent dans la fiche et la rubrique.
              </p>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="videoUrl">
                  Lien YouTube ou Vimeo
                </label>
                <input
                  id="videoUrl"
                  name="videoUrl"
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=... ou https://vimeo.com/..."
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  className={styles.input}
                />
                <div className={styles.helperText}>
                  La vidéo ne sera chargée qu'après consentement explicite du visiteur.
                </div>
              </div>

              <div className={styles.formGroup}>
                <VideoOrientationField id="videoOrientation" name="videoOrientation" value={videoOrientation}
                  onChange={setVideoOrientation} label="Format de la vidéo principale" />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="video-title">
                  Titre de la vidéo principale ({activeLang.toUpperCase()}) · facultatif
                </label>
                <input
                  id="video-title"
                  className={styles.input}
                  value={videoTitle[activeLang]}
                  maxLength={200}
                  onChange={(event) => setVideoTitle((current) => ({ ...current, [activeLang]: event.target.value }))}
                />
                <p className={styles.helperText}>Laissez vide pour ne pas afficher de titre.</p>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Image de couverture de la vidéo</label>
                <div className={styles.uploaderBox}>
                  {videoCoverImageId ? (
                    <div>
                      <div className={styles.previewImageWrap}>
                        <ResponsivePortfolioImage
                          imageId={videoCoverImageId}
                          ownerType="project"
                          ownerId={project.id}
                          mediaSlot="video_cover"
                          mediaMetadata={mediaRegistry[videoCoverImageId]}
                          alt="Couverture vidéo"
                          isAdminPreview
                        />
                      </div>
                      <div className={styles.uploadActions}>
                        <button
                          type="button"
                          className={styles.uploadBtn}
                          onClick={() => videoCoverInputRef.current?.click()}
                          disabled={isUploadingAny || isSaving}
                        >
                          {isUploadingVideoCover ? "Téléversement..." : "Remplacer l'image"}
                        </button>
                        <button
                          type="button"
                          className={styles.removeBtn}
                          onClick={() => setVideoCoverImageId(null)}
                        >
                          Supprimer
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <button
                        type="button"
                        className={styles.uploadBtn}
                        onClick={() => videoCoverInputRef.current?.click()}
                        disabled={isUploadingAny || isSaving}
                      >
                        {isUploadingVideoCover ? "Téléversement..." : "Choisir une couverture vidéo"}
                      </button>
                    </div>
                  )}
                  <input
                    ref={videoCoverInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className={styles.hiddenFileInput}
                    onChange={handleVideoCoverChange}
                  />
                </div>
              </div>
              <div className={styles.extraVideos}>
                <h3 className={styles.extraVideosTitle}>Vidéos supplémentaires</h3>
                <p className={styles.helperText}>Choisissez une affiche pour chaque vidéo. Sans affiche dédiée, la couverture principale est utilisée.</p>
                {additionalVideos.map((video, index) => (
                  <div key={video.key} className={styles.extraVideo}>
                    <label className={styles.label} htmlFor={`additional-video-${video.key}`}>Vidéo supplémentaire {index + 1}</label>
                    <input
                      id={`additional-video-${video.key}`}
                      className={styles.input}
                      type="url"
                      required
                      placeholder="https://www.youtube.com/watch?v=…"
                      value={video.url}
                      onChange={(event) => setAdditionalVideos((current) => current.map((item) => item.key === video.key ? { ...item, url: event.target.value } : item))}
                    />
                    <VideoOrientationField
                      id={`additional-video-format-${video.key}`}
                      label={`Format de la vidéo supplémentaire ${index + 1}`}
                      value={video.orientation}
                      onChange={(orientation) => setAdditionalVideos((current) => current.map((item) =>
                        item.key === video.key ? { ...item, orientation } : item
                      ))}
                    />
                    <label className={styles.label} htmlFor={`additional-video-title-${video.key}`}>
                      Titre de la vidéo supplémentaire {index + 1} ({activeLang.toUpperCase()}) · facultatif
                    </label>
                    <input
                      id={`additional-video-title-${video.key}`}
                      className={styles.input}
                      value={video.title?.[activeLang] || ""}
                      maxLength={200}
                      placeholder="Laisser vide pour ne pas afficher de titre"
                      onChange={(event) => setAdditionalVideos((current) => current.map((item) =>
                        item.key === video.key
                          ? { ...item, title: { fr: item.title?.fr || "", en: item.title?.en || "", [activeLang]: event.target.value } }
                          : item
                      ))}
                    />
                    <div className={styles.uploaderBox}>
                      {video.coverImageId && (
                        <div className={styles.previewImageWrap}>
                          <ResponsivePortfolioImage
                            imageId={video.coverImageId}
                            ownerType="project"
                            ownerId={project.id}
                            mediaSlot="video_cover"
                            mediaMetadata={mediaRegistry[video.coverImageId]}
                            alt={`Couverture de la vidéo supplémentaire ${index + 1}`}
                            isAdminPreview
                          />
                        </div>
                      )}
                      <div className={styles.uploadActions}>
                        <button
                          type="button"
                          className={styles.uploadBtn}
                          disabled={isUploadingAny || isSaving}
                          onClick={() => additionalCoverInputs.current[video.key]?.click()}
                          aria-label={`${video.coverImageId ? "Remplacer" : "Choisir"} la couverture de la vidéo supplémentaire ${index + 1}`}
                        >
                          {uploadingAdditionalKey === video.key ? "Téléversement..." : video.coverImageId ? "Remplacer la couverture" : "Choisir une couverture"}
                        </button>
                        {video.coverImageId && (
                          <button
                            type="button"
                            className={styles.removeBtn}
                            disabled={isUploadingAny || isSaving}
                            aria-label={`Supprimer la couverture de la vidéo supplémentaire ${index + 1}`}
                            onClick={() => setAdditionalVideos((current) => current.map((item) =>
                              item.key === video.key ? { ...item, coverImageId: null } : item
                            ))}
                          >Supprimer la couverture</button>
                        )}
                      </div>
                      <input
                        ref={(input) => {
                          if (input) additionalCoverInputs.current[video.key] = input;
                          else delete additionalCoverInputs.current[video.key];
                        }}
                        type="file"
                        aria-label={`Fichier de couverture de la vidéo supplémentaire ${index + 1}`}
                        accept="image/jpeg,image/png,image/webp"
                        className={styles.hiddenFileInput}
                        disabled={isUploadingAny || isSaving}
                        onChange={(event) => handleAdditionalVideoCoverChange(event, video.key)}
                      />
                    </div>
                    <div className={styles.uploadActions}>
                      {[-1, 1].map((direction) => (
                        <button
                          key={direction}
                          type="button"
                          className={styles.uploadBtn}
                          disabled={isUploadingAny || isSaving || (direction === -1 ? index === 0 : index === additionalVideos.length - 1)}
                          aria-label={`${direction === -1 ? "Monter" : "Descendre"} la vidéo supplémentaire ${index + 1}`}
                          onClick={() => setAdditionalVideos((current) => {
                            const next = [...current];
                            const target = index + direction;
                            if (target < 0 || target >= next.length) return current;
                            [next[index], next[target]] = [next[target], next[index]];
                            return next;
                          })}
                        >
                          {direction === -1 ? "Monter" : "Descendre"}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={styles.removeBtn}
                        aria-label={`Supprimer la vidéo supplémentaire ${index + 1}`}
                        disabled={isUploadingAny || isSaving}
                        onClick={() => setAdditionalVideos((current) => current.filter((item) => item.key !== video.key))}
                      >Supprimer</button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className={styles.uploadBtn}
                  disabled={isUploadingAny || isSaving}
                  onClick={() => setAdditionalVideos((current) => [...current, { key: crypto.randomUUID(), url: "", provider: "youtube", videoId: "" }])}
                >+ Ajouter une vidéo</button>
              </div>
            </div>

            {/* SEO Metadata Card */}
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Référencement (SEO)</h2>

              <div className={styles.twoCol}>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="seoTitleFr">
                    Titre SEO (FR)
                  </label>
                  <input
                    id="seoTitleFr"
                    name="seoTitleFr"
                    type="text"
                    value={seoTitleFr}
                    onChange={(e) => setSeoTitleFr(e.target.value)}
                    className={styles.input}
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="seoTitleEn">
                    SEO Title (EN)
                  </label>
                  <input
                    id="seoTitleEn"
                    name="seoTitleEn"
                    type="text"
                    value={seoTitleEn}
                    onChange={(e) => setSeoTitleEn(e.target.value)}
                    className={styles.input}
                  />
                </div>
              </div>

              <div className={styles.twoCol}>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="seoDescFr">
                    Description SEO (FR)
                  </label>
                  <textarea
                    id="seoDescFr"
                    name="seoDescFr"
                    value={seoDescFr}
                    onChange={(e) => setSeoDescFr(e.target.value)}
                    className={styles.textarea}
                    rows={2}
                  />
                </div>
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="seoDescEn">
                    SEO Description (EN)
                  </label>
                  <textarea
                    id="seoDescEn"
                    name="seoDescEn"
                    value={seoDescEn}
                    onChange={(e) => setSeoDescEn(e.target.value)}
                    className={styles.textarea}
                    rows={2}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Column (Settings & Publication) */}
          <div>
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Publication & Affichage</h2>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="status">
                  Statut du projet
                </label>
                <select
                  id="status"
                  name="status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "draft" | "published")}
                  className={styles.select}
                >
                  <option value="draft">Brouillon (invisible du public)</option>
                  <option value="published">Publié (visible dans le portfolio)</option>
                </select>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="category">
                  Rubrique
                </label>
                <select
                  id="category"
                  name="category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as PortfolioCategory)}
                  className={styles.select}
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.title.fr} {cat.status === "draft" ? "(Brouillon)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="showcase">
                  Présentation dans les rangées d'accueil
                </label>
                <select
                  id="showcase"
                  name="showcase"
                  value={showcase ? "true" : "false"}
                  onChange={(e) => setShowcase(e.target.value === "true")}
                  className={styles.select}
                >
                  <option value="false">Non (visible uniquement dans la rubrique)</option>
                  <option value="true">Oui (mis en avant sur la page portfolio)</option>
                </select>
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="presentationMode">
                  Mode de présentation
                </label>
                <select
                  id="presentationMode"
                  name="presentationMode"
                  value={presentationMode}
                  onChange={(e) => setPresentationMode(e.target.value as "photo" | "video")}
                  className={styles.select}
                >
                  <option value="photo">Mode Photo (ratio classique, texte à côté)</option>
                  <option value="video">Mode Vidéo (carte 16:9 avec lecture, texte dessous)</option>
                </select>
                <div className={styles.helperText}>
                  Le basculement de mode n'efface ni vos images ni vos liens vidéos.
                </div>
              </div>

              {presentationMode === "photo" ? (
                <div className={styles.formGroup}>
                  <label className={styles.label} htmlFor="aspectRatio">
                    Format d'image (mode Photo)
                  </label>
                  <select
                    id="aspectRatio"
                    name="aspectRatio"
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as "3:2" | "4:5" | "16:9" | "1:1")}
                    className={styles.select}
                  >
                    <option value="3:2">Paysage 3:2 (~600px)</option>
                    <option value="4:5">Portrait 4:5 (~440px)</option>
                    <option value="1:1">Carré 1:1 (~480px)</option>
                    <option value="16:9">Panoramique 16:9</option>
                  </select>
                </div>
              ) : (
                <input type="hidden" name="aspectRatio" value={aspectRatio} />
              )}

              <div className={styles.formGroup}>
                <label className={styles.label} htmlFor="side">
                  Côté dans la rangée
                </label>
                <select
                  id="side"
                  name="side"
                  value={side}
                  onChange={(e) => setSide(e.target.value as "auto" | "left" | "right")}
                  className={styles.select}
                >
                  <option value="auto">Automatique (alternance)</option>
                  <option value="left">Image à gauche</option>
                  <option value="right">Image à droite</option>
                </select>
                <div className={styles.helperText}>
                  Détermine également le sens d'ouverture du panneau.
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Save Bar */}
        <div className={styles.saveBar}>
          <div>
            <Link to="/admin/portfolio" className={styles.cancelLink}>
              Annuler
            </Link>
          </div>
          <button
            type="submit"
            disabled={isSaving || isUploadingAny}
            className={styles.primarySaveBtn}
          >
            {isSaving ? "Enregistrement en cours..." : "Enregistrer les modifications"}
          </button>
        </div>
      </Form>
    </div>
  );
}
