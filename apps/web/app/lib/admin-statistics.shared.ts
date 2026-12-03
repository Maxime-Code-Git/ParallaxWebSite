export function formatStorageBytes(bytes: number): string {
  const units = ["o", "Ko", "Mo", "Go", "To"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return new Intl.NumberFormat("fr-BE", { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value) + " " + units[unit];
}
