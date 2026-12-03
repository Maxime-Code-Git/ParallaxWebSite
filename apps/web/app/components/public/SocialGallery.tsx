import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { SOCIAL_PLATFORMS, socialPosterUrl, type SocialGallery as SocialGalleryData, type SocialPost } from "../../lib/gallery-social.shared";
import styles from "./socialGallery.module.css";
import { usePhotoSwipe } from "./usePhotoSwipe";

function CopyText({ label, value, isEn }: { label: string; value: string; isEn: boolean }) {
  const [copied, setCopied] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  if (!value) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      const range = document.createRange();
      if (text.current) {
        range.selectNodeContents(text.current);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      }
    }
  };
  return (
    <div className={styles.copyField}>
      <div className={styles.copyHeader}><strong>{label}</strong><button type="button" onClick={copy}>{copied ? (isEn ? "Copied" : "Copié") : (isEn ? "Copy" : "Copier")}</button></div>
      <p ref={text}>{value}</p>
    </div>
  );
}

export function SocialPostCard({ post, base, isEn = false, canDownload = true, review }: { post: SocialPost; base: string; isEn?: boolean; canDownload?: boolean; review?: ReactNode }) {
  const [index, setIndex] = useState(0);
  const current = Math.min(index, post.assets.length - 1);
  const asset = post.assets[current];
  const vertical = ["Story", "Reel", "Short"].includes(post.format) || post.platform === "TikTok";
  const landscape = post.format === "Vidéo" && ["YouTube", "Facebook", "LinkedIn"].includes(post.platform);
  const viewer = useRef<HTMLDivElement>(null);
  const swipe = usePhotoSwipe(viewer, direction => {
    const next = current + direction;
    if (next < 0 || next >= post.assets.length) return false;
    setIndex(next);
    return true;
  }, post.assets.length > 1);
  const displayFormat = isEn ? ({ Publication: "Post", Carrousel: "Carousel", Vidéo: "Video" }[post.format] || post.format) : post.format;
  return (
    <article className={styles.post} data-platform={post.platform} data-format={post.format}>
      <div className={styles.postHeading}>
        <div><span className={styles.format}>{post.platform} · {displayFormat}</span><h3>{post.title}</h3></div>
        {canDownload && <a className={styles.download} href={`${base}/${post.id}`} download>{isEn ? "Download post" : "Télécharger le post"} ↓</a>}
      </div>
      {asset && (
        <div className={`${styles.media} ${vertical ? styles.vertical : landscape ? styles.landscape : ""}`}
          ref={viewer} {...swipe.touchHandlers}>
          {asset.type === "video" ? <video key={asset.id} src={`${base}/${post.id}/${asset.id}${asset.hasVideoPreview ? "?variant=preview" : ""}`} poster={socialPosterUrl(base, post.id, asset)} controls playsInline preload="none" /> :
            <img key={asset.id} src={`${base}/${post.id}/${asset.id}`} alt={asset.filename} loading="lazy" onLoad={swipe.onPhotoLoad} onError={swipe.onPhotoError} />}
          {post.assets.length > 1 && <>
            <span className={styles.counter}>{current + 1} / {post.assets.length}</span>
            <button type="button" className={`${styles.arrow} ${styles.prev}`} disabled={current === 0} aria-label={isEn ? "Previous media" : "Média précédent"} onClick={() => setIndex(current - 1)}>‹</button>
            <button type="button" className={`${styles.arrow} ${styles.next}`} disabled={current === post.assets.length - 1} aria-label={isEn ? "Next media" : "Média suivant"} onClick={() => setIndex(current + 1)}>›</button>
          </>}
        </div>
      )}
      {(post.account || post.caption || post.hashtags || post.notes) && <div className={styles.texts}>
        <CopyText label={isEn ? "Account" : "Compte"} value={post.account} isEn={isEn} />
        <CopyText label={isEn ? "Caption" : "Description"} value={post.caption} isEn={isEn} />
        <CopyText label="Hashtags" value={post.hashtags} isEn={isEn} />
        <CopyText label={isEn ? "Publishing notes" : "Instructions de publication"} value={post.notes} isEn={isEn} />
      </div>}
      {review}
    </article>
  );
}

export function SocialGallery({ social, base, lang = "fr", preview = false, renderReview }: { social?: SocialGalleryData; base: string; lang?: "fr" | "en"; preview?: boolean; renderReview?: (post: SocialPost) => ReactNode }) {
  const isEn = lang === "en";
  if (!social?.enabled) return null;
  const platforms = SOCIAL_PLATFORMS.filter(platform => social.posts.some(post => post.platform === platform) || social.descriptions[platform]);
  if (platforms.length === 0) return null;
  return (
    <section id="social-media" className={styles.section}>
      <details className={styles.outer}>
        <summary><span>{isEn ? "Social media" : "Réseaux sociaux"}</span><span className={styles.count}>{social.posts.length} {isEn ? (social.posts.length === 1 ? "post" : "posts") : (social.posts.length === 1 ? "publication" : "publications")}</span></summary>
        <div className={styles.platforms}>
          {platforms.map(platform => {
            const posts = social.posts.filter(post => post.platform === platform);
            return <details className={styles.platform} key={platform} data-platform={platform}>
              <summary><span>{platform}</span><span className={styles.count}>{posts.length}</span></summary>
              {social.descriptions[platform] && <p className={styles.platformDescription}>{social.descriptions[platform]}</p>}
              <div className={styles.grid}>{posts.map(post => <SocialPostCard key={post.id} post={post} base={base} isEn={isEn} canDownload={!preview} review={renderReview?.(post)} />)}</div>
            </details>;
          })}
        </div>
      </details>
    </section>
  );
}
