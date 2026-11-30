import { useEffect, useRef, useState } from "react";
import { Form, Link, redirect, useActionData, useFetcher, useLoaderData, useNavigation, useRevalidator, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { readStrictFormUrlEncoded, validateOrigin } from "../../lib/security.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { getGalleryById, getGalleryMediaList } from "../../lib/gallery.server";
import { getSocialGallery, saveSocialSettings, saveSocialPost, setSocialPostStatus, deleteSocialPost, reuseGalleryMedia, deleteSocialAsset, removeSocialVideoCover, reorderSocialAssets, moveSocialAsset, moveSocialPost, getSocialVideoPreviewStatus, startSocialVideoPreview } from "../../lib/gallery-social.server";
import type { GalleryVideoPreviewStatus } from "../../lib/gallery-video-preview.server";
import { SOCIAL_PLATFORMS, SOCIAL_FORMATS, socialPosterUrl, type SocialAsset, type SocialPost, type SocialPlatform } from "../../lib/gallery-social.shared";
import { GalleryBrowserUpload } from "../../components/admin/GalleryBrowserUpload";
import { SocialPostCard } from "../../components/public/SocialGallery";
import styles from "./galleries.module.css";
import socialStyles from "./galleries-social.module.css";

export function meta() {
  return [{ title: "Réseaux sociaux | Parallax Admin" }, { name: "robots", content: "noindex, nofollow" }];
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const gallery = getGalleryById(params.id || "");
  if (!gallery) throw new Response("Galerie introuvable", { status: 404, headers: createAdminHeaders() });
  const social = getSocialGallery(gallery.id);
  const selectedId = new URL(request.url).searchParams.get("post");
  const selectedPost = social.posts.find(post => post.id === selectedId);
  const videoPreviews = Object.fromEntries((selectedPost?.assets ?? []).filter(asset => asset.type === "video")
    .map(asset => [asset.id, getSocialVideoPreviewStatus(gallery.id, selectedPost!.id, asset.id)]));
  return Response.json({
    galleryId: gallery.id,
    title: gallery.title,
    galleryStatus: gallery.status,
    social,
    selectedId,
    videoPreviews,
    csrfToken: String(session.get("csrfToken") || ""),
    media: getGalleryMediaList(gallery.id).map(item => ({ id: item.id, filename: item.original_filename, type: item.media_type })),
  }, { headers: createAdminHeaders() });
}

export async function action({ request, params }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  if (request.method !== "POST" || !validateOrigin(request)) return Response.json({ error: "Requête interdite." }, { status: 403, headers });
  const gallery = getGalleryById(params.id || "");
  if (!gallery) return Response.json({ error: "Galerie introuvable." }, { status: 404, headers });
  let form: FormData;
  try {
    const fields = await readStrictFormUrlEncoded(request, 256 * 1024);
    form = new FormData();
    for (const [key, value] of fields) form.set(key, value);
  } catch (error) {
    return Response.json({ error: "Format de données invalide ou requête trop volumineuse." }, { status: error instanceof Error && error.message === "Payload Too Large" ? 413 : 400, headers });
  }
  const csrf = form.get("csrfToken");
  const expected = session.get("csrfToken");
  if (typeof csrf !== "string" || typeof expected !== "string" || !expected || !constantTimeEqual(csrf, expected)) return Response.json({ error: "Session expirée." }, { status: 403, headers });
  const postId = String(form.get("postId") || "");
  const base = `/admin/galleries/${gallery.id}/social`;
  try {
    switch (form.get("intent")) {
      case "settings": saveSocialSettings(gallery.id, form); break;
      case "create": return redirect(`${base}?post=${saveSocialPost(gallery.id, form)}`, { headers });
      case "save": saveSocialPost(gallery.id, form, postId); break;
      case "status": setSocialPostStatus(gallery.id, postId, String(form.get("status")) as SocialPost["status"]); break;
      case "delete":
        if (form.get("confirmed") !== "yes") throw new Error("Confirmation requise.");
        deleteSocialPost(gallery.id, postId);
        return redirect(base, { headers });
      case "reuse": {
        const ids: unknown = JSON.parse(String(form.get("mediaIds") || "[]"));
        if (!Array.isArray(ids) || ids.length > 2000 || ids.some(id => typeof id !== "string")) throw new Error("Sélection de médias invalide.");
        reuseGalleryMedia(gallery.id, postId, ids);
        break;
      }
      case "removeAsset": deleteSocialAsset(gallery.id, postId, String(form.get("assetId"))); break;
      case "removeCover": removeSocialVideoCover(gallery.id, postId, String(form.get("assetId"))); break;
      case "generateVideoPreview": {
        const result = startSocialVideoPreview(gallery.id, postId, String(form.get("assetId")));
        if (result === "not_found" || result === "busy") {
          const error = result === "not_found" ? "Vidéo introuvable dans cette publication." : "Un autre aperçu vidéo est en cours de génération. Réessayez après le traitement.";
          return Response.json({ error }, { status: result === "not_found" ? 404 : 409, headers });
        }
        return Response.json({ success: true, message: result === "ready" ? "L'aperçu est déjà disponible." : "Compression lancée. Le fichier original est conservé." }, { status: result === "ready" ? 200 : 202, headers });
      }
      case "reorderAssets": {
        const ids: unknown = JSON.parse(String(form.get("assetIds") || "[]"));
        if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw new Error("Ordre des médias invalide.");
        reorderSocialAssets(gallery.id, postId, ids);
        break;
      }
      case "moveAsset": moveSocialAsset(gallery.id, postId, String(form.get("assetId")), Number(form.get("direction"))); break;
      case "movePost": moveSocialPost(gallery.id, postId, Number(form.get("direction"))); break;
      default: throw new Error("Action inconnue.");
    }
    return Response.json({ success: true }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Une erreur est survenue." }, { status: 400, headers });
  }
}

type LoaderData = {
  galleryId: string; title: string; galleryStatus: string; social: ReturnType<typeof getSocialGallery>; selectedId: string | null; csrfToken: string;
  media: { id: string; filename: string; type: "photo" | "video" }[];
  videoPreviews: Record<string, GalleryVideoPreviewStatus>;
};

function PostFields({ post }: { post?: SocialPost }) {
  const [platform, setPlatform] = useState<SocialPlatform>(post?.platform || "Instagram");
  const [format, setFormat] = useState(post?.format || SOCIAL_FORMATS[platform][0]);
  return <>
    <div className={socialStyles.fieldGrid}>
      <label>Réseau<select name="platform" value={platform} onChange={event => {
        const value = event.target.value as SocialPlatform;
        setPlatform(value); setFormat(SOCIAL_FORMATS[value][0]);
      }}>{SOCIAL_PLATFORMS.map(item => <option key={item}>{item}</option>)}</select></label>
      <label>Format<select name="format" value={format} onChange={event => setFormat(event.target.value)}>
        {SOCIAL_FORMATS[platform].map(item => <option key={item}>{item}</option>)}
      </select></label>
    </div>
    <label>Titre de la publication<input name="title" required maxLength={160} defaultValue={post?.title} placeholder="Ex. Carrousel 1 — lancement" /></label>
    <label>Compte / @identifiant (facultatif)<input name="account" maxLength={160} defaultValue={post?.account} /></label>
    <label>Description (facultatif)<textarea name="caption" rows={5} maxLength={10000} defaultValue={post?.caption} /></label>
    <label>Hashtags (facultatif)<textarea name="hashtags" rows={2} maxLength={4000} defaultValue={post?.hashtags} /></label>
    <label>Instructions de publication (facultatif)<textarea name="notes" rows={3} maxLength={4000} defaultValue={post?.notes} placeholder="Date, heure, liens, mentions…" /></label>
  </>;
}

function MediaPicker({ galleryId, media, postId, csrfToken }: { galleryId: string; media: LoaderData["media"]; postId: string; csrfToken: string }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  return <Form method="post" className={socialStyles.form} onSubmit={() => setSelected([])}>
    <input type="hidden" name="csrfToken" value={csrfToken} />
    <input type="hidden" name="postId" value={postId} />
    <input type="hidden" name="intent" value="reuse" />
    <input type="hidden" name="mediaIds" value={JSON.stringify(selected)} />
    <label>Rechercher dans la galerie<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Nom du fichier" /></label>
    <div className={socialStyles.picker}>
      {media.filter(item => item.filename.toLowerCase().includes(query.toLowerCase())).map(item => <label key={item.id} className={socialStyles.pickerItem}>
        <input type="checkbox" checked={selected.includes(item.id)} onChange={event => setSelected(old => event.target.checked ? [...old, item.id] : old.filter(id => id !== item.id))} />
        {item.type === "photo" && <img src={`/api/admin/galleries/${galleryId}/media/${item.id}?width=480&format=webp`} alt="" loading="lazy" className={socialStyles.pickerThumb} />}
        <span>{item.type === "photo" ? "Photo" : "Vidéo"} · {item.filename}</span>
        {selected.includes(item.id) && <span className={socialStyles.selectionNumber}>{selected.indexOf(item.id) + 1}</span>}
      </label>)}
      {!media.length && <p>Aucun média disponible dans la galerie.</p>}
    </div>
    <button className={`${styles.btn} ${styles.btnSecondary}`} type="submit" disabled={!selected.length}>Ajouter {selected.length || ""} média(s) sélectionné(s)</button>
  </Form>;
}

function VideoCoverEditor({ galleryId, photos, postId, asset, apiBase, csrfToken }: {
  galleryId: string; photos: LoaderData["media"]; postId: string; asset: SocialAsset; apiBase: string; csrfToken: string;
}) {
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedPhoto, setSelectedPhoto] = useState("");
  const uploading = fetcher.state !== "idle";
  const action = `${apiBase}/${postId}/${asset.id}/cover`;
  const visiblePhotos = pickerOpen ? photos.filter(photo => photo.filename.toLowerCase().includes(query.trim().toLowerCase())) : [];
  return <div className={socialStyles.videoPreviewControls}>
    <small className={styles.codeMeta}>{asset.customCover ? "Couverture personnalisée · incluse dans le ZIP." : "Couverture automatique : première image de la vidéo."}</small>
    <label className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSmall} ${styles.cursorPointer}`}>
      {uploading ? "Enregistrement…" : asset.customCover ? "Changer la couverture" : "Importer une couverture"}
      <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className={styles.fileInputHidden}
        aria-label={`Couverture de ${asset.filename}`} disabled={uploading}
        onChange={event => {
          const file = event.target.files?.[0];
          if (!file) return;
          const form = new FormData();
          form.append("csrfToken", csrfToken);
          form.append("file", file);
          fetcher.submit(form, { method: "post", action, encType: "multipart/form-data" });
          event.target.value = "";
        }} />
    </label>
    <button type="button" className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSmall}`} disabled={uploading || !photos.length}
      aria-expanded={pickerOpen} onClick={() => {
        setPickerOpen(open => !open);
        setSelectedPhoto("");
        setQuery("");
      }}>Choisir dans la galerie</button>
    {pickerOpen && <div className={`${socialStyles.form} ${socialStyles.coverPicker}`}>
      <label>Rechercher une photo<input value={query} onChange={event => { setQuery(event.target.value); setSelectedPhoto(""); }} placeholder="Nom du fichier" /></label>
      <div className={socialStyles.coverGrid} aria-label="Photos de la galerie">
        {visiblePhotos.map(photo => <button key={photo.id} type="button" className={socialStyles.coverChoice}
          aria-pressed={selectedPhoto === photo.id} disabled={uploading} onClick={() => setSelectedPhoto(photo.id)}>
          <img src={`/api/admin/galleries/${galleryId}/media/${photo.id}?width=480&format=webp`} alt="" loading="lazy" />
          <span>{photo.filename}</span>
        </button>)}
        {!visiblePhotos.length && <p>Aucune photo trouvée.</p>}
      </div>
      <button type="button" className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSmall}`}
        disabled={uploading || !photos.some(photo => photo.id === selectedPhoto)} onClick={() => {
          fetcher.submit({ csrfToken, mediaId: selectedPhoto }, { method: "post", action });
          setPickerOpen(false);
        }}>Utiliser cette photo comme couverture</button>
    </div>}
    {asset.customCover && <Form method="post">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="intent" value="removeCover" />
      <input type="hidden" name="postId" value={postId} />
      <input type="hidden" name="assetId" value={asset.id} />
      <button disabled={uploading} className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSmall}`}>Revenir à la couverture automatique</button>
    </Form>}
    {fetcher.data?.error && <p role="alert" className={styles.alertError}>{fetcher.data.error}</p>}
  </div>;
}

function MediaOrder({ galleryId, media, post, apiBase, csrfToken, videoPreviews, generatingPreview, submitting }: {
  galleryId: string; media: LoaderData["media"]; post: SocialPost; apiBase: string; csrfToken: string; videoPreviews: Record<string, GalleryVideoPreviewStatus>; generatingPreview: boolean; submitting: boolean;
}) {
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const dragged = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const saving = fetcher.state !== "idle";
  const photos = media.filter(item => item.type === "photo");
  const move = (id: string, position: number) => {
    const ids = post.assets.map(asset => asset.id);
    const from = ids.indexOf(id);
    if (saving || from < 0 || from === position || position < 0 || position >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(position, 0, id);
    fetcher.submit({ csrfToken, intent: "reorderAssets", postId: post.id, assetIds: JSON.stringify(ids) }, { method: "post" });
  };
  return <>
    <p>Glissez les médias pour changer leur ordre ou choisissez leur position. L'ordre est enregistré automatiquement pour l'aperçu client et le ZIP.</p>
    {fetcher.data?.error && <p role="alert" className={styles.alertError}>{fetcher.data.error}</p>}
    {saving && <p role="status">Enregistrement de l'ordre…</p>}
    <div className={socialStyles.assetList}>
      {post.assets.map((asset, index) => {
        const preview = videoPreviews[asset.id];
        return <div key={asset.id}
        className={`${socialStyles.asset} ${dropTarget === asset.id ? socialStyles.dropTarget : ""}`}
        onDragOver={event => { if (!saving && dragged.current) { event.preventDefault(); setDropTarget(asset.id); } }}
        onDrop={event => {
          event.preventDefault();
          if (dragged.current) move(dragged.current, index);
          dragged.current = null;
          setDropTarget(null);
        }}>
        <span className={socialStyles.dragHandle} draggable={!saving && post.assets.length > 1}
          title="Glisser pour réorganiser" onDragStart={event => {
            dragged.current = asset.id;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", asset.id);
          }}
          onDragEnd={() => { dragged.current = null; setDropTarget(null); }}>⠿</span>
        {asset.type === "photo"
          ? <img className={socialStyles.assetThumb} src={`${apiBase}/${post.id}/${asset.id}`} alt="" loading="lazy" draggable={false} />
          : <img className={socialStyles.assetThumb} src={socialPosterUrl(apiBase, post.id, asset)} alt="" loading="lazy" draggable={false} />}
        <span className={socialStyles.assetName}>{asset.filename}<small>{asset.type === "photo" ? "Photo" : "Vidéo"}</small></span>
        <label className={socialStyles.position}>Position
          <select disabled={saving} aria-label={`Position de ${asset.filename}`} value={index + 1} onChange={event => move(asset.id, Number(event.target.value) - 1)}>
            {post.assets.map((_, position) => <option key={position} value={position + 1}>{position + 1}</option>)}
          </select>
        </label>
        <div className={socialStyles.orderButtons}>
          <button type="button" disabled={saving || index === 0} aria-label={`Monter ${asset.filename}`} onClick={() => move(asset.id, index - 1)}>↑</button>
          <button type="button" disabled={saving || index === post.assets.length - 1} aria-label={`Descendre ${asset.filename}`} onClick={() => move(asset.id, index + 1)}>↓</button>
        </div>
        <Form method="post" onSubmit={event => { if (!window.confirm("Supprimer ce fichier dédié du Mac mini ?")) event.preventDefault(); }}>
          <input type="hidden" name="csrfToken" value={csrfToken} />
          <input type="hidden" name="intent" value="removeAsset" />
          <input type="hidden" name="postId" value={post.id} />
          <input type="hidden" name="assetId" value={asset.id} />
          <button disabled={saving || preview?.state === "processing"} className={`${styles.btn} ${styles.btnDanger} ${styles.btnSmall}`}>Supprimer</button>
        </Form>
        {asset.type === "video" && <div className={socialStyles.videoPreviewControls}>
          <small role="status" className={styles.codeMeta}>
            {preview?.state === "ready" ? "Aperçu léger utilisé pour la lecture."
              : preview?.state === "processing" ? "Compression de l'aperçu en cours…"
              : preview?.state === "failed" ? preview.message
              : "Aucun aperçu léger. Le lecteur utilise l'original."}
          </small>
          {preview?.state !== "ready" && <Form method="post">
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <input type="hidden" name="intent" value="generateVideoPreview" />
            <input type="hidden" name="postId" value={post.id} />
            <input type="hidden" name="assetId" value={asset.id} />
            <button type="submit" disabled={submitting || saving || generatingPreview} className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSmall}`}>
              {preview?.state === "failed" ? "Réessayer la compression" : "Générer un aperçu léger"}
            </button>
          </Form>}
        </div>}
        {asset.type === "video" && <VideoCoverEditor galleryId={galleryId} photos={photos} postId={post.id} asset={asset} apiBase={apiBase} csrfToken={csrfToken} />}
      </div>;
      })}
    </div>
  </>;
}

const STATUS = { draft: "Brouillon", published: "Publié", archived: "Archivé" };

export default function GallerySocialAdmin() {
  const { galleryId, title, galleryStatus, social, selectedId, csrfToken, media, videoPreviews } = useLoaderData<LoaderData>();
  const feedback = useActionData<{ success?: boolean; error?: string; message?: string }>();
  const revalidator = useRevalidator();
  const navigation = useNavigation();
  const generatingPreview = Object.values(videoPreviews).some(preview => preview.state === "processing");
  const idle = navigation.state === "idle" && revalidator.state === "idle";
  const revalidate = revalidator.revalidate;
  useEffect(() => {
    if (!generatingPreview || !idle) return;
    const timer = setTimeout(() => { void revalidate(); }, 3000);
    return () => clearTimeout(timer);
  }, [generatingPreview, idle, revalidate]);
  const base = `/admin/galleries/${galleryId}/social`;
  const apiBase = `/api/admin/galleries/${galleryId}/social`;
  const selected = social.posts.find(post => post.id === selectedId);
  const publishedCount = social.posts.filter(post => post.status === "published").length;
  const hidden = (intent: string, postId?: string) => <>
    <input type="hidden" name="csrfToken" value={csrfToken} />
    <input type="hidden" name="intent" value={intent} />
    {postId && <input type="hidden" name="postId" value={postId} />}
  </>;
  return <div className={styles.container}>
    <header className={styles.header}>
      <div className={styles.headerLeft}><Link className={styles.backLink} to={`/admin/galleries/${galleryId}`}>← Galerie</Link><h1 className={styles.pageTitle}>Réseaux sociaux · {title}</h1></div>
    </header>
    <main className={styles.content}>
      {feedback?.error && <p role="alert" className={styles.alertError}>{feedback.error}</p>}
      {feedback?.success && <p role="status" className={styles.alertSuccess}>{feedback.message || "Modifications enregistrées."}</p>}
      <section className={styles.sectionCard}>
        <h2>Visibilité et textes par réseau</h2>
        <p className={socialStyles.visibility}>
          {social.enabled
            ? publishedCount > 0 ? `${publishedCount} publication(s) publiée(s) dans la section.` : "La section est activée. Publiez un post pour l'afficher."
            : publishedCount > 0 ? "Des publications sont publiées mais la section est masquée. Cochez la case et enregistrez pour les afficher." : "La section est désactivée."}
          {galleryStatus !== "published" && " La galerie elle-même doit être publiée pour être accessible au client."}
        </p>
        <Link className={`${styles.btn} ${styles.btnSecondary}`} to={`/admin/galleries/${galleryId}/preview#social-media`}>Voir l'aperçu client</Link>
        <Form method="post" className={socialStyles.form} key={JSON.stringify([social.enabled, social.descriptions])}>
          {hidden("settings")}
          <label className={socialStyles.switch}><input type="checkbox" name="enabled" defaultChecked={social.enabled} /> Activer les réseaux sociaux dans cette galerie client</label>
          <div className={socialStyles.settingsGrid}>{SOCIAL_PLATFORMS.map(platform => <label key={platform}>{platform}<textarea rows={2} name={platform} maxLength={2000} defaultValue={social.descriptions[platform]} placeholder="Texte secondaire (facultatif)" /></label>)}</div>
          <button className={`${styles.btn} ${styles.btnPrimary}`} type="submit">Enregistrer la section</button>
        </Form>
      </section>
      <div className={socialStyles.workspace}>
        <aside className={socialStyles.sidebar}>
          <Link className={`${styles.btn} ${styles.btnPrimary}`} to={base}>+ Créer une publication</Link>
          {SOCIAL_PLATFORMS.map(platform => {
            const posts = social.posts.filter(item => item.platform === platform);
            return <section className={socialStyles.network} key={platform}>
              <h3>{platform} <span>{posts.length}</span></h3>
              {posts.map((post, index) => <div key={post.id} className={socialStyles.listRow}>
                <Link className={selectedId === post.id ? socialStyles.activeLink : socialStyles.postLink} to={`${base}?post=${post.id}`}><strong>{post.title}</strong><small>{post.format} · {STATUS[post.status]} · {post.assets.length} média(s)</small></Link>
                <Form method="post" className={socialStyles.orderButtons}>
                  {hidden("movePost", post.id)}
                  <button name="direction" value="-1" disabled={index === 0} aria-label="Monter la publication">↑</button>
                  <button name="direction" value="1" disabled={index === posts.length - 1} aria-label="Descendre la publication">↓</button>
                </Form>
              </div>)}
            </section>;
          })}
        </aside>
        <div className={socialStyles.editor} key={selected?.id || "new"}>
          <section className={styles.sectionCard}>
            <h2>{selected ? `Modifier · ${selected.title}` : "Nouvelle publication"}</h2>
            <Form method="post" className={socialStyles.form}>
              {hidden(selected ? "save" : "create", selected?.id)}
              <PostFields post={selected} />
              <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>{selected ? "Enregistrer la publication" : "Créer le brouillon"}</button>
            </Form>
            {selected && <div className={socialStyles.statusActions}>
              <Form method="post">
                {hidden("status", selected.id)}
                {selected.status === "published" && !social.enabled && <button className={`${styles.btn} ${styles.btnPrimary}`} name="status" value="published">Activer et afficher la section</button>}
                <button className={`${styles.btn} ${styles.btnSecondary}`} name="status" value={selected.status === "published" ? "draft" : "published"}>{selected.status === "published" ? "Repasser en brouillon" : social.enabled ? "Publier dans la galerie" : "Publier et activer la section"}</button>
                <button className={`${styles.btn} ${styles.btnSecondary}`} name="status" value={selected.status === "archived" ? "draft" : "archived"}>{selected.status === "archived" ? "Restaurer en brouillon" : "Archiver"}</button>
              </Form>
              <Form method="post" onSubmit={event => { if (!window.confirm("Supprimer définitivement cette publication et ses fichiers du Mac mini ?")) event.preventDefault(); }}>
                {hidden("delete", selected.id)}
                <input type="hidden" name="confirmed" value="yes" />
                <button disabled={generatingPreview} className={`${styles.btn} ${styles.btnDanger}`}>Supprimer définitivement</button>
              </Form>
            </div>}
          </section>
          {selected && <>
            <section className={styles.sectionCard}>
              <h2>Médias de la publication</h2>
              <MediaOrder galleryId={galleryId} media={media} post={selected} apiBase={apiBase} csrfToken={csrfToken} videoPreviews={videoPreviews} generatingPreview={generatingPreview} submitting={navigation.state !== "idle"} />
              <h3>Importer des fichiers dédiés</h3>
              <GalleryBrowserUpload galleryId={galleryId} directPublication galleryFolderName={selected.id} csrfToken={csrfToken} uploadEndpoint={`${apiBase}/${selected.id}/upload`} onUploadBatchComplete={() => revalidator.revalidate()} />
              <h3>Réutiliser des photos ou vidéos de la galerie</h3>
              <MediaPicker galleryId={galleryId} media={media} postId={selected.id} csrfToken={csrfToken} />
            </section>
            <section className={styles.sectionCard}>
              <h2>Aperçu de la publication</h2>
              <SocialPostCard post={selected} base={apiBase} />
            </section>
          </>}
        </div>
      </div>
    </main>
  </div>;
}
