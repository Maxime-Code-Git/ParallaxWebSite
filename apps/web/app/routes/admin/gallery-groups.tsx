import { Form, Link, redirect, useActionData, useLoaderData, useNavigation, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { requireValidAdminSession, createAdminHeaders, validateSecureAdminMutation, composeAdminHeaders } from "../../lib/admin-auth.server";
import { getGalleries } from "../../lib/gallery.server";
import { attachGallery, authorizeGroupGallery, createGroup, deleteGroup, detachGallery, getGroup, getGroupMembers, getGroups, moveGroupGallery, renameGroup, setGroupCode } from "../../lib/gallery-groups.server";
import { generateGalleryCode, hashGalleryCode, encryptGalleryCode, decryptGalleryCode } from "../../lib/gallery-auth.server";
import { ClientToolsError } from "../../lib/gallery-client-tools.shared";
import { ActionSecurityError } from "../../lib/security.server";
import styles from "./galleries.module.css";
import toolsStyles from "./gallery-client-tools.module.css";

export const headers = composeAdminHeaders;
export function meta() { return [{ title: "Groupes clients | Parallax" }, { name: "robots", content: "noindex, nofollow" }]; }

export async function loader({ request }: LoaderFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const groups = getGroups().map(group => ({ id: group.id, name: group.name, active: Boolean(group.code_hash),
    members: getGroupMembers(group.id).map(member => ({ id: member.id, title: member.title, authorized: Boolean(member.authorized), status: member.status, expires_at: member.expires_at })) }));
  const assigned = new Set(groups.flatMap(group => group.members.map(member => member.id)));
  const selected = getGroup(new URL(request.url).searchParams.get("group") || "");
  let code: string | null = null;
  if (selected?.code_encrypted) {
    try { code = decryptGalleryCode(selected.code_encrypted); } catch { /* Rotate the code if unavailable. */ }
  }
  return Response.json({ groups, selectedId: selected?.id || null, code, available: getGalleries().filter(gallery => !assigned.has(gallery.id)).map(gallery => ({ id: gallery.id, title: gallery.title })),
    csrfToken: session.get("csrfToken") }, { headers: createAdminHeaders() });
}
export async function action({ request }: ActionFunctionArgs) {
  const session = await requireValidAdminSession(request);
  const headers = createAdminHeaders();
  try {
    const form = await validateSecureAdminMutation(request, session.get("csrfToken") || "");
    const intent = form.get("intent"), id = form.get("groupId") || "", galleryId = form.get("galleryId") || "";
    if (intent === "create") {
      const newId = createGroup(form.get("name") || "");
      return redirect("/admin/gallery-groups?group=" + newId, { status: 303, headers });
    }
    const group = getGroup(id);
    if (!group) throw new ClientToolsError("Groupe introuvable.", 404);
    switch (intent) {
      case "rename": renameGroup(id, form.get("name") || ""); break;
      case "attach": attachGallery(id, galleryId); break;
      case "detach": detachGallery(id, galleryId); break;
      case "allow": authorizeGroupGallery(id, galleryId, true); break;
      case "deny": authorizeGroupGallery(id, galleryId, false); break;
      case "up": moveGroupGallery(id, galleryId, -1); break;
      case "down": moveGroupGallery(id, galleryId, 1); break;
      case "code": {
        const code = generateGalleryCode().replace("PARALLAX-", "PARALLAX-GROUPE-");
        setGroupCode(id, hashGalleryCode(code), encryptGalleryCode(code));
        break;
      }
      case "revoke": setGroupCode(id, null, null); break;
      case "delete":
        if (form.get("confirm") !== group.name) throw new ClientToolsError("Saisissez le nom exact du groupe.");
        deleteGroup(id);
        return redirect("/admin/gallery-groups", { status: 303, headers });
      default: throw new ClientToolsError("Action inconnue.");
    }
    return redirect("/admin/gallery-groups?group=" + id, { status: 303, headers });
  } catch (error) {
    return Response.json({ error: error instanceof ClientToolsError ? error.message : "Impossible d'enregistrer." },
      { status: error instanceof ClientToolsError || error instanceof ActionSecurityError ? error.status : 400, headers });
  }
}

type Member = { id: string; title: string; authorized: boolean; status: string; expires_at: number | null };
type Data = { groups: { id: string; name: string; active: boolean; members: Member[] }[]; selectedId: string | null;
  code: string | null; available: { id: string; title: string }[]; csrfToken: string };

export default function GroupsPage() {
  const { groups, selectedId, code, available, csrfToken } = useLoaderData<Data>();
  const error = useActionData<{ error?: string }>();
  const busy = useNavigation().state !== "idle";
  const selected = groups.find(group => group.id === selectedId);
  const token = <input type="hidden" name="csrfToken" value={csrfToken} />;
  return <div className={styles.container}>
    <header className={styles.header}><div className={styles.headerLeft}><Link className={styles.backLink} to="/admin/galleries">← Galeries</Link><h1 className={styles.pageTitle}>Groupes clients</h1></div></header>
    <main className={styles.content}>
      {error?.error && <p role="alert" className={styles.alertError}>{error.error}</p>}
      <section className={styles.sectionCard}>
        <h2>Créer un groupe</h2>
        <Form method="post" className={toolsStyles.inlineForm}>{token}<input type="hidden" name="intent" value="create" />
          <input className={styles.input} name="name" aria-label="Nom du nouveau groupe" maxLength={150} required placeholder="Nom du client ou groupe" />
          <button className={styles.btn} disabled={busy}>Créer</button>
        </Form>
        {groups.length === 0 ? <p>Aucun groupe.</p> : <ul>{groups.map(group => <li key={group.id}><Link to={"?group=" + group.id} aria-current={selectedId === group.id ? "page" : undefined}>{group.name}</Link> · {group.members.length} galerie(s)</li>)}</ul>}
      </section>
      {selected && <section className={styles.sectionCard} key={selected.id}>
        <h2>{selected.name}</h2>
        <Form method="post" className={toolsStyles.inlineForm}>{token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="intent" value="rename" />
          <input className={styles.input} name="name" aria-label="Nom du groupe" defaultValue={selected.name} maxLength={150} required /><button className={styles.btn} disabled={busy}>Renommer</button>
        </Form>
        <h3>Code du groupe</h3>
        <p>{selected.active ? (code ? <code className={toolsStyles.code}>{code}</code> : "Code actif, révoquez-le ou renouvelez-le pour l'afficher.") : "Aucun code actif."}</p>
        <Form method="post" className={toolsStyles.inlineForm}>{token}<input type="hidden" name="groupId" value={selected.id} />
          <button className={styles.btn} name="intent" value="code" disabled={busy}>{selected.active ? "Renouveler le code" : "Activer le code de groupe"}</button>
          {selected.active && <button className={styles.btn} name="intent" value="revoke" disabled={busy}>Révoquer le code</button>}
        </Form>
        <h3>Galeries associées</h3>
        <p>L'accès via le groupe doit être autorisé pour chaque galerie. Les codes individuels restent valides.</p>
        {selected.members.length === 0 && <p>Aucune galerie associée.</p>}
        {selected.members.map((member, index) => <article className={toolsStyles.item} key={member.id}>
          <div className={toolsStyles.itemTitle}><Link to={"/admin/galleries/" + member.id}>{member.title}</Link><span>{member.authorized ? "Accès groupe autorisé" : "Accès groupe désactivé"} · {member.status === "published" && Number(member.expires_at) > Date.now() ? "Publiée" : "Indisponible côté client"}</span></div>
          <Form method="post" className={toolsStyles.inlineForm}>{token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="galleryId" value={member.id} />
            <button className={styles.btn} name="intent" value={member.authorized ? "deny" : "allow"} disabled={busy}>{member.authorized ? "Retirer l'accès groupe" : "Autoriser l'accès groupe"}</button>
            <button className={styles.btn} name="intent" value="up" disabled={busy || index === 0} aria-label={"Monter " + member.title}>↑</button>
            <button className={styles.btn} name="intent" value="down" disabled={busy || index === selected.members.length - 1} aria-label={"Descendre " + member.title}>↓</button>
            <button className={styles.btn} name="intent" value="detach" disabled={busy}>Détacher</button>
          </Form>
        </article>)}
        {available.length > 0 && <Form method="post" className={toolsStyles.inlineForm}>{token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="intent" value="attach" />
          <select className={styles.select} name="galleryId" aria-label="Galerie à rattacher" required defaultValue=""><option value="" disabled>Choisir une galerie</option>{available.map(gallery => <option key={gallery.id} value={gallery.id}>{gallery.title}</option>)}</select>
          <button className={styles.btn} disabled={busy}>Rattacher</button>
        </Form>}
        <details><summary>Supprimer le groupe</summary><p>Les galeries et les fichiers associés seront conservés.</p>
          <Form method="post" className={toolsStyles.inlineForm}>{token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="intent" value="delete" />
            <input className={styles.input} name="confirm" required aria-label="Confirmer le nom du groupe" placeholder={selected.name} /><button className={styles.btnDanger} disabled={busy}>Supprimer le groupe</button>
          </Form>
        </details>
      </section>}
    </main>
  </div>;
}
