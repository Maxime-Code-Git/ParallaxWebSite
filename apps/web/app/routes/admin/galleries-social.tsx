import { useState } from "react";
import { Form, Link, redirect, useActionData, useLoaderData, useRevalidator, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { readStrictFormUrlEncoded, validateOrigin } from "../../lib/security.server";
import { constantTimeEqual } from "../../lib/auth.server";
import { getGalleryById, getGalleryMediaList } from "../../lib/gallery.server";
import { getSocialGallery, saveSocialSettings, saveSocialPost, setSocialPostStatus, deleteSocialPost, reuseGalleryMedia, deleteSocialAsset, moveSocialAsset, moveSocialPost } from "../../lib/gallery-social.server";
import { SOCIAL_PLATFORMS, SOCIAL_FORMATS, type SocialPost, type SocialPlatform } from "../../lib/gallery-social.shared";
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
  return Response.json({
    galleryId: gallery.id,
    title: gallery.title,
    social,
    selectedId,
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
  galleryId: string; title: string; social: ReturnType<typeof getSocialGallery>; selectedId: string | null; csrfToken: string;
  media: { id: string; filename: string; type: "photo" | "video" }[];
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
      </label>)}
      {!media.length && <p>Aucun média disponible dans la galerie.</p>}
    </div>
    <button className={`${styles.btn} ${styles.btnSecondary}`} type="submit" disabled={!selected.length}>Ajouter {selected.length || ""} média(s) sélectionné(s)</button>
  </Form>;
}

const STATUS = { draft: "Brouillon", published: "Publié", archived: "Archivé" };

export default function GallerySocialAdmin() {
  const { galleryId, title, social, selectedId, csrfToken, media } = useLoaderData<LoaderData>();
  const feedback = useActionData<{ success?: boolean; error?: string }>();
  const revalidator = useRevalidator();
  const base = `/admin/galleries/${galleryId}/social`;
  const apiBase = `/api/admin/galleries/${galleryId}/social`;
  const selected = social.posts.find(post => post.id === selectedId);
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
      {feedback?.success && <p role="status" className={styles.alertSuccess}>Modifications enregistrées.</p>}
      <section className={styles.sectionCard}>
        <h2>Visibilité et textes par réseau</h2>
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
        <div className={socialStyles.editor}>
          <section className={styles.sectionCard}>
            <h2>{selected ? `Modifier · ${selected.title}` : "Nouvelle publication"}</h2>
            <Form method="post" className={socialStyles.form} key={selected?.id || "new"}>
              {hidden(selected ? "save" : "create", selected?.id)}
              <PostFields post={selected} />
              <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>{selected ? "Enregistrer la publication" : "Créer le brouillon"}</button>
            </Form>
            {selected && <div className={socialStyles.statusActions}>
              <Form method="post">
                {hidden("status", selected.id)}
                <button className={`${styles.btn} ${styles.btnSecondary}`} name="status" value={selected.status === "published" ? "draft" : "published"}>{selected.status === "published" ? "Repasser en brouillon" : "Publier dans la galerie"}</button>
                <button className={`${styles.btn} ${styles.btnSecondary}`} name="status" value={selected.status === "archived" ? "draft" : "archived"}>{selected.status === "archived" ? "Restaurer en brouillon" : "Archiver"}</button>
              </Form>
              <Form method="post" onSubmit={event => { if (!window.confirm("Supprimer définitivement cette publication et ses fichiers du Mac mini ?")) event.preventDefault(); }}>
                {hidden("delete", selected.id)}
                <input type="hidden" name="confirmed" value="yes" />
                <button className={`${styles.btn} ${styles.btnDanger}`}>Supprimer définitivement</button>
              </Form>
            </div>}
          </section>
          {selected && <>
            <section className={styles.sectionCard}>
              <h2>Médias de la publication</h2>
              <p>Ordre de lecture et de téléchargement. Les copies réutilisées sont indépendantes de la galerie normale.</p>
              <div className={socialStyles.assetList}>{selected.assets.map((asset, index) => <div key={asset.id} className={socialStyles.asset}>
                <span>{index + 1}. {asset.filename}</span>
                <Form method="post" className={socialStyles.orderButtons}>{hidden("moveAsset", selected.id)}<input type="hidden" name="assetId" value={asset.id} />
                  <button name="direction" value="-1" disabled={index === 0} aria-label="Monter le média">↑</button><button name="direction" value="1" disabled={index === selected.assets.length - 1} aria-label="Descendre le média">↓</button>
                </Form>
                <Form method="post" onSubmit={event => { if (!window.confirm("Supprimer ce fichier dédié du Mac mini ?")) event.preventDefault(); }}>
                  {hidden("removeAsset", selected.id)}<input type="hidden" name="assetId" value={asset.id} />
                  <button className={`${styles.btn} ${styles.btnDanger} ${styles.btnSmall}`}>Supprimer</button>
                </Form>
              </div>)}</div>
              <h3>Importer des fichiers dédiés</h3>
              <GalleryBrowserUpload key={selected.id} galleryId={galleryId} directPublication galleryFolderName={selected.id} csrfToken={csrfToken} uploadEndpoint={`${apiBase}/${selected.id}/upload`} onUploadBatchComplete={() => revalidator.revalidate()} />
              <h3>Réutiliser des photos ou vidéos de la galerie</h3>
              <MediaPicker key={selected.id} galleryId={galleryId} media={media} postId={selected.id} csrfToken={csrfToken} />
            </section>
            <section className={styles.sectionCard}>
              <h2>Aperçu de la publication</h2>
              <SocialPostCard key={selected.id} post={selected} base={apiBase} />
            </section>
          </>}
        </div>
      </div>
    </main>
  </div>;
}
