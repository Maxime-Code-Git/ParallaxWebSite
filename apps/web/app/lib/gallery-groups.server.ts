import { randomUUID } from "node:crypto";
import { getGalleryDb } from "./gallery-db.server";
import type { Gallery } from "./gallery.server";
import { ClientToolsError } from "./gallery-client-tools.shared";

export interface GalleryGroup {
  id: string;
  name: string;
  code_hash: string | null;
  code_encrypted: string | null;
  code_generation: string | null;
}
export interface GroupMember extends Gallery { authorized: number; sort_order: number }

export function getGroup(id: string) {
  return getGalleryDb().prepare("SELECT * FROM gallery_groups WHERE id=?").get(id) as unknown as GalleryGroup | undefined;
}

export function getGroups() {
  return getGalleryDb().prepare("SELECT * FROM gallery_groups ORDER BY name,id").all() as unknown as GalleryGroup[];
}

export function getGroupMembers(id: string, publicOnly = false) {
  return getGalleryDb().prepare(`SELECT g.*, m.authorized, m.sort_order FROM gallery_group_members m JOIN galleries g ON g.id=m.gallery_id
    WHERE m.group_id=? ${publicOnly ? "AND m.authorized=1 AND g.status='published' AND g.expires_at>?" : ""} ORDER BY m.sort_order,g.id`)
    .all(...(publicOnly ? [id, Date.now()] : [id])) as unknown as GroupMember[];
}

export function createGroup(name: string) {
  const id = randomUUID();
  renameGroup(id, name, true);
  return id;
}

export function renameGroup(id: string, name: string, create = false) {
  const title = name.trim();
  if (!title || title.length > 150) throw new ClientToolsError("Nom du groupe invalide.");
  const db = getGalleryDb();
  if (create) db.prepare("INSERT INTO gallery_groups(id,name) VALUES (?,?)").run(id, title);
  else db.prepare("UPDATE gallery_groups SET name=? WHERE id=?").run(title, id);
}

export function attachGallery(groupId: string, galleryId: string) {
  const db = getGalleryDb();
  if (!getGroup(groupId) || !db.prepare("SELECT id FROM galleries WHERE id=?").get(galleryId)) throw new ClientToolsError("Groupe ou galerie introuvable.", 404);
  const existing = db.prepare("SELECT group_id FROM gallery_group_members WHERE gallery_id=?").get(galleryId);
  if (existing) throw new ClientToolsError("Cette galerie appartient déjà à un groupe.", 409);
  db.prepare("INSERT INTO gallery_group_members(gallery_id,group_id,sort_order) VALUES (?,?,(SELECT COALESCE(MAX(sort_order),0)+1 FROM gallery_group_members WHERE group_id=?))")
    .run(galleryId, groupId, groupId);
}

export function detachGallery(groupId: string, galleryId: string) {
  getGalleryDb().prepare("DELETE FROM gallery_group_members WHERE group_id=? AND gallery_id=?").run(groupId, galleryId);
}

export function authorizeGroupGallery(groupId: string, galleryId: string, authorized: boolean) {
  getGalleryDb().prepare("UPDATE gallery_group_members SET authorized=? WHERE group_id=? AND gallery_id=?").run(Number(authorized), groupId, galleryId);
}

export function moveGroupGallery(groupId: string, galleryId: string, direction: -1 | 1) {
  const db = getGalleryDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const members = getGroupMembers(groupId);
    const index = members.findIndex(member => member.id === galleryId);
    if (index >= 0 && members[index + direction]) {
      const current = members[index];
      const next = members[index + direction];
      const update = db.prepare("UPDATE gallery_group_members SET sort_order=? WHERE group_id=? AND gallery_id=?");
      update.run(next.sort_order, groupId, current.id);
      update.run(current.sort_order, groupId, next.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function setGroupCode(id: string, codeHash: string | null, encrypted: string | null) {
  getGalleryDb().prepare("UPDATE gallery_groups SET code_hash=?, code_encrypted=?, code_generation=? WHERE id=?")
    .run(codeHash, encrypted, codeHash ? randomUUID() : null, id);
}

export function deleteGroup(id: string) {
  getGalleryDb().prepare("DELETE FROM gallery_groups WHERE id=?").run(id);
}
