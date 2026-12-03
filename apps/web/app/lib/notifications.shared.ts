export const notificationKinds = ["first_visit", "first_download", "approved", "changes", "expiry", "storage"] as const;
export type NotificationKind = typeof notificationKinds[number];
export const notificationLabels: Record<NotificationKind, string> = {
  first_visit: "Première consultation",
  first_download: "Premier téléchargement terminé",
  approved: "Contenu validé",
  changes: "Modification demandée",
  expiry: "Expiration proche",
  storage: "Stockage faible",
};

export interface NotificationSettings {
  enabled: boolean;
  recipients: string[];
  events: Record<NotificationKind, boolean>;
  activeSince: Record<NotificationKind, number | null>;
  expiryDays: number;
  storageFreePercent: number;
  revision: number;
}

export type NotificationSettingsInput = Omit<NotificationSettings, "activeSince">;

export function isNotificationEmail(email: string): boolean {
  if (email.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email)) return false;
  const [local, domain] = email.split("@");
  return local.length <= 64 && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..") &&
    domain.split(".").every(label => label.length <= 63 && !label.startsWith("-") && !label.endsWith("-"));
}
