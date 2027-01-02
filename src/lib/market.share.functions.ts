import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { ShareDeal, ShareDealRow, SharePaste, ShareRow } from "@/lib/market.share";

async function getDb() {
  const { getSql } = await import("@/lib/db");
  return getSql();
}

function flag(value: unknown) {
  return value === true || value === "t" || value === "true" || value === 1;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

type Gate =
  | { ok: false; error: string }
  | { ok: true; admin: boolean; db: Awaited<ReturnType<typeof getDb>> };

async function requireMember(userId: string): Promise<Gate> {
  const db = await getDb();
  const rows = await db<{ role: string; active: unknown }>`
    select role, active from members where user_id = ${userId}
  `;
  const row = rows[0];
  if (!row || !flag(row.active)) return { ok: false, error: "This login cannot open market share." };
  return { ok: true, admin: row.role === "admin", db };
}

function mapRow(row: {
  id: string;
  market: string;
  year: number | string;
  quarter: number | string;
  firm: string;
  square_feet: number | string;
  deals: number | string;
  source: string;
}): ShareRow {
  return {
    id: row.id,
    market: row.market,
    year: Number(row.year),
    quarter: Number(row.quarter),
    firm: row.firm,
    squareFeet: Number(row.square_feet),
    deals: Number(row.deals),
    source: row.source || "upload",
  };
}

export const listShare = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; rows: ShareRow[]; deals: ShareDealRow[] } | { ok: false; error: string }> => {
    const gate = await requireMember(context.userId);
    if (!gate.ok) return gate;
    const rows = await gate.db<Parameters<typeof mapRow>[0]>`
      select id, market, year, quarter, firm, square_feet, deals, source
      from market_share
      order by year desc, quarter, market, square_feet desc
    `;
    const deals = await gate.db<{
      market: string;
      year: number | string;
      quarter: number | string;
      address: string;
      square_feet: number | string;
      listing_firm: string;
      procuring_firm: string;
    }>`
      select market, year, quarter, address, square_feet, listing_firm, procuring_firm
      from market_share_deals
      order by year desc, quarter, market, square_feet desc
    `;
    return {
      ok: true,
      rows: rows.map(mapRow),
      deals: deals.map((deal) => ({
        market: deal.market,
        year: Number(deal.year),
        quarter: Number(deal.quarter),
        address: deal.address,
        squareFeet: Number(deal.square_feet),
        listingFirm: deal.listing_firm,
        procuringFirm: deal.procuring_firm,
      })),
    };
  });

export const replaceShare = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { market?: string; year?: number; quarter?: number; rows?: SharePaste[] }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true; saved: number } | { ok: false; error: string }> => {
    const gate = await requireMember(context.userId);
    if (!gate.ok) return gate;
    if (!gate.admin) return { ok: false, error: "An administrator has to replace a market-share period." };
    const market = text(data?.market).trim().slice(0, 80);
    const year = Math.round(Number(data?.year));
    const quarter = Math.round(Number(data?.quarter));
    const incoming = Array.isArray(data?.rows) ? data.rows.slice(0, 40) : [];
    if (!market) return { ok: false, error: "Name the market." };
    if (year < 1990 || year > 2100 || quarter < 0 || quarter > 4) return { ok: false, error: "Pick a year, and a quarter or the full year." };
    if (!incoming.length) return { ok: false, error: "Paste at least one house." };
    const seen = new Set<string>();
    const clean: SharePaste[] = [];
    for (const row of incoming) {
      const firm = text(row?.firm).replace(/\s+/g, " ").trim().slice(0, 80);
      const squareFeet = Number(row?.squareFeet);
      const deals = Number(row?.deals);
      if (!firm || !Number.isFinite(squareFeet) || squareFeet < 0 || !Number.isInteger(deals) || deals < 0) {
        return { ok: false, error: "Each house needs a name, square feet, and a whole number of deals." };
      }
      const key = firm.toLowerCase();
      if (seen.has(key)) return { ok: false, error: `${firm} is listed twice.` };
      seen.add(key);
      clean.push({ firm, squareFeet, deals });
    }
    await gate.db`
      delete from market_share
      where market = ${market} and year = ${year} and quarter = ${quarter}
    `;
    for (const row of clean) {
      const slug = row.firm.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "firm";
      const marketSlug = market.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "market";
      const id = `${marketSlug}-${year}-${quarter}-${slug}`.slice(0, 80);
      await gate.db`
        insert into market_share (id, market, year, quarter, firm, square_feet, deals, source, updated_at)
        values (${id}, ${market}, ${year}, ${quarter}, ${row.firm}, ${row.squareFeet}, ${row.deals}, 'upload', now())
        on conflict (market, year, quarter, firm) do update
        set square_feet = excluded.square_feet,
            deals = excluded.deals,
            source = 'upload',
            updated_at = now()
      `;
    }
    return { ok: true, saved: clean.length };
  });

export const replaceShareMany = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { markets?: string[]; years?: number[]; quarters?: number[]; rows?: SharePaste[]; deals?: ShareDeal[] | null }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true; saved: number; periods: number } | { ok: false; error: string }> => {
    const gate = await requireMember(context.userId);
    if (!gate.ok) return gate;
    if (!gate.admin) return { ok: false, error: "An administrator has to replace a market-share period." };
    const markets = [...new Set((Array.isArray(data?.markets) ? data.markets : []).map((market) => text(market).trim().slice(0, 80)).filter(Boolean))].slice(0, 8);
    const years = [...new Set((Array.isArray(data?.years) ? data.years : []).map((year) => Math.round(Number(year))).filter((year) => year >= 1990 && year <= 2100))].slice(0, 6);
    const pickedQuarters = [...new Set((Array.isArray(data?.quarters) ? data.quarters : []).map((quarter) => Math.round(Number(quarter))).filter((quarter) => quarter >= 1 && quarter <= 4))];
    const quarters = pickedQuarters.length ? pickedQuarters : [0];
    const incoming = Array.isArray(data?.rows) ? data.rows.slice(0, 40) : [];
    if (!markets.length || !years.length) return { ok: false, error: "Pick at least one market and one year." };
    if (markets.length * years.length * quarters.length > 48) return { ok: false, error: "That is too many periods at once. Save a smaller set." };
    if (!incoming.length) return { ok: false, error: "Add at least one house." };
    const seen = new Set<string>();
    const clean: SharePaste[] = [];
    for (const row of incoming) {
      const firm = text(row?.firm).replace(/\s+/g, " ").trim().slice(0, 80);
      const squareFeet = Number(row?.squareFeet);
      const deals = Number(row?.deals);
      if (!firm || !Number.isFinite(squareFeet) || squareFeet < 0 || !Number.isInteger(deals) || deals < 0) {
        return { ok: false, error: "Each house needs a name, square feet, and a whole number of deals." };
      }
      const key = firm.toLowerCase();
      if (seen.has(key)) return { ok: false, error: `${firm} is listed twice.` };
      seen.add(key);
      clean.push({ firm, squareFeet, deals });
    }
    const incomingDeals = Array.isArray(data?.deals) ? data.deals.slice(0, 2000) : null;
    const cleanDeals: ShareDeal[] = [];
    if (incomingDeals) {
      for (const deal of incomingDeals) {
        const squareFeet = Number(deal?.squareFeet);
        const address = text(deal?.address).replace(/\s+/g, " ").trim().slice(0, 160);
        const listingFirm = text(deal?.listingFirm).replace(/\s+/g, " ").trim().slice(0, 80);
        const procuringFirm = text(deal?.procuringFirm).replace(/\s+/g, " ").trim().slice(0, 80);
        if (!Number.isFinite(squareFeet) || squareFeet < 0) continue;
        if (!listingFirm && !procuringFirm) continue;
        cleanDeals.push({ address, squareFeet, listingFirm, procuringFirm });
      }
    }
    let periods = 0;
    for (const market of markets) {
      for (const year of years) {
        for (const quarter of quarters) {
          await gate.db`
            delete from market_share
            where market = ${market} and year = ${year} and quarter = ${quarter}
          `;
          for (const row of clean) {
            const slug = row.firm.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "firm";
            const marketSlug = market.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "market";
            const id = `${marketSlug}-${year}-${quarter}-${slug}`.slice(0, 80);
            await gate.db`
              insert into market_share (id, market, year, quarter, firm, square_feet, deals, source, updated_at)
              values (${id}, ${market}, ${year}, ${quarter}, ${row.firm}, ${row.squareFeet}, ${row.deals}, 'upload', now())
              on conflict (market, year, quarter, firm) do update
              set square_feet = excluded.square_feet,
                  deals = excluded.deals,
                  source = 'upload',
                  updated_at = now()
            `;
          }
          periods += 1;
          if (!incomingDeals) continue;
          await gate.db`
            delete from market_share_deals
            where market = ${market} and year = ${year} and quarter = ${quarter}
          `;
          for (let index = 0; index < cleanDeals.length; index += 1) {
            const deal = cleanDeals[index];
            if (!deal) continue;
            const marketSlug = market.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "market";
            const id = `${marketSlug}-${year}-${quarter}-deal-${index}`.slice(0, 80);
            await gate.db`
              insert into market_share_deals (id, market, year, quarter, address, square_feet, listing_firm, procuring_firm)
              values (${id}, ${market}, ${year}, ${quarter}, ${deal.address}, ${deal.squareFeet}, ${deal.listingFirm}, ${deal.procuringFirm})
              on conflict (id) do update
              set address = excluded.address,
                  square_feet = excluded.square_feet,
                  listing_firm = excluded.listing_firm,
                  procuring_firm = excluded.procuring_firm
            `;
          }
        }
      }
    }
    return { ok: true, saved: clean.length, periods };
  });
