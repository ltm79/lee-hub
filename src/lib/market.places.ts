export const SUBMARKETS = [
  "LA Central",
  "San Gabriel Valley",
  "Mid Counties",
  "South Bay",
  "Inland Empire West",
  "Inland Empire East",
] as const;

export type SubmarketName = (typeof SUBMARKETS)[number];

export const SHARE_MARKETS = [
  { id: "LA Central", label: "LA Central" },
  { id: "San Gabriel Valley", label: "San Gabriel Valley" },
  { id: "Mid Counties", label: "Mid Counties" },
  { id: "South Bay", label: "South Bay" },
  { id: "Inland Empire West", label: "IE West" },
  { id: "Inland Empire East", label: "IE East" },
] as const;

export function marketForOffice(office: string | null | undefined) {
  if (office === "LA Central") return "LA Central";
  if (office === "City of Industry") return "San Gabriel Valley";
  return "";
}
