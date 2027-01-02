export type ShareRow = {
  id: string;
  market: string;
  year: number;
  quarter: number;
  firm: string;
  squareFeet: number;
  deals: number;
  source: string;
};

export type ShareStanding = ShareRow & {
  rankSf: number;
  rankDeals: number;
  share: number;
};

export type SharePaste = { firm: string; squareFeet: number; deals: number };

export type ShareDeal = {
  address: string;
  squareFeet: number;
  listingFirm: string;
  procuringFirm: string;
  closedOn?: string;
};

export type ShareDealRow = ShareDeal & {
  market: string;
  year: number;
  quarter: number;
};

const FIRM_COLORS: [RegExp, string][] = [
  [/^lee\b/i, "#cd163f"],
  [/^jll\b/i, "#2aa3b5"],
  [/^colliers\b/i, "#8a9a32"],
  [/^cbre\b/i, "#2f6fe0"],
  [/^cushman\b/i, "#2f9e62"],
  [/^daum\b/i, "#8a8a8a"],
  [/newmark/i, "#1a6b74"],
  [/kidder/i, "#243056"],
  [/voit/i, "#6b4c7a"],
  [/^nai\b/i, "#b86e00"],
  [/^other$/i, "#8e8e93"],
];

const FALLBACK = ["#6b4c7a", "#b86e00", "#3d4c6b", "#8a5a2b", "#9a4d4d"];

export function isLee(firm: string) {
  return /^lee\b/i.test(firm.trim());
}

export const MAJOR_HOUSES: { test: RegExp; name: string }[] = [
  { test: /^lee\b/i, name: "Lee & Associates" },
  { test: /\bjll\b|jones lang/i, name: "JLL" },
  { test: /\bcbre\b/i, name: "CBRE" },
  { test: /colliers/i, name: "Colliers" },
  { test: /cushman/i, name: "Cushman & Wakefield" },
  { test: /\bdaum\b/i, name: "Daum" },
  { test: /newmark|ngkf/i, name: "Newmark" },
  { test: /kidder/i, name: "Kidder Mathews" },
  { test: /\bvoit\b/i, name: "Voit" },
  { test: /\bnai\b/i, name: "NAI Capital" },
  { test: /savills/i, name: "Savills" },
  { test: /avison/i, name: "Avison Young" },
  { test: /transwestern/i, name: "Transwestern" },
];

export function majorName(firm: string) {
  const trimmed = firm.trim();
  if (!trimmed || /^other$/i.test(trimmed)) return /^other$/i.test(trimmed) ? "Other" : null;
  return MAJOR_HOUSES.find((house) => house.test.test(trimmed))?.name ?? null;
}

export function collapsePaste(rows: SharePaste[]): SharePaste[] {
  const grouped = new Map<string, SharePaste>();
  for (const row of rows) {
    const firm = majorName(row.firm) ?? "Other";
    const existing = grouped.get(firm);
    if (!existing) grouped.set(firm, { firm, squareFeet: row.squareFeet, deals: row.deals });
    else {
      existing.squareFeet += row.squareFeet;
      existing.deals += row.deals;
    }
  }
  return [...grouped.values()].filter((row) => row.squareFeet > 0 || row.deals > 0);
}

export function collapseShare(rows: ShareRow[]): ShareRow[] {
  if (!rows.length) return [];
  const sample = rows[0];
  if (!sample) return [];
  const grouped = new Map<string, ShareRow>();
  for (const row of rows) {
    const firm = majorName(row.firm) ?? "Other";
    const existing = grouped.get(firm);
    if (!existing) {
      grouped.set(firm, {
        ...row,
        id: `${row.market}-${row.year}-${row.quarter}-${firm.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        firm,
      });
      continue;
    }
    existing.squareFeet += row.squareFeet;
    existing.deals += row.deals;
  }
  return [...grouped.values()].filter((row) => row.squareFeet > 0 || row.deals > 0);
}

export function firmColor(firm: string, index = 0) {
  const match = FIRM_COLORS.find(([pattern]) => pattern.test(firm.trim()));
  return match?.[1] ?? FALLBACK[index % FALLBACK.length] ?? "#3d4c6b";
}

export function standings(rows: ShareRow[]): ShareStanding[] {
  const total = rows.reduce((sum, row) => sum + row.squareFeet, 0);
  const byDeals = [...rows].sort((a, b) => b.deals - a.deals || b.squareFeet - a.squareFeet || a.firm.localeCompare(b.firm));
  const dealRank = new Map(byDeals.map((row, index) => [row.id, index + 1]));
  return [...rows]
    .sort((a, b) => b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm))
    .map((row, index) => ({
      ...row,
      rankSf: index + 1,
      rankDeals: dealRank.get(row.id) ?? index + 1,
      share: total > 0 ? (row.squareFeet / total) * 100 : 0,
    }));
}

export function scopeShare(rows: ShareRow[], markets: string[], years: number[], quarters: number[]) {
  const marketSet = new Set(markets);
  const yearSet = new Set(years);
  const quarterSet = new Set(quarters.filter((quarter) => quarter >= 1 && quarter <= 4));
  const picked: ShareRow[] = [];
  let rolled = false;
  for (const market of marketSet) {
    for (const year of yearSet) {
      const scoped = rows.filter((row) => row.market === market && row.year === year);
      if (quarterSet.size) {
        picked.push(...scoped.filter((row) => quarterSet.has(row.quarter)));
        continue;
      }
      const annual = scoped.filter((row) => row.quarter === 0);
      if (annual.length) {
        picked.push(...annual);
        continue;
      }
      const quarterly = scoped.filter((row) => row.quarter >= 1 && row.quarter <= 4);
      if (quarterly.length) {
        picked.push(...quarterly);
        rolled = true;
      }
    }
  }
  const grouped = new Map<string, ShareRow>();
  for (const row of picked) {
    const key = row.firm.toLowerCase();
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...row, id: `scope-${key}`, quarter: 0 });
      continue;
    }
    existing.squareFeet += row.squareFeet;
    existing.deals += row.deals;
  }
  const slices = marketSet.size * yearSet.size * Math.max(quarterSet.size, 1);
  return { rows: [...grouped.values()], rolled, combined: slices > 1 || rolled };
}

export function scopeDeals(deals: ShareDealRow[], markets: string[], years: number[], quarters: number[]) {
  const marketSet = new Set(markets);
  const yearSet = new Set(years);
  const quarterSet = new Set(quarters.filter((quarter) => quarter >= 1 && quarter <= 4));
  const picked: ShareDealRow[] = [];
  for (const market of marketSet) {
    for (const year of yearSet) {
      const scoped = deals.filter((deal) => deal.market === market && deal.year === year);
      if (quarterSet.size) {
        picked.push(...scoped.filter((deal) => quarterSet.has(deal.quarter)));
        continue;
      }
      const annual = scoped.filter((deal) => deal.quarter === 0);
      if (annual.length) picked.push(...annual);
      else picked.push(...scoped.filter((deal) => deal.quarter >= 1 && deal.quarter <= 4));
    }
  }
  return picked;
}

export function dealQuarter(closedOn: string | undefined): { year: number; quarter: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(closedOn ?? "");
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12) return null;
  return { year, quarter: Math.floor((month - 1) / 3) + 1 };
}

export function canonicalHouse(firm: string) {
  const trimmed = firm.trim();
  if (!trimmed) return "";
  return majorName(trimmed) ?? "Other";
}

export function otherBreakdown(deals: ShareDeal[]): SharePaste[] {
  const grouped = new Map<string, SharePaste>();
  for (const deal of deals) {
    const seen = new Set<string>();
    for (const firm of [deal.listingFirm, deal.procuringFirm]) {
      const name = firm.trim();
      if (!name || canonicalHouse(name) !== "Other") continue;
      const key = name
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\b(inc|llc|lp|llp|co|company)\b/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const existing = grouped.get(key);
      if (!existing) grouped.set(key, { firm: name, squareFeet: deal.squareFeet, deals: 1 });
      else {
        existing.squareFeet += deal.squareFeet;
        existing.deals += 1;
      }
    }
  }
  return [...grouped.values()];
}

function amount(value: string) {
  const cleaned = value.replace(/[$,\s]/g, "");
  if (!cleaned) return null;
  const number = Number(cleaned);
  if (!Number.isFinite(number) || number < 0 || number > 1e12) return null;
  return number;
}

export function parseSharePaste(input: string): { ok: true; rows: SharePaste[] } | { ok: false; error: string } {
  const lines = input.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const rows: SharePaste[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const match = /^(.*?)[,\t]\s*\$?([\d,]+(?:\.\d+)?)\s*[,\t]\s*(\d+)\s*$/.exec(line);
    if (!match) {
      if (rows.length === 0 && /firm|broker|house|deal|square/i.test(line)) continue;
      return { ok: false, error: `Use name, square feet, deals. Could not read “${line.slice(0, 80)}”.` };
    }
    const firm = match[1]?.replace(/\s+/g, " ").trim() ?? "";
    const squareFeet = amount(match[2] ?? "");
    const dealsRaw = amount(match[3] ?? "");
    if (/^(firm|broker|brokerage|house|company|brokerage house)$/i.test(firm) && rows.length === 0 && (squareFeet == null || dealsRaw == null)) continue;
    if (!firm || firm.length > 80) return { ok: false, error: "Each house needs a name under 80 characters." };
    if (squareFeet == null || dealsRaw == null || !Number.isInteger(dealsRaw)) {
      return { ok: false, error: `${firm || "A line"} needs a square-foot number and a whole number of deals.` };
    }
    const deals = dealsRaw;
    const key = firm.toLowerCase();
    if (seen.has(key)) return { ok: false, error: `${firm} is listed twice. Combine the sides onto one line.` };
    seen.add(key);
    rows.push({ firm, squareFeet, deals });
  }
  if (!rows.length) return { ok: false, error: "Paste at least one house." };
  if (rows.length > 40) return { ok: false, error: "Forty houses is the limit for one period." };
  return { ok: true, rows };
}
