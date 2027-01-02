import type { ShareDeal, SharePaste } from "@/lib/market.share";

export type DealRead = {
  mode: "sides" | "totals";
  rows: SharePaste[];
  counted: number;
  skipped: number;
  deals: ShareDeal[];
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
    const firms: string[] = [];
    for (const column of firmColumns) {
      const firm = displayFirm(String(line[column] ?? ""));
      if (firm) firms.push(firm);
    }
    const credited = creditHouses(grouped, firms, squareFeet);
    if (!credited) skipped += 1;
    else counted += credited;
  }
  const rows = [...grouped.values()].sort((a, b) => b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm));
  if (!rows.length) return { ok: false, error: "No deals had both a brokerage and square feet." };
  return { ok: true, result: { mode: totals ? "totals" : "sides", rows, counted, skipped, deals: [] } };
}

export type PdfTextItem = { str?: string; transform?: number[]; width?: number };

export function gridFromPdfItems(items: PdfTextItem[]): string[][] {
  const placed = items.flatMap((item) => {
    const str = item.str?.replace(/\s+/g, " ").trim() ?? "";
    const x = item.transform?.[4];
    const y = item.transform?.[5];
    if (!str || typeof x !== "number" || typeof y !== "number") return [];
    return [{ str, x, y, width: item.width ?? str.length * 4.5 }];
  });
  const bands: { y: number; cells: { str: string; x: number; width: number }[] }[] = [];
  for (const item of placed.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const band = bands.find((row) => Math.abs(row.y - item.y) < 3);
    if (band) band.cells.push(item);
    else bands.push({ y: item.y, cells: [item] });
  }
  return bands.map((band) => {
    const cells = band.cells.sort((a, b) => a.x - b.x);
    const merged: string[] = [];
    let end = -1;
    for (const cell of cells) {
      if (merged.length && cell.x - end < 8) {
        const last = merged[merged.length - 1] ?? "";
        merged[merged.length - 1] = `${last}${cell.str.startsWith(",") || cell.str.startsWith("%") ? "" : " "}${cell.str}`;
      } else merged.push(cell.str);
      end = Math.max(end, cell.x + cell.width);
    }
    return merged;
  });
}

const COMPANY = /realty|associate|assocs|group|partner|commercial|propert|capital|\binc\b|\bllc\b|advisors|company|international|broker|development|banker|re\/?max|keller|\bkw\b|cbre|\bjll\b|colliers|cushman|newmark|daum|\bvoit\b|kidder|savills|\bnai\b|\blee\b|\breal\b|\bestate\b/i;

function looksLikePerson(name: string) {
  const words = name.split(/\s+/);
  if (words.length < 2 || words.some((word) => word.includes(":"))) return false;
  const companyWord = /^(realty|associates|assocs|group|partners|commercial|properties|property|capital|inc|llc|advisors|company|companies|international|brokerage|development|banker|estate|real|services|partner)$/i;
  if (words.some((word) => companyWord.test(word))) return false;
  return words.every((word) => /^[A-Z][A-Za-z.'’-]+$/.test(word));
}

function tidyHouse(value: string) {
  let house = value.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
  house = house.replace(/\s*[-–—]\s*$/, "").trim();
  if (!house || /[;]/.test(house) || /sprinkler|year built|free rent/i.test(house)) return "";
  const words = house.split(/\s+/);
  while (words.length >= 3) {
    const last = words[words.length - 1] ?? "";
    const prev = words[words.length - 2] ?? "";
    const rest = words.slice(0, -2).join(" ");
    const nameLike = /^[A-Z][A-Za-z.'’-]+$/.test(last) && /^[A-Z][A-Za-z.'’-]+$/.test(prev) && !COMPANY.test(last) && !COMPANY.test(prev);
    if (nameLike && COMPANY.test(rest)) words.splice(-2, 2);
    else break;
  }
  if (words.length >= 2) {
    const last = words[words.length - 1] ?? "";
    const prev = words[words.length - 2] ?? "";
    if (/^[A-Z][a-z]+$/.test(last) && !COMPANY.test(last) && /inc\.?|llc|l\.p\.?|brokerage|realty/i.test(prev) && COMPANY.test(words.slice(0, -1).join(" "))) words.pop();
  }
  house = words.join(" ").replace(/[,]+$/g, "").trim();
  if (!house || house.length < 2 || house.length > 60 || !/[A-Za-z]/.test(house)) return "";
  if (!COMPANY.test(house)) return "";
  return displayFirm(house);
}

function housesOnLine(line: string) {
  const dashes = [...line.matchAll(/\s+[-–—]\s+/g)];
  const houses: string[] = [];
  for (let index = 0; index < dashes.length; index += 1) {
    const dash = dashes[index];
    if (!dash || dash.index == null) continue;
    const before = line.slice(0, dash.index).trim().split(/\s+/);
    const person = [3, 2].map((size) => before.slice(-size).join(" ")).find((candidate) => looksLikePerson(candidate));
    if (!person) continue;
    const from = dash.index + dash[0].length;
    let end = line.length;
    const next = dashes[index + 1];
    if (next?.index != null) {
      const beforeNext = line.slice(0, next.index).trim().split(/\s+/);
      const nextPerson = [3, 2].map((size) => beforeNext.slice(-size).join(" ")).find((candidate) => looksLikePerson(candidate));
      if (nextPerson) {
        const at = line.lastIndexOf(nextPerson, next.index);
        if (at >= from) end = at;
      }
    }
    const house = tidyHouse(line.slice(from, end));
    if (house) houses.push(house);
  }
  return houses;
}

function closedOn(line: string) {
  const match = /(?:sign|sold)\s+date:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(line);
  if (!match) return "";
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function compSquareFeet(line: string) {
  const match = /comp\s*sf:\s*([\d,]+)/i.exec(line);
  if (!match) return null;
  return numberOf(match[1]);
}

function streetLine(line: string) {
  if (/:/.test(line)) return "";
  const match = line.match(
    /\b(\d{1,6}(?:-\d{1,6})?\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'#/-]+(?:\s+[A-Za-z0-9.'#/-]+){0,5}\s+(?:St|Street|Ave|Avenue|Av|Blvd|Boulevard|Bl|Rd|Road|Dr|Drive|Ln|Lane|Way|Ct|Court|Pl|Place|Pkwy|Parkway|Cir|Hwy)\.?)\b/i,
  );
  return match?.[1]?.replace(/\s+/g, " ").trim() ?? "";
}

function cityLine(line: string) {
  if (/comp\s*sf|agent|rate\/|sale|sign date|start date/i.test(line)) return "";
  const match = line.match(/\b([A-Za-z][A-Za-z .'-]{1,40},\s*[A-Z]{2}\s+\d{5})\b/);
  return match?.[1]?.replace(/\s+/g, " ").trim() ?? "";
}

export function readCompSummary(lines: string[]): { ok: true; result: DealRead } | { ok: false; error: string } {
  const grouped = new Map<string, SharePaste>();
  const deals: ShareDeal[] = [];
  let expect: "listing" | "procuring" | "" = "";
  let listing = "";
  let procuring = "";
  let address = "";
  let signed = "";
  let sold = "";
  let stack: "" | "listing" | "procuring" = "";
  let stackPhase: "" | "name" | "house" = "";
  let counted = 0;
  let skipped = 0;
  function isRoleLabel(line: string) {
    return /\b(listing agent|procuring agent|lessor|lessee|seller|buyer|comp sf|sign date|sold date|start date|exp date|comp comments)\b/i.test(line);
  }
  function strictHouse(line: string) {
    const words = line.split(/\s+/);
    const sizes = line.length <= 48 ? [words.length] : [];
    for (let size = Math.min(5, words.length); size >= 1; size -= 1) sizes.push(size);
    for (const size of sizes) {
      const house = tidyHouse(words.slice(-size).join(" "));
      if (house && !/[:\d]/.test(house)) return house;
    }
    return "";
  }
  function houseUnderAgent(line: string, allowPlain: boolean) {
    const strict = strictHouse(line);
    if (strict) return strict;
    if (!allowPlain) return "";
    const plain = line.replace(/\s+/g, " ").trim();
    if (!plain || plain.length > 48 || /[:\d]/.test(plain) || looksLikePerson(plain)) return "";
    if (/research|progress|highlight|comment|sprinkler|occupied|available|negoti|confidential|remark/i.test(plain)) return "";
    if (!/\b(compan(?:y|ies)|realty|properties|partners|group|commercial|associates|assocs|inc|llc|broker|capital|advisors)\b/i.test(plain)) return "";
    if (!/[A-Za-z]{2,}/.test(plain)) return "";
    return displayFirm(plain);
  }
  let pendingSf = 0;
  let pendingAddress = "";
  let sawAgent = false;
  function emit(squareFeet: number) {
    const sides = [listing, procuring].filter(Boolean);
    const dealAddress = pendingAddress || address;
    const dealClosed = signed || sold;
    const savedListing = listing;
    const savedProcuring = procuring;
    listing = "";
    procuring = "";
    expect = "";
    address = "";
    pendingAddress = "";
    pendingSf = 0;
    sawAgent = false;
    signed = "";
    sold = "";
    stack = "";
    stackPhase = "";
    if (!sides.length || squareFeet <= 0) {
      if (squareFeet > 0) skipped += 1;
      return;
    }
    deals.push({
      address: dealAddress,
      squareFeet,
      listingFirm: savedListing,
      procuringFirm: savedProcuring,
      closedOn: dealClosed,
    });
    counted += creditHouses(grouped, [savedListing, savedProcuring], squareFeet);
  }
  function take(line: string) {
    const houses = housesOnLine(line);
    if (!houses.length || !expect) return false;
    if (expect === "listing") {
      listing = houses[0] ?? "";
      if (houses[1] && !procuring) procuring = houses[1];
    } else {
      if (!listing && houses.length > 1) listing = houses[0] ?? "";
      procuring = houses[houses.length - 1] ?? "";
    }
    expect = "";
    sawAgent = true;
    return true;
  }
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const street = streetLine(line);
    if (street) {
      if (pendingSf && sawAgent) emit(pendingSf);
      address = street;
      if (pendingSf) pendingAddress = street;
    }
    const city = cityLine(line);
    if (city && address && !address.includes(",")) address = `${address}, ${city}`;
    if (city && pendingAddress && !pendingAddress.includes(",")) pendingAddress = `${pendingAddress}, ${city}`;
    const dated = closedOn(line);
    if (dated && /sign\s+date/i.test(line)) signed = dated;
    if (dated && /sold\s+date/i.test(line)) sold = dated;
    if (stack && /listing\s+agent|procuring\s+agent/i.test(line)) {
      stack = "";
      stackPhase = "";
    } else if (stack && stackPhase === "house" && /\bcomp sf\b/i.test(line)) {
      stack = "";
      stackPhase = "";
    } else if (stack && stackPhase && /sign\s+date|sold\s+date/i.test(line)) {
      if (stackPhase === "name") {
        stack = "";
        stackPhase = "";
      }
      continue;
    } else if (stack && stackPhase && !isRoleLabel(line)) {
      if (expect && take(line)) {
        stack = "";
        stackPhase = "";
        continue;
      }
      const barePerson = line.length <= 40 && !/:/.test(line) && looksLikePerson(line);
      if (stackPhase === "name" && barePerson) {
        stackPhase = "house";
        continue;
      }
      if (stackPhase === "name") {
        const earlyHouse = houseUnderAgent(line, false);
        if (earlyHouse) {
          if (stack === "listing") listing = earlyHouse;
          else procuring = earlyHouse;
          sawAgent = true;
          stack = "";
          stackPhase = "";
          continue;
        }
        stackPhase = "house";
        continue;
      }
      const house = houseUnderAgent(line, true);
      if (!house) continue;
      if (stack === "listing") listing = house;
      else procuring = house;
      sawAgent = true;
      stack = "";
      stackPhase = "";
      continue;
    }
    if (/listing\s+agent/i.test(line)) {
      expect = "listing";
      listing = "";
      const took = take(line);
      stack = took ? "" : "listing";
      stackPhase = took ? "" : "name";
      continue;
    }
    if (/procuring\s+agent/i.test(line)) {
      expect = "procuring";
      procuring = "";
      const took = take(line);
      stack = took ? "" : "procuring";
      stackPhase = took ? "" : "name";
      continue;
    }
    if (expect && take(line)) continue;
    const squareFeet = compSquareFeet(line);
    if (squareFeet == null || squareFeet <= 0) continue;
    if (pendingSf && sawAgent) emit(pendingSf);
    if (listing || procuring) {
      if (!pendingAddress) pendingAddress = address;
      emit(squareFeet);
      continue;
    }
    pendingSf = squareFeet;
    pendingAddress = address;
    sawAgent = false;
  }
  if (pendingSf) emit(pendingSf);
  const rows = [...grouped.values()].sort((a, b) => b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm));
  if (!rows.length) return { ok: false, error: "No comps had a Comp SF and a brokerage after the dash or on the line under the agent." };
  return { ok: true, result: { mode: "sides", rows, counted, skipped, deals } };
}

export function tabulateDeals(deals: ShareDeal[]): SharePaste[] {
  const grouped = new Map<string, SharePaste>();
  for (const deal of deals) creditHouses(grouped, [deal.listingFirm, deal.procuringFirm], deal.squareFeet);
  return [...grouped.values()].sort((a, b) => b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm));
}

function creditHouses(grouped: Map<string, SharePaste>, firms: string[], squareFeet: number) {
  const seen = new Set<string>();
  let credited = 0;
  for (const firm of firms) {
    if (!firm) continue;
    const key = firmKey(firm) || firm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    addHouse(grouped, firm, squareFeet, 1);
    credited += 1;
  }
  return credited;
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
