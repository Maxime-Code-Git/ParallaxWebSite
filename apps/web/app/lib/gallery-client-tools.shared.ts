export type ReviewKind = "photo" | "video" | "social";
export type ReviewDecision = "approved" | "changes";
export interface ClientReview {
  id: string;
  kind: ReviewKind;
  title: string;
  revision: number;
  decision: ReviewDecision | null;
  comment: string;
  timecode: string;
}

export function formatGalleryDate(date: string, lang: "fr" | "en") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const parsed = new Date(date + "T12:00:00Z");
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-BE" : "en-GB", {
    dateStyle: "long", timeZone: "UTC",
  }).format(parsed);
}

export function reviewStatus(decision: ReviewDecision | null, lang: "fr" | "en") {
  if (decision === "approved") return lang === "en" ? "Approved" : "Validé";
  if (decision === "changes") return lang === "en" ? "Changes requested" : "Modification demandée";
  return lang === "en" ? "Awaiting approval" : "En attente de validation";
}

export class ClientToolsError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}
