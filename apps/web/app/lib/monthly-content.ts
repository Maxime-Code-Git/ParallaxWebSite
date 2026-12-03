import type { MonthlyContent, MonthlyProduction, MonthlySocial } from "@parallax/shared";

export const monthlyPaths = { fr: "/fr/creation-contenu-mensuelle", en: "/en/monthly-content-creation" };
const text = (fr: string, en: string) => ({ fr, en });
const number = (value: number) => text(String(value), String(value));

const production: MonthlyProduction[] = [
  { title: text("Essentiel", "Essential"), priceCents: 50000, sessions: number(1), shoot: text("Jusqu’à 2 h", "Up to 2 hours"), photos: number(15), videos: number(1) },
  { title: text("Régulier", "Regular"), priceCents: 95000, sessions: number(1), shoot: text("Jusqu’à 3 h", "Up to 3 hours"), photos: number(30), videos: number(3) },
  { title: text("Premium", "Premium"), priceCents: 160000, sessions: number(2), shoot: text("2 × 3 h", "2 × 3 hours"), photos: number(50), videos: number(5) },
];
const includedSocial = { copy: text("Inclus", "Included"), approval: text("1 cycle/mois", "1 round/month") };
const social: MonthlySocial[] = [
  { title: text("Diffusion", "Publishing"), priceCents: 15000, posts: number(4), networks: number(1), ...includedSocial,
    calendar: text("Dates validées", "Approved dates"), performance: text("—", "—"), followUp: text("E-mail", "Email"),
    scope: text("Descriptions courtes à partir des contenus et dates fournis, programmation et vérification de mise en ligne.", "Short captions based on supplied content and dates, scheduling and checking that posts go live.") },
  { title: text("Éditorial", "Editorial"), priceCents: 25000, posts: number(8), networks: number(2), ...includedSocial,
    calendar: text("Mensuel", "Monthly"), performance: text("—", "—"), followUp: text("E-mail", "Email"),
    scope: text("Planification des thèmes, rédaction des légendes, proposition des dates et diffusion du calendrier validé.", "Content theme planning, caption writing, suggested posting dates and publishing according to the approved calendar.") },
  { title: text("Pilotage", "Management"), priceCents: 40000, posts: number(12), networks: number(2), ...includedSocial,
    calendar: text("Mensuel", "Monthly"), performance: text("Bilan et conseils", "Review and advice"), followUp: text("Visio 30 min/mois", "30-minute video meeting/month"),
    scope: text("Calendrier et diffusion, analyse mensuelle de la portée, des interactions et des vues disponibles, recommandations et échange de suivi.", "Calendar and publishing, monthly review of available reach, engagement and views, recommendations and a follow-up discussion.") },
];

export const defaultMonthlyContent: MonthlyContent = {
  title: text("Création de contenu mensuelle", "Monthly content creation"),
  subtitle: text("Photographie et vidéo pour les entreprises et les marques", "Photography and video for businesses and brands"),
  intro: text("Des contenus professionnels prêts à l'utilisation, produits chaque mois selon votre identité visuelle et vos objectifs de communication.", "Professional, ready-to-use content produced each month to match your visual identity and communication goals."),
  seoTitle: text("Création de contenu mensuelle à Bruxelles", "Monthly content creation in Brussels"),
  seoDescription: text("Formules mensuelles de photographie et vidéo pour entreprises et marques à Bruxelles, Uccle, Nivelles, Ath et en Belgique. Gestion des publications en option.", "Monthly photography and video packages for businesses and brands in Brussels, Uccle, Nivelles, Ath and across Belgium. Optional social media publishing."),
  linkLabel: text("Découvrir nos offres mensuelles", "Explore our monthly packages"),
  quoteLabel: text("Parlons de votre projet", "Let's discuss your project"),
  productionTitle: text("Production mensuelle", "Monthly production"),
  included: text("Chaque formule comprend le brief mensuel, la préparation créative, la réalisation photo et vidéo, la sélection, la retouche, le montage, une série de corrections consolidées sur les vidéos dans le brief convenu et la livraison numérique adaptée aux réseaux.", "Each package includes a monthly brief, creative preparation, photography and video production, selection, retouching, editing, one consolidated round of video revisions within the agreed brief and digital delivery tailored to social media."),
  terms: text("Premier mois d'essai payant sans obligation de continuer. Ensuite, contrat de 3 ou 12 mois avec accord des deux parties. Remise annuelle éventuelle jusqu'à 5 % sur devis, selon volume et périmètre. Prestations supplémentaires et déplacements sur devis. Les tarifs sont indicatifs HTVA.", "Start with a paid trial month with no obligation to continue. A 3- or 12-month contract may then be agreed by both parties. An annual discount of up to 5% may be quoted depending on volume and scope. Additional services and travel are quoted separately. Prices are indicative, excluding VAT."),
  socialTitle: text("Gestion des publications en option", "Optional social media publishing"),
  socialIntro: text("Complétez votre formule de production avec une gestion mensuelle des publications sur vos réseaux sociaux.", "Add monthly social media publishing to your production package."),
  socialTerms: text("Une publication distincte correspond à un contenu (photo, carrousel ou Reel). Sa republication identique sur les deux comptes inclus compte une seule fois. Textes et visuels sont validés par le client avant publication. Le client fournit les accès nécessaires à ses comptes. Stories, modération, réponses aux commentaires et messages privés, créations graphiques supplémentaires, publicité et budgets médias font l'objet d'un devis séparé.", "A distinct post is one piece of content (photo, carousel or Reel). Republishing the same content on the two included accounts counts as one post. The client approves captions and visuals before publishing and provides the necessary account access. Stories, moderation, replies to comments and direct messages, additional graphic design, advertising and media budgets are quoted separately."),
  production, social,
};

export function getMonthlyContent(site: { monthlyContent?: MonthlyContent }): MonthlyContent {
  return site.monthlyContent ?? defaultMonthlyContent;
}

export const productionLabels = {
  sessions: text("Séances par mois", "Sessions per month"), shoot: text("Prise de vue sur place", "On-location shooting"),
  photos: text("Photos retouchées", "Retouched photos"), videos: text("Vidéos verticales de 15 à 45 s", "15–45-second vertical videos"),
};
export const socialLabels = {
  posts: text("Publications distinctes", "Distinct posts"), networks: text("Réseaux inclus", "Social networks included"),
  copy: text("Textes, hashtags, diffusion", "Captions, hashtags, publishing"), calendar: text("Calendrier", "Calendar"),
  approval: text("Validation client", "Client approval"), performance: text("Performances", "Performance"), followUp: text("Suivi", "Follow-up"),
};
