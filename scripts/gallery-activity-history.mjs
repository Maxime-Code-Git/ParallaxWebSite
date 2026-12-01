import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { parseEnv, stripVTControlCharacters } from "node:util";

function snapshot(logPath, destination) {
  const directory = path.dirname(logPath);
  const basename = path.basename(logPath);
  const rotated = fs.readdirSync(directory).filter(name => name.startsWith(`${basename}.`) && /^\d+(?:\.(?:gz|bz2))?$/.test(name.slice(basename.length + 1)));
  rotated.sort((a, b) => Number.parseInt(b.slice(basename.length + 1)) - Number.parseInt(a.slice(basename.length + 1)));
  const files = [...rotated, basename];
  const capturedAt = Date.now();
  fs.mkdirSync(destination, { mode: 0o700 });
  for (const name of files) {
    const source = path.join(directory, name);
    if (!fs.lstatSync(source).isFile()) throw Error("Journal non régulier.");
    fs.copyFileSync(source, path.join(destination, name));
    fs.chmodSync(path.join(destination, name), 0o600);
  }
  fs.writeFileSync(path.join(destination, "snapshot.json"), JSON.stringify({ capturedAt, files }), { mode: 0o600 });
  console.log(`${files.length} journal(aux) sauvegardé(s) dans ${destination}`);
}

function parseLine(raw) {
  const line = stripVTControlCharacters(raw);
  // react-router-serve uses Morgan's dev format (no timestamp).
  const match = line.match(/^(?:(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\s+)?GET\s+(\/\S+)\s+200\s/);
  if (!match) return null;
  let url;
  try { url = new URL(match[2], "http://localhost"); } catch { return null; }
  const pathname = url.pathname.replace(/\.data$/, "").replace(/\/$/, "");
  const visit = pathname.match(/^\/(?:fr\/galerie|en\/gallery)\/([\w-]+)$/);
  const archive = pathname.match(/^\/api\/gallery\/([\w-]+)\/download$/);
  const original = pathname.match(/^\/api\/gallery\/([\w-]+)\/download\/original\/([\w-]+)$/);
  const social = pathname.match(/^\/api\/gallery\/([\w-]+)\/social\/([\w-]+)$/);
  const date = match[1] ? Date.parse(match[1]) : null;
  const occurredAt = date !== null && Number.isFinite(date) ? date : null;
  if (visit) return { publicId: visit[1], kind: "visit", occurredAt, line };
  if (archive && ["all", "photos", "videos"].includes(url.searchParams.get("type"))) return { publicId: archive[1], kind: url.searchParams.get("type"), occurredAt, line };
  if (original) return { publicId: original[1], kind: "original", mediaId: original[2], occurredAt, line };
  if (social) return { publicId: social[1], kind: "social", postId: social[2], occurredAt, line };
  return null;
}

async function* lines(file) {
  if (file.endsWith(".bz2")) {
    const child = spawn("bzip2", ["-dc", file], { stdio: ["ignore", "pipe", "inherit"] });
    const finished = new Promise((resolve, reject) => { child.on("error", reject); child.on("close", code => code === 0 ? resolve() : reject(Error("Décompression bzip2 échouée."))); });
    void finished.catch(() => undefined);
    yield* createInterface({ input: child.stdout, crlfDelay: Infinity });
    await finished;
  } else {
    const fileStream = fs.createReadStream(file);
    const stream = file.endsWith(".gz") ? fileStream.pipe(createGunzip()) : fileStream;
    yield* createInterface({ input: stream, crlfDelay: Infinity });
  }
}

async function importHistory(directory, envFile) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "snapshot.json"), "utf8"));
  const config = parseEnv(fs.readFileSync(envFile, "utf8"));
  if (!config.GALLERY_DB_PATH || !path.isAbsolute(config.GALLERY_DB_PATH) || !fs.existsSync(config.GALLERY_DB_PATH)) throw Error("Base galerie introuvable.");
  const db = new DatabaseSync(config.GALLERY_DB_PATH);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");
  try {
    const schema = db.prepare("SELECT applied_at FROM gallery_schema WHERE version=8").get();
    if (!schema || !Number.isFinite(manifest.capturedAt) || manifest.capturedAt > schema.applied_at) throw Error("L'historique doit être sauvegardé avant la première activation des statistiques.");
    const gallery = db.prepare("SELECT id FROM galleries WHERE public_id=?");
    const media = db.prepare("SELECT media_type, original_filename FROM gallery_media WHERE gallery_id=? AND id=?");
    const post = db.prepare("SELECT platform, title FROM gallery_social_posts WHERE gallery_id=? AND id=?");
    const insert = db.prepare("INSERT INTO gallery_activity (gallery_id,kind,label,item_count,occurred_at,status,legacy_key) VALUES (?,?,?,?,?,'historical',?) ON CONFLICT(legacy_key) DO NOTHING");
    const occurrences = new Map();
    let added = 0, duplicate = 0, missing = 0;
    for (const name of manifest.files) {
      if (typeof name !== "string" || path.basename(name) !== name || !fs.lstatSync(path.join(directory, name)).isFile()) throw Error("Journal de sauvegarde invalide.");
      for await (const line of lines(path.join(directory, name))) {
        const event = parseLine(line);
        if (!event) continue;
        const row = gallery.get(event.publicId);
        if (!row) { missing++; continue; }
        const digest = createHash("sha256").update(event.line).digest("hex");
        const occurrence = (occurrences.get(digest) || 0) + 1;
        occurrences.set(digest, occurrence);
        let kind = event.kind, label = null, count = null;
        if (event.mediaId) {
          const item = media.get(row.id, event.mediaId);
          if (item) { kind = item.media_type; label = item.original_filename; }
          else label = "Fichier supprimé ou inconnu";
          count = 1;
        } else if (event.postId) {
          const item = post.get(row.id, event.postId);
          label = item ? `${item.platform} · ${item.title}` : "Publication supprimée ou inconnue";
        }
        if (insert.run(row.id, kind, label, count, event.occurredAt, `${digest}:${occurrence}`).changes) added++;
        else duplicate++;
      }
    }
    console.log(`${added} événements récupérés, ${duplicate} déjà présents, ${missing} liés à des galeries absentes.`);
  } finally { db.close(); }
}

const [command, first, second] = process.argv.slice(2);
try {
  if (command === "snapshot" && first && second) snapshot(first, second);
  else if (command === "import" && first) await importHistory(first, second || path.join(os.homedir(), ".config/parallax/production.env"));
  else throw Error("Usage : gallery-activity-history.mjs snapshot <journal> <dossier> | import <dossier> [production.env]");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
