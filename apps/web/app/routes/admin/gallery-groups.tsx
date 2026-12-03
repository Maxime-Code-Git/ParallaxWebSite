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
  const requestedGroup = new URL(request.url).searchParams.get("group");
  const selected = getGroup(requestedGroup ?? groups[0]?.id ?? "");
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
  const primary = styles.btn + " " + styles.btnPrimary;
  const secondary = styles.btn + " " + styles.btnSecondary;
  const danger = styles.btn + " " + styles.btnDanger;

  return <div className={styles.container}>
    <header className={styles.header}>
      <div className={styles.headerLeft}>
        <Link className={styles.backLink} to="/admin/galleries">← Galeries</Link>
        <h1 className={styles.pageTitle}>Groupes clients</h1>
      </div>
    </header>
    <main className={styles.content}>
      {error?.error && <p role="alert" className={styles.alertError}>{error.error}</p>}
      <div className={toolsStyles.groupsLayout}>
        <section className={toolsStyles.groupSidebar} aria-label="Liste des groupes">
          <h2>Mes groupes <span className={toolsStyles.countBadge}>{groups.length}</span></h2>
          <div className={toolsStyles.groupList}>
            {groups.length === 0 && <p className={toolsStyles.muted}>Aucun groupe pour le moment.</p>}
            {groups.map(group => <Link key={group.id} to={selectedId === group.id ? "?group=" : "?group=" + group.id}
              className={toolsStyles.groupLink} aria-expanded={selectedId === group.id}>
              <span className={toolsStyles.folderIcon} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M3 7V5h7l2 3h9v12H3z" /></svg></span>
              <span className={toolsStyles.groupLinkText}>
                <strong>{group.name}</strong>
                <span>{group.members.length} galerie{group.members.length === 1 ? "" : "s"} · {group.active ? "Code actif" : "Code inactif"}</span>
              </span>
              <span className={toolsStyles.chevron} aria-hidden="true">›</span>
            </Link>)}
          </div>
          <Form method="post" className={toolsStyles.createForm}>
            {token}<input type="hidden" name="intent" value="create" />
            <label htmlFor="new-group-name">Créer un groupe</label>
            <input id="new-group-name" className={styles.input} name="name" aria-label="Nom du nouveau groupe" maxLength={150} required placeholder="Nom du client ou groupe" />
            <button type="submit" className={primary} disabled={busy}>Créer</button>
          </Form>
        </section>

        {selected ? <section className={toolsStyles.groupSettings} key={selected.id} aria-label={"Paramètres de " + selected.name}>
          <div className={toolsStyles.groupHeading}>
            <div className={toolsStyles.groupIdentity}>
              <span className={toolsStyles.folderIcon} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M3 7V5h7l2 3h9v12H3z" /></svg></span>
              <div><h2>{selected.name}</h2><p>{selected.members.length} galerie{selected.members.length === 1 ? " associée" : "s associées"}</p></div>
            </div>
            <span className={selected.active ? toolsStyles.enabledBadge : toolsStyles.disabledBadge}>{selected.active ? "Accès actif" : "Accès inactif"}</span>
          </div>
          <Form method="post" className={toolsStyles.inlineForm}>
            {token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="intent" value="rename" />
            <input className={styles.input} name="name" aria-label="Nom du groupe" defaultValue={selected.name} maxLength={150} required />
            <button type="submit" className={secondary} disabled={busy}>Renommer</button>
          </Form>

          <section className={toolsStyles.settingsSection}>
            <div className={toolsStyles.sectionHeading}>
              <div><h3>Code du groupe</h3><p className={toolsStyles.muted}>Permettre au client d'accéder aux galeries autorisées.</p></div>
              <Form method="post">
                {token}<input type="hidden" name="groupId" value={selected.id} />
                <button type="submit" role="switch" aria-label="Code de groupe" aria-checked={selected.active} className={toolsStyles.switchButton}
                  name="intent" value={selected.active ? "revoke" : "code"} disabled={busy}>
                  <span>{selected.active ? "Activé" : "Désactivé"}</span><span className={toolsStyles.switchTrack} aria-hidden="true" />
                </button>
              </Form>
            </div>
            {selected.active ? <div className={toolsStyles.codePanel}>
              {code ? <code className={toolsStyles.code}>{code}</code> : <p>Code actif, renouvelez-le pour l'afficher.</p>}
              <Form method="post">
                {token}<input type="hidden" name="groupId" value={selected.id} />
                <button type="submit" className={secondary} name="intent" value="code" disabled={busy}>Renouveler le code</button>
              </Form>
            </div> : <p className={toolsStyles.muted}>Aucun code actif.</p>}
          </section>

          <section className={toolsStyles.settingsSection}>
            <h3>Galeries associées</h3>
            <p className={toolsStyles.muted}>Autorisez l'accès au groupe pour chaque galerie. Les codes individuels restent valides.</p>
            <div className={toolsStyles.memberList}>
              {selected.members.length === 0 && <p className={toolsStyles.muted}>Aucune galerie associée.</p>}
              {selected.members.map((member, index) => <article className={toolsStyles.groupMember} key={member.id}>
                <div className={toolsStyles.memberHead}>
                  <div>
                    <Link className={toolsStyles.memberTitle} to={"/admin/galleries/" + member.id}>{member.title}</Link>
                    <span className={toolsStyles.muted}>{member.status === "published" && Number(member.expires_at) > Date.now() ? "Publiée" : "Indisponible côté client"}</span>
                  </div>
                  <span className={member.authorized ? toolsStyles.enabledBadge : toolsStyles.disabledBadge}>{member.authorized ? "Accès groupe autorisé" : "Accès groupe désactivé"}</span>
                </div>
                <Form method="post" className={toolsStyles.memberActions}>
                  {token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="galleryId" value={member.id} />
                  <button type="submit" role="switch" aria-label={"Accès groupe " + member.title} aria-checked={member.authorized} className={toolsStyles.switchButton}
                    name="intent" value={member.authorized ? "deny" : "allow"} disabled={busy}>
                    <span>Accès groupe</span><span className={toolsStyles.switchTrack} aria-hidden="true" />
                  </button>
                  <div className={toolsStyles.reorderActions}>
                    <button type="submit" className={secondary + " " + toolsStyles.iconButton} name="intent" value="up" disabled={busy || index === 0} aria-label={"Monter " + member.title}>↑</button>
                    <button type="submit" className={secondary + " " + toolsStyles.iconButton} name="intent" value="down" disabled={busy || index === selected.members.length - 1} aria-label={"Descendre " + member.title}>↓</button>
                    <button type="submit" className={danger + " " + styles.btnSmall} name="intent" value="detach" disabled={busy}>Détacher</button>
                  </div>
                </Form>
              </article>)}
            </div>
            {available.length > 0 && <Form method="post" className={toolsStyles.inlineForm}>
              {token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="intent" value="attach" />
              <select className={styles.select} name="galleryId" aria-label="Galerie à rattacher" required defaultValue=""><option value="" disabled>Choisir une galerie</option>{available.map(gallery => <option key={gallery.id} value={gallery.id}>{gallery.title}</option>)}</select>
              <button type="submit" className={primary} disabled={busy}>Rattacher</button>
            </Form>}
          </section>
          <details className={toolsStyles.deleteGroup}>
            <summary>Supprimer le groupe</summary><p className={toolsStyles.muted}>Les galeries et les fichiers associés seront conservés.</p>
            <Form method="post" className={toolsStyles.inlineForm}>
              {token}<input type="hidden" name="groupId" value={selected.id} /><input type="hidden" name="intent" value="delete" />
              <input className={styles.input} name="confirm" required aria-label="Confirmer le nom du groupe" placeholder={selected.name} /><button type="submit" className={danger} disabled={busy}>Supprimer le groupe</button>
            </Form>
          </details>
        </section> : <section className={toolsStyles.groupSettings}><h2>{groups.length > 0 ? "Choisir un groupe" : "Créer votre premier groupe"}</h2><p className={toolsStyles.muted}>Retrouvez ici les galeries associées et les paramètres d'accès.</p></section>}
      </div>
    </main>
  </div>;
}
