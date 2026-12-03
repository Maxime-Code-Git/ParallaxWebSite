import { Form, Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { Header } from "../../components/public/Header";
import { Footer } from "../../components/public/Footer";
import { getSiteContent } from "../../lib/site-content.server";
import { requireGalleryGroupAccess, GALLERY_PRIVATE_HEADERS } from "../../lib/gallery-auth.server";
import { getGroupMembers } from "../../lib/gallery-groups.server";
import { formatGalleryDate } from "../../lib/gallery-client-tools.shared";
import styles from "./gallery.module.css";

export function headers() { return GALLERY_PRIVATE_HEADERS; }
export function meta() { return [{ title: "Galeries privées | Parallax" }, { name: "robots", content: "noindex, nofollow" }]; }

export async function loader({ request, params }: LoaderFunctionArgs) {
  const group = await requireGalleryGroupAccess(request, params.groupId || "");
  const lang = new URL(request.url).pathname.startsWith("/en/") ? "en" : "fr";
  const galleries = getGroupMembers(group.id, true).map(gallery => ({ publicId: gallery.public_id, title: gallery.title, date: gallery.project_date, cover: gallery.cover_media_id }));
  return Response.json({ id: group.id, name: group.name, lang, galleries, common: getSiteContent().common }, { headers: GALLERY_PRIVATE_HEADERS });
}
type Data = { id: string; name: string; lang: "fr" | "en"; common: ReturnType<typeof getSiteContent>["common"]; galleries: { publicId: string; title: string; date: string; cover: string | null }[] };
export default function GalleryGroupPage() {
  const { id, name, lang, galleries, common } = useLoaderData<Data>();
  const isEn = lang === "en";
  return <div className={styles.container}>
    <Header common={common} lang={lang} currentRoute="gallery" alternateUrls={{ fr: "/fr/groupe/" + id, en: "/en/group/" + id }} />
    <main className={styles.groupPage}>
      <h1>{name}</h1>
      <p>{isEn ? "Your galleries" : "Vos galeries"}</p>
      {galleries.length === 0 ? <p>{isEn ? "There are no available galleries yet." : "Aucune galerie disponible pour le moment."}</p> :
        <div className={styles.groupGrid}>{galleries.map(gallery => <Link className={styles.groupCard} key={gallery.publicId} to={(isEn ? "/en/gallery/" : "/fr/galerie/") + gallery.publicId}>
          {gallery.cover && <img alt="" loading="lazy" src={"/api/gallery/" + gallery.publicId + "/media/" + gallery.cover + "?width=960&format=webp"} />}
          <div><h2>{gallery.title}</h2><p>{formatGalleryDate(gallery.date, lang)}</p></div>
        </Link>)}</div>}
      <Form method="post" action="/api/gallery/logout"><button className={styles.btnLogout}>{isEn ? "Log out" : "Se déconnecter"}</button></Form>
    </main>
    <Footer common={common} lang={lang} />
  </div>;
}
