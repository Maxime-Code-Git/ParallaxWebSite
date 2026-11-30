export const SOCIAL_FORMATS = {
  Instagram: ["Publication", "Carrousel", "Reel", "Story"],
  Facebook: ["Publication", "Carrousel", "Vidéo", "Story"],
  TikTok: ["Vidéo", "Carrousel"],
  LinkedIn: ["Publication", "Carrousel", "Vidéo"],
  YouTube: ["Vidéo", "Short"],
} as const;

export type SocialPlatform = keyof typeof SOCIAL_FORMATS;
export const SOCIAL_PLATFORMS = Object.keys(SOCIAL_FORMATS) as SocialPlatform[];

export interface SocialAsset {
  id: string;
  filename: string;
  mime: string;
  type: "photo" | "video";
  size: number;
  hasVideoPreview?: boolean;
  customCover?: { size: number; revision: string };
}

export function socialPosterUrl(base: string, postId: string, asset: SocialAsset): string {
  const revision = asset.customCover ? `&cover=${encodeURIComponent(asset.customCover.revision)}` : "";
  return `${base}/${postId}/${asset.id}?variant=poster${revision}`;
}

export interface SocialPost {
  id: string;
  platform: SocialPlatform;
  format: string;
  title: string;
  caption: string;
  hashtags: string;
  account: string;
  notes: string;
  status: "draft" | "published" | "archived";
  assets: SocialAsset[];
}

export interface SocialGallery {
  enabled: boolean;
  descriptions: Partial<Record<SocialPlatform, string>>;
  posts: SocialPost[];
}
