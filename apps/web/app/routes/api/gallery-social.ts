import { Readable } from "node:stream";
import type { LoaderFunctionArgs } from "react-router";
import yazl from "yazl";
import { requireGalleryAccess, GALLERY_PRIVATE_HEADERS } from "../../lib/gallery-auth.server";
import { requireValidAdminSession, createAdminHeaders } from "../../lib/admin-auth.server";
import { getPublishedSocialPost, getSocialPost, openSocialAsset, openSocialVideoPreview, openSocialVideoPoster, openSocialVideoCover, socialCoverEntries } from "../../lib/gallery-social.server";
import { buildContentDisposition, parseRangeHeader, type SecureMediaHandle } from "../../lib/media-utils.server";
import type { SocialPost } from "../../lib/gallery-social.shared";
import { trackGalleryDownload } from "../../lib/gallery-activity.server";

let activeDownloads = 0;

function postText(post: SocialPost) {
  return [post.title, [post.platform, post.format].join(" · "), post.account, post.caption, post.hashtags, post.notes].filter(Boolean).join("\n\n");
}

function downloadPost(request: Request, galleryId: string, post: SocialPost, headers: HeadersInit, admin: boolean): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/zip");
  responseHeaders.set("Content-Disposition", buildContentDisposition("attachment", `${post.platform}-${post.title}.zip`));
  if (request.method === "HEAD") return new Response(null, { headers: responseHeaders });
  if (activeDownloads >= 3) return new Response("Réessayez dans quelques instants.", { status: 503, headers });
  const zip = new yazl.ZipFile();
  const output = zip.outputStream as Readable;
  const streams = new Set<Readable>();
  activeDownloads++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeDownloads--;
    for (const stream of streams) stream.destroy();
    request.signal.removeEventListener("abort", abort);
  };
  const abort = () => output.destroy();
  output.once("close", release);
  output.once("end", release);
  output.once("error", release);
  zip.on("error", error => output.destroy(error));
  request.signal.addEventListener("abort", abort, { once: true });
  const addEntry = (filename: string, size: number, open: () => SecureMediaHandle) => {
    zip.addReadStreamLazy(filename, { compress: false, size }, callback => {
      try {
        if (released || request.signal.aborted) throw new Error("Téléchargement annulé.");
        const handle = open();
        if (handle.size !== size) {
          handle.close();
          throw new Error("Le fichier a changé.");
        }
        const stream = handle.createReadStream();
        streams.add(stream);
        stream.once("close", () => streams.delete(stream));
        callback(null, stream);
      } catch (error) {
        callback(error, null as unknown as NodeJS.ReadableStream);
      }
    });
  };
  for (const [index, asset] of post.assets.entries()) {
    const filename = asset.filename.replace(/[\r\n\\/:]/g, "_");
    addEntry(`${String(index + 1).padStart(2, "0")}-${filename}`, asset.size, () => openSocialAsset(galleryId, post.id, asset));
  }
  for (const cover of socialCoverEntries(post)) {
    addEntry(cover.filename, cover.size, () => openSocialVideoCover(galleryId, post.id, cover.assetId));
  }
  zip.addBuffer(Buffer.from(postText(post), "utf8"), "publication.txt");
  zip.end();
  if (request.signal.aborted) abort();
  const body = Readable.toWeb(output) as ReadableStream;
  return new Response(admin ? body : trackGalleryDownload(request, body, {
    galleryId, kind: "social", label: `${post.platform} · ${post.title}`, itemCount: post.assets.length + socialCoverEntries(post).length,
  }), { headers: responseHeaders });
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const admin = Boolean(params.id);
  const headers = admin ? createAdminHeaders() : GALLERY_PRIVATE_HEADERS;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers });
  let galleryId: string;
  if (admin) {
    await requireValidAdminSession(request);
    galleryId = params.id!;
  } else {
    const { gallery } = await requireGalleryAccess(request, params.publicId || "", undefined, true);
    galleryId = gallery.id;
  }
  let post: SocialPost | undefined;
  try {
    post = admin
      ? getSocialPost(galleryId, params.postId || "")
      : getPublishedSocialPost(galleryId, params.postId || "");
  } catch {
    return new Response(null, { status: 404, headers });
  }
  if (!post) return new Response(null, { status: 404, headers });
  if (!params.assetId) return downloadPost(request, galleryId, post, headers, admin);
  const asset = post.assets.find(item => item.id === params.assetId);
  if (!asset) return new Response(null, { status: 404, headers });
  try {
    const variant = new URL(request.url).searchParams.get("variant");
    const usePreview = asset.type === "video" && variant === "preview";
    const usePoster = variant === "poster";
    if (usePoster && asset.type !== "video") return new Response(null, { status: 404, headers });
    const handle = usePoster ? await openSocialVideoPoster(galleryId, post.id, asset)
      : usePreview ? openSocialVideoPreview(galleryId, post.id, asset.id)
      : openSocialAsset(galleryId, post.id, asset);
    const rangeHeader = request.headers.get("Range");
    const range = parseRangeHeader(rangeHeader, handle.size);
    const responseHeaders = new Headers(headers);
    responseHeaders.set("Content-Type", usePoster ? "image/jpeg" : usePreview ? "video/mp4" : asset.mime);
    responseHeaders.set("Content-Disposition", buildContentDisposition("inline", usePoster ? "cover.jpg" : asset.filename));
    responseHeaders.set("Accept-Ranges", "bytes");
    if (rangeHeader && !range) {
      handle.close();
      responseHeaders.set("Content-Range", `bytes */${handle.size}`);
      return new Response(null, { status: 416, headers: responseHeaders });
    }
    if (range) responseHeaders.set("Content-Range", `bytes ${range.start}-${range.end}/${handle.size}`);
    responseHeaders.set("Content-Length", String(range ? range.end - range.start + 1 : handle.size));
    if (request.method === "HEAD") {
      handle.close();
      return new Response(null, { status: range ? 206 : 200, headers: responseHeaders });
    }
    const stream = handle.createReadStream(range || undefined);
    const abort = () => stream.destroy();
    request.signal.addEventListener("abort", abort, { once: true });
    stream.once("close", () => request.signal.removeEventListener("abort", abort));
    if (request.signal.aborted) abort();
    return new Response(Readable.toWeb(stream) as ReadableStream, { status: range ? 206 : 200, headers: responseHeaders });
  } catch {
    return new Response(null, { status: 404, headers });
  }
}
