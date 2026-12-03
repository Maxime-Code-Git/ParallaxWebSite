import { useState, type FormEvent } from "react";
import { reviewStatus, type ClientReview, type ReviewDecision } from "../../lib/gallery-client-tools.shared";
import styles from "../../routes/public/gallery.module.css";

export function GalleryReviewControl({ review, lang, publicId, csrfToken, onSaved }: {
  review: ClientReview; lang: "fr" | "en"; publicId: string; csrfToken: string; onSaved: (review: ClientReview) => void;
}) {
  const isEn = lang === "en";
  const [decision, setDecision] = useState<ReviewDecision>("approved");
  const [comment, setComment] = useState("");
  const [timecode, setTimecode] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setMessage("");
    try {
      const result = await fetch("/api/gallery/" + publicId + "/review", {
        method: "POST",
        body: new URLSearchParams({ csrfToken, kind: review.kind, id: review.id, revision: String(review.revision),
          decision, comment: decision === "changes" ? comment : "", timecode: decision === "changes" ? timecode : "" }),
      });
      if (!result.ok) throw new Error("Unable to save");
      const data = await result.json() as { review: ClientReview };
      onSaved(data.review);
      setMessage(isEn ? "Your decision has been saved." : "Votre décision a été enregistrée.");
    } catch {
      setMessage(isEn ? "Could not save your decision. Reload the page and try again." : "Impossible d'enregistrer votre décision. Rechargez la page et réessayez.");
    } finally { setPending(false); }
  }
  return <details className={styles.reviewControl} onKeyDown={event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.stopPropagation();
  }}>
    <summary>{reviewStatus(review.decision, lang)}</summary>
    {review.decision ? <>
      {review.comment && <p>{review.comment}</p>}
      {review.timecode && <p>{review.timecode}</p>}
    </> : <form onSubmit={submit} className={styles.reviewForm}>
      <label>{isEn ? "Decision" : "Décision"}<select value={decision} onChange={event => setDecision(event.target.value as ReviewDecision)}>
        <option value="approved">{isEn ? "Approve" : "Valider"}</option>
        <option value="changes">{isEn ? "Request changes" : "Demander une modification"}</option>
      </select></label>
      {decision === "changes" && <>
        <label>{isEn ? "Comment" : "Commentaire"}<textarea required maxLength={2000} value={comment} onChange={event => setComment(event.target.value)} rows={3} /></label>
        {review.kind === "video" && <label>{isEn ? "Timecode (optional)" : "Repère temporel (facultatif)"}<input value={timecode} placeholder="01:23" pattern="[0-9]{1,3}:[0-5][0-9](:[0-5][0-9])?" onChange={event => setTimecode(event.target.value)} /></label>}
      </>}
      <button type="submit" className={styles.btnDownload} disabled={pending}>{isEn ? "Save decision" : "Enregistrer la décision"}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </details>;
}
