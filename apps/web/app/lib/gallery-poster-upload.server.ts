import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { once } from "node:events";
import { finished } from "node:stream/promises";
import busboy from "busboy";
import sharp from "sharp";
import { imageProcessingLimiter } from "./media-image.server";
import { constantTimeEqual } from "./auth.server";

const MAX_FILE_SIZE = 60 * 1024 * 1024;
const MAX_PAYLOAD_SIZE = MAX_FILE_SIZE + 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

export class PosterUploadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "PosterUploadError";
  }
}

export async function parseMultipartUpload(
  request: Request,
  contentType: string,
  tempDirectory: string,
  expectedCsrfToken: string
): Promise<string> {
  if (!request.body) throw new PosterUploadError("Corps de requête manquant.", 400);

  const reader = request.body.getReader();
  const state: {
    activeWriteStream: fs.WriteStream | null;
    fileWritePromise: Promise<void> | null;
  } = {
    activeWriteStream: null,
    fileWritePromise: null,
  };
  let uploadedFilePath: string | null = null;
  let fileCount = 0;
  let settled = false;
  let resolveParser!: () => void;
  let rejectParser!: (error: Error) => void;
  let receivedCsrf = "";
  let totalBytes = 0;

  const parserDone = new Promise<void>((resolve, reject) => {
    resolveParser = resolve;
    rejectParser = reject;
  });
  void parserDone.catch(() => undefined);

  const parser = busboy({
    headers: { "content-type": contentType },
    limits: {
      files: 1,
      fields: 2,
      fileSize: MAX_FILE_SIZE,
    },
  });

  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    state.activeWriteStream?.destroy();
    rejectParser(error);
  };

  parser.on("field", (name, value) => {
    if (name === "csrfToken") {
      receivedCsrf = value;
    }
  });

  parser.on("file", (fieldName, file, info) => {
    fileCount += 1;
    if (fieldName !== "file" || fileCount !== 1) {
      file.resume();
      fail(new PosterUploadError("Un seul fichier d'image est autorisé.", 400));
      return;
    }

    if (!ALLOWED_MIME_TYPES.has(info.mimeType)) {
      file.resume();
      fail(new PosterUploadError(`Format non supporté (${info.mimeType}). Formats autorisés : JPEG, PNG, WebP, AVIF.`, 415));
      return;
    }

    const tempPath = path.join(tempDirectory, `${crypto.randomUUID()}.upload`);
    const writeStream = fs.createWriteStream(tempPath, { flags: "wx", mode: 0o600 });
    state.activeWriteStream = writeStream;

    file.on("limit", () => {
      fail(new PosterUploadError("Le fichier dépasse la limite autorisée de 60 Mio.", 413));
    });
    file.on("error", () => {
      fail(new PosterUploadError("Erreur lors de la lecture du flux de téléversement.", 400));
    });
    writeStream.on("error", () => {
      fail(new PosterUploadError("Erreur d'écriture du fichier temporaire.", 500));
    });

    state.fileWritePromise = finished(writeStream).then(() => {
      uploadedFilePath = tempPath;
      state.activeWriteStream = null;
    });

    void state.fileWritePromise.catch((err) => {
      fail(err instanceof PosterUploadError ? err : new PosterUploadError("Erreur d'écriture temporaire.", 500));
    });

    file.pipe(writeStream);
  });

  parser.on("close", () => {
    void (async () => {
      try {
        if (state.fileWritePromise) await state.fileWritePromise;
        if (fileCount !== 1 || !uploadedFilePath) {
          throw new PosterUploadError("Le formulaire doit contenir exactement un fichier.", 400);
        }
        if (!receivedCsrf || !expectedCsrfToken || !constantTimeEqual(receivedCsrf, expectedCsrfToken)) {
          throw new PosterUploadError("Jeton de sécurité CSRF invalide.", 403);
        }
        if (!settled) {
          settled = true;
          resolveParser();
        }
      } catch (err: unknown) {
        fail(err instanceof Error ? err : new PosterUploadError("Échec du téléversement.", 400));
      }
    })();
  });

  try {
    while (!settled) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.length;
      if (totalBytes > MAX_PAYLOAD_SIZE) {
        fail(new PosterUploadError("Charge utile trop volumineuse.", 413));
        break;
      }

      if (!parser.write(Buffer.from(value))) {
        await Promise.race([once(parser, "drain"), parserDone]);
      }
    }

    if (!settled) parser.end();
    await parserDone;
    return uploadedFilePath!;
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    parser.destroy();
    state.activeWriteStream?.destroy();
    if (state.fileWritePromise) await state.fileWritePromise.catch(() => undefined);
    await parserDone.catch(() => undefined);
    throw err;
  } finally {
    reader.releaseLock();
  }
}


export const MAX_POSTER_PIXELS = 120_000_000;
const MAX_POSTER_SIDE = 20_000;
const POSTER_DIMENSIONS_ERROR = "Image trop grande : maximum 120 mégapixels et 20 000 pixels par côté.";

export async function validatePosterImage(uploadedPath: string): Promise<void> {
  const meta = await imageProcessingLimiter.run(async () => {
    return sharp(uploadedPath, { limitInputPixels: MAX_POSTER_PIXELS }).metadata().catch((err: unknown) => {
      if (err instanceof Error && /pixel limit/i.test(err.message)) throw new PosterUploadError(POSTER_DIMENSIONS_ERROR, 413);
      throw new PosterUploadError("Le fichier image est invalide ou illisible.", 415);
    });
  });
  const isAvif = meta.format === "heif" && meta.compression === "av1";
  if ((!meta.format || !["jpeg", "png", "webp", "avif"].includes(meta.format)) && !isAvif) {
    throw new PosterUploadError("Contenu de fichier image invalide.", 415);
  }
  const { width = 0, height = 0 } = meta;
  if (!width || !height || (meta.pages ?? 1) > 1) throw new PosterUploadError("Une image fixe et lisible est requise.", 415);
  if (width * height > MAX_POSTER_PIXELS || Math.max(width, height) > MAX_POSTER_SIDE) {
    throw new PosterUploadError(POSTER_DIMENSIONS_ERROR, 413);
  }
}
