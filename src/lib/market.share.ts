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

const FIRM_COLORS: [RegExp, string][] = [
  [/^lee\b/i, "#cd163f"],
  [/^jll\b/i, "#2aa3b5"],
  [/^colliers\b/i, "#8a9a32"],
  [/^cbre\b/i, "#2f6fe0"],
  [/^cushman\b/i, "#2f9e62"],
  [/^daum\b/i, "#8a8a8a"],
  [/newmark frank/i, "#1a6b74"],
  [/^newmark\b/i, "#5c7c8a"],
  [/kidder/i, "#243056"],
];

const FALLBACK = ["#6b4c7a", "#b86e00", "#3d4c6b", "#8a5a2b", "#9a4d4d"];

export function isLee(firm: string) {
  return /^lee\b/i.test(firm.trim());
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

export function periodRows(rows: ShareRow[], market: string, year: number, quarter: number | "year") {
  const scoped = rows.filter((row) => row.market === market && row.year === year);
  if (quarter !== "year") return { rows: scoped.filter((row) => row.quarter === quarter), rolled: false };
  const annual = scoped.filter((row) => row.quarter === 0);
  if (annual.length) return { rows: annual, rolled: false };
  const byFirm = new Map<string, ShareRow>();
  for (const row of scoped.filter((item) => item.quarter >= 1)) {
    const existing = byFirm.get(row.firm);
    if (!existing) {
      byFirm.set(row.firm, { ...row, id: `${row.market}-${year}-rolled-${row.firm}`, quarter: 0 });
      continue;
    }
    existing.squareFeet += row.squareFeet;
    existing.deals += row.deals;
  }
  return { rows: [...byFirm.values()], rolled: byFirm.size > 0 };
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
