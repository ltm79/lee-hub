import type { SharePaste } from "@/lib/market.share";

export type DealRead = {
  mode: "sides" | "totals";
  rows: SharePaste[];
  counted: number;
  skipped: number;
};

function headerKey(value: unknown) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function firmKey(name: string) {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|lp|llp|co|company|incorporated|corp|corporation)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function displayFirm(name: string) {
  const cleaned = name.replace(/\s+/g, " ").trim();
  if (firmKey(cleaned) === "lee and associates") return "Lee & Associates";
  return cleaned;
}

function numberOf(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const cleaned = String(value ?? "").replace(/[$,\s]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === "—") return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

function isSfHeader(key: string) {
  if (!key || /phone|email|rate|price|percent|year|quarter|date/.test(key)) return false;
  return key === "sf" || key === "size" || key === "rba" || /squarefeet|sqft|leasedsf|rentablesf|buildingsize|areasf|transactionsf|dealsf|totalsf/.test(key);
}

function isDealHeader(key: string) {
  return ["deals", "dealcount", "transactions", "sides", "spaces", "numberofdeals", "dealscompleted", "completeddeals", "count", "dealvolume"].includes(key);
}

function isFirmHeader(key: string) {
  if (!key || /phone|email|agent|contact|address|city|market|date|quarter|year|sf|size|deal/.test(key)) return false;
  return (
    /brokerage|firm|company|agency|landlordrep|tenantrep|listingcompany|tenantcompany|buyercompany|sellercompany|lessorrep|lesseerep/.test(key) ||
    key === "house" ||
    key === "broker" ||
    key === "listingbroker" ||
    key === "tenantbroker"
  );
}

function findHeader(grid: unknown[][]) {
  let best: { index: number; score: number } | null = null;
  for (let index = 0; index < Math.min(grid.length, 25); index += 1) {
    const keys = (grid[index] ?? []).map(headerKey);
    const firms = keys.filter(isFirmHeader).length;
    const sfs = keys.filter(isSfHeader).length;
    if (!firms || !sfs) continue;
    const score = firms * 2 + sfs + (keys.some(isDealHeader) ? 1 : 0);
    if (!best || score > best.score) best = { index, score };
  }
  return best?.index ?? -1;
}

export function readDealGrid(grid: unknown[][]): { ok: true; result: DealRead } | { ok: false; error: string } {
  if (!grid.length) return { ok: false, error: "That file is empty." };
  const headerIndex = findHeader(grid);
  if (headerIndex < 0) {
    return { ok: false, error: "Could not find a brokerage column and a square-foot column. Use headers like Brokerage and Square feet." };
  }
  const headers = (grid[headerIndex] ?? []).map(headerKey);
  let firmColumns = headers.flatMap((key, index) => (isFirmHeader(key) ? [index] : []));
  const companies = firmColumns.filter((index) => /brokerage|company|firm|agency|house/.test(headers[index] ?? ""));
  if (companies.length) firmColumns = companies;
  const sfColumn = headers.findIndex(isSfHeader);
  const dealColumn = headers.findIndex(isDealHeader);
  if (!firmColumns.length || sfColumn < 0) {
    return { ok: false, error: "Could not find a brokerage column and a square-foot column." };
  }
  const totals = dealColumn >= 0 && firmColumns.length === 1;
  const grouped = new Map<string, SharePaste>();
  let counted = 0;
  let skipped = 0;
  for (const line of grid.slice(headerIndex + 1, headerIndex + 5001)) {
    if (!line || line.every((cell) => String(cell ?? "").trim() === "")) continue;
    const squareFeet = numberOf(line[sfColumn]);
    if (squareFeet == null || squareFeet < 0) {
      skipped += 1;
      continue;
    }
    if (totals) {
      const firm = displayFirm(String(line[firmColumns[0] ?? -1] ?? ""));
      const deals = numberOf(line[dealColumn]);
      if (!firm || deals == null || deals < 0 || !Number.isInteger(deals)) {
        skipped += 1;
        continue;
      }
      addHouse(grouped, firm, squareFeet, deals);
      counted += 1;
      continue;
    }
    let sides = 0;
    for (const column of firmColumns) {
      const firm = displayFirm(String(line[column] ?? ""));
      if (!firm) continue;
      addHouse(grouped, firm, squareFeet, 1);
      sides += 1;
    }
    if (!sides) skipped += 1;
    else counted += sides;
  }
  const rows = [...grouped.values()].sort((a, b) => b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm));
  if (!rows.length) return { ok: false, error: "No deals had both a brokerage and square feet." };
  return { ok: true, result: { mode: totals ? "totals" : "sides", rows, counted, skipped } };
}

function addHouse(grouped: Map<string, SharePaste>, firm: string, squareFeet: number, deals: number) {
  const key = firmKey(firm) || firm.toLowerCase();
  const existing = grouped.get(key);
  if (!existing) {
    grouped.set(key, { firm, squareFeet, deals });
    return;
  }
  existing.squareFeet += squareFeet;
  existing.deals += deals;
  if (firmKey(firm) === "lee and associates") existing.firm = "Lee & Associates";
}
