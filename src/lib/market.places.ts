export const SUBMARKETS = [
  "LA Central",
  "San Gabriel Valley",
  "Mid Counties",
  "South Bay",
  "Inland Empire West",
  "Inland Empire East",
] as const;

export type SubmarketName = (typeof SUBMARKETS)[number];

export function marketForOffice(office: string | null | undefined) {
  if (office === "LA Central") return "LA Central";
  if (office === "City of Industry") return "San Gabriel Valley";
  return "";
}
