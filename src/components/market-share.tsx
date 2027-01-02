import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FileDown } from "lucide-react";
import { gridFromPdfItems, readCompSummary, readDealGrid, tabulateDeals, type PdfTextItem } from "@/lib/market.share.deals";
import { listShare, replaceShareMany } from "@/lib/market.share.functions";
import { SHARE_MARKETS } from "@/lib/market.places";
import {
  canonicalHouse,
  collapsePaste,
  collapseShare,
  dealQuarter,
  firmColor,
  isLee,
  otherBreakdown,
  scopeDeals,
  scopeShare,
  standings,
  type ShareDeal,
  type ShareDealRow,
  type SharePaste,
  type ShareRow,
} from "@/lib/market.share";

function sf(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(value));
}

function pct(value: number) {
  return `${value.toFixed(2)}%`;
}

function ordinal(rank: number) {
  return `#${rank}`;
}

type DraftHouse = { key: string; firm: string; squareFeet: string; deals: string };
type DraftSlot = { year: number; quarter: number; rows: DraftHouse[]; deals: ShareDeal[] };

function draftFrom(rows: SharePaste[]): DraftHouse[] {
  return rows.map((row) => ({
    key: crypto.randomUUID(),
    firm: row.firm,
    squareFeet: String(Math.round(row.squareFeet)),
    deals: String(row.deals),
  }));
}

export function MarketShare({ isAdmin, homeMarket = "" }: { isAdmin: boolean; homeMarket?: string }) {
  const [rows, setRows] = useState<ShareRow[] | null>(null);
  const [deals, setDeals] = useState<ShareDealRow[]>([]);
  const [fileDeals, setFileDeals] = useState<ShareDeal[] | null>(null);
  const [hideOther, setHideOther] = useState(false);
  const [sortBy, setSortBy] = useState<"sf" | "deals">("sf");
  const [openFirm, setOpenFirm] = useState("");
  const [error, setError] = useState("");
  const [marketsOn, setMarketsOn] = useState<string[]>([]);
  const [yearsOn, setYearsOn] = useState<number[]>([]);
  const [quartersOn, setQuartersOn] = useState<number[]>([]);
  const [seeded, setSeeded] = useState(false);
  const [draft, setDraft] = useState<DraftHouse[] | null>(null);
  const [slots, setSlots] = useState<DraftSlot[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  function reload() {
    void listShare()
      .then((result) => {
        if (!result.ok) {
          setError(result.error);
          setRows([]);
          setDeals([]);
          return;
        }
        setError("");
        setRows(result.rows);
        setDeals(result.deals);
      })
      .catch(() => {
        setError("Market share could not be loaded.");
        setRows([]);
        setDeals([]);
      });
  }

  useEffect(() => {
    reload();
  }, []);

  const marketOptions = useMemo(() => {
    const known = new Set<string>(SHARE_MARKETS.map((market) => market.id));
    const extra = [...new Set((rows ?? []).map((row) => row.market).filter((name) => name && !known.has(name)))].sort();
    return [...SHARE_MARKETS.map((market) => ({ id: market.id, label: market.label })), ...extra.map((id) => ({ id, label: id }))];
  }, [rows]);
  const yearOptions = useMemo(() => {
    const years = new Set<number>([2025, 2026, 2027]);
    for (const row of rows ?? []) if (row.year >= 1990) years.add(row.year);
    return [...years].sort((a, b) => b - a);
  }, [rows]);
  const chosenMarkets = marketsOn.filter((id) => marketOptions.some((market) => market.id === id));
  const chosenYears = yearsOn.filter((year) => yearOptions.includes(year)).sort((a, b) => a - b);
  const chosenQuarters = quartersOn.filter((quarter) => quarter >= 1 && quarter <= 4).sort((a, b) => a - b);

  useEffect(() => {
    if (!rows || seeded) return;
    const home = marketOptions.some((market) => market.id === homeMarket) ? homeMarket : "San Gabriel Valley";
    const present = rows.filter((row) => row.market === home).map((row) => row.year);
    const latest = present.sort((a, b) => b - a)[0] ?? 2026;
    setMarketsOn([home]);
    setYearsOn([yearOptions.includes(latest) ? latest : 2026]);
    setSeeded(true);
  }, [rows, seeded, homeMarket, marketOptions, yearOptions]);

  const period = scopeShare(rows ?? [], chosenMarkets, chosenYears, chosenQuarters);
  const collapsed = collapseShare(period.rows);
  const hasOther = collapsed.some((row) => /^other$/i.test(row.firm));
  const board = standings(hideOther ? collapsed.filter((row) => !/^other$/i.test(row.firm)) : collapsed);
  const ordered = [...board].sort((a, b) =>
    sortBy === "deals"
      ? b.deals - a.deals || b.squareFeet - a.squareFeet || a.firm.localeCompare(b.firm)
      : b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm),
  );
  const periodDeals = scopeDeals(deals, chosenMarkets, chosenYears, chosenQuarters);
  const otherHouses = [...otherBreakdown(periodDeals)].sort((a, b) =>
    sortBy === "deals" ? b.deals - a.deals || b.squareFeet - a.squareFeet || a.firm.localeCompare(b.firm) : b.squareFeet - a.squareFeet || b.deals - a.deals || a.firm.localeCompare(b.firm),
  );
  const openDeals = periodDeals
    .filter((deal) => canonicalHouse(deal.listingFirm) === openFirm || canonicalHouse(deal.procuringFirm) === openFirm)
    .sort((a, b) => b.squareFeet - a.squareFeet || a.address.localeCompare(b.address));
  const lee = ordered.find((row) => isLee(row.firm));
  const totalSf = board.reduce((sum, row) => sum + row.squareFeet, 0);
  const totalDeals = board.reduce((sum, row) => sum + row.deals, 0);
  const marketName = labelList(chosenMarkets.map((id) => marketOptions.find((market) => market.id === id)?.label ?? id));
  const yearName = chosenYears.length ? chosenYears.join(", ") : "No year";
  const quarterName = chosenQuarters.length ? chosenQuarters.map((quarter) => `Q${quarter}`).join(", ") : "Full year";
  const periodName = `${marketName} · ${yearName} · ${quarterName}`;
  const fromLeePro = board.length > 0 && board.every((row) => row.source === "leepro");

  function clearDraft() {
    setDraft(null);
    setSlots(null);
    setNotice("");
  }

  function housesFrom(rows: DraftHouse[]) {
    const incoming: { firm: string; squareFeet: number; deals: number }[] = [];
    for (const row of rows) {
      const firm = row.firm.trim();
      if (!firm && !row.squareFeet.trim() && !row.deals.trim()) continue;
      if (!firm || !row.squareFeet.trim() || !row.deals.trim()) return { ok: false as const, error: "Each house needs a name, square feet, and a whole number of deals." };
      incoming.push({ firm, squareFeet: Number(row.squareFeet.replace(/[$,\s]/g, "")), deals: Number(row.deals.trim()) });
    }
    if (!incoming.length) return { ok: false as const, error: "Add at least one house." };
    if (incoming.some((row) => !Number.isFinite(row.squareFeet) || row.squareFeet < 0 || !Number.isInteger(row.deals) || row.deals < 0)) {
      return { ok: false as const, error: "Each house needs square feet and a whole number of deals." };
    }
    const seen = new Set<string>();
    for (const row of incoming) {
      const key = row.firm.toLowerCase();
      if (seen.has(key)) return { ok: false as const, error: `${row.firm} is listed twice. Combine them onto one line.` };
      seen.add(key);
    }
    return { ok: true as const, rows: incoming };
  }

  async function savePeriod() {
    if (!chosenMarkets.length) {
      setNotice("Pick at least one market.");
      return;
    }
    setSaving(true);
    setNotice("");
    const result = slots?.length
      ? await (async () => {
          const payload: { year: number; quarter: number; rows: { firm: string; squareFeet: number; deals: number }[]; deals: ShareDeal[] }[] = [];
          for (const slot of slots) {
            const houses = housesFrom(slot.rows);
            if (!houses.ok) return { ok: false as const, error: `Q${slot.quarter} ${slot.year}: ${houses.error}` };
            payload.push({ year: slot.year, quarter: slot.quarter, rows: houses.rows, deals: slot.deals });
          }
          return replaceShareMany({ data: { markets: chosenMarkets, slots: payload } }).catch(() => ({ ok: false as const, error: "Market share could not be saved." }));
        })()
      : await (async () => {
          if (chosenYears.length !== 1 || chosenQuarters.length > 1) {
            return { ok: false as const, error: "Pick one year and one quarter. Leave quarters off only for a full-year Excel total. A comp PDF is split by each deal's sign date or sold date." };
          }
          const houses = housesFrom(draft ?? []);
          if (!houses.ok) return houses;
          return replaceShareMany({
            data: {
              markets: chosenMarkets,
              years: chosenYears,
              quarters: chosenQuarters,
              rows: houses.rows,
              ...(fileDeals ? { deals: fileDeals } : {}),
            },
          }).catch(() => ({ ok: false as const, error: "Market share could not be saved." }));
        })();
    setSaving(false);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setDraft(null);
    setSlots(null);
    setFileDeals(null);
    setNotice(`Saved ${result.saved} houses across ${result.periods} ${result.periods === 1 ? "period" : "periods"}.`);
    reload();
  }

  function toggle(list: string[], value: string, keepOne: boolean) {
    const has = list.includes(value);
    if (has && keepOne && list.length === 1) return list;
    return has ? list.filter((item) => item !== value) : [...list, value];
  }

  async function onDealFile(file: File) {
    const pdf = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";
    let grid: unknown[][];
    if (pdf) {
      const lines = await linesFromPdf(file);
      const summary = readCompSummary(lines);
      if (summary.ok) {
        const groups = new Map<string, ShareDeal[]>();
        let undated = 0;
        for (const deal of summary.result.deals) {
          const period = dealQuarter(deal.closedOn);
          if (!period) {
            undated += 1;
            continue;
          }
          const key = `${period.year}-${period.quarter}`;
          groups.set(key, [...(groups.get(key) ?? []), deal]);
        }
        const next = [...groups.entries()]
          .map(([key, deals]) => {
            const [year, quarter] = key.split("-").map(Number);
            return { year: year ?? 0, quarter: quarter ?? 0, deals, rows: draftFrom(collapsePaste(tabulateDeals(deals))) };
          })
          .sort((a, b) => a.year - b.year || a.quarter - b.quarter);
        if (!next.length) {
          setNotice("No comps had a sign date or sold date, so they could not be placed in a quarter.");
          return;
        }
        setSlots(next);
        setDraft(null);
        setFileDeals(null);
        const label = next.map((slot) => `Q${slot.quarter} ${slot.year} (${slot.deals.length})`).join(", ");
        setNotice(`Split ${summary.result.deals.length - undated} comps by sign date or sold date into ${label}.${undated ? ` ${undated} had no date and were left out.` : ""} Each quarter is saved on its own for the markets turned on.`);
        return;
      }
      grid = await gridFromPdf(file);
    } else {
      const XLSX = await import("xlsx");
      const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = book.Sheets[book.SheetNames[0] ?? ""];
      if (!sheet) {
        setNotice("That workbook has no sheet.");
        return;
      }
      grid = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" }) as unknown[][];
    }
    const parsed = readDealGrid(grid);
    if (!parsed.ok) {
      setNotice(parsed.error);
      return;
    }
    const rolled = collapsePaste(parsed.result.rows);
    setSlots(null);
    setDraft(draftFrom(rolled));
    setFileDeals(null);
    const kind = parsed.result.mode === "sides" ? `${parsed.result.counted.toLocaleString()} sides` : `${parsed.result.counted.toLocaleString()} house rows`;
    setNotice(`Tabulated ${kind} into ${rolled.length} lines, including Other${parsed.result.skipped ? `. ${parsed.result.skipped} rows were skipped` : ""}. Change any total, then save.`);
  }

  async function exportPdf() {
    if (!board.length) return;
    setExporting(true);
    setNotice("");
    try {
      await downloadSharePdf({ market: marketName, periodName, board: ordered, totalSf, totalDeals, fromLeePro, rolled: period.rolled || period.combined });
    } catch {
      setNotice("The PDF could not be built.");
    } finally {
      setExporting(false);
    }
  }

  if (!rows) return <p className="text-sm text-muted">Opening market share…</p>;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-deep">Market share</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink">Deals completed</h1>
          <p className="mt-1 text-sm text-muted">
            {marketName} · {periodName.replace(`${marketName} · `, "")} · {sortBy === "deals" ? "Sorted by deals" : "Sorted by square feet"}
            {hideOther ? " · Other hidden" : ""}
            {period.rolled ? " · year rolled up from the quarters on file" : ""}
            {period.combined && !period.rolled ? " · combined from the periods you selected" : ""}
          </p>
        </div>
        <button
          type="button"
          disabled={!board.length || exporting}
          onClick={() => void exportPdf()}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink shadow-card transition duration-150 hover:border-deep disabled:opacity-50"
        >
          <FileDown className="size-4" aria-hidden="true" />
          {exporting ? "Building PDF…" : "Export PDF"}
        </button>
      </div>

      <div className="mt-4 grid gap-3 rounded-xl bg-white p-3 shadow-card">
        <FilterRow label="Markets">
          {marketOptions.map((item) => (
            <Chip
              key={item.id}
              on={chosenMarkets.includes(item.id)}
              label={item.label}
              onClick={() => {
                clearDraft();
                setMarketsOn((current) => toggle(current, item.id, true));
              }}
            />
          ))}
        </FilterRow>
        <FilterRow label="Years">
          {yearOptions.map((value) => (
            <Chip
              key={value}
              on={chosenYears.includes(value)}
              label={String(value)}
              onClick={() => {
                clearDraft();
                setYearsOn((current) => toggle(current.map(String), String(value), true).map(Number));
              }}
            />
          ))}
        </FilterRow>
        <FilterRow label="Quarters">
          {[1, 2, 3, 4].map((value) => (
            <Chip
              key={value}
              on={chosenQuarters.includes(value)}
              label={`Q${value}`}
              onClick={() => {
                clearDraft();
                setQuartersOn((current) => toggle(current.map(String), String(value), false).map(Number));
              }}
            />
          ))}
          <span className="text-xs text-muted">None selected uses the full year.</span>
        </FilterRow>
        <FilterRow label="Sort">
          <Chip on={sortBy === "sf"} label="Square feet" onClick={() => setSortBy("sf")} />
          <Chip on={sortBy === "deals"} label="Deals" onClick={() => setSortBy("deals")} />
          {hasOther ? (
            <Chip on={hideOther} label={hideOther ? "Other hidden" : "Hide Other"} onClick={() => setHideOther((value) => !value)} />
          ) : null}
        </FilterRow>
      </div>

      {error ? <p className="mt-4 text-sm text-red-deep">{error}</p> : null}

      {!board.length ? (
        <p className="mt-8 text-sm text-muted">
          No share for {periodName}. An administrator can upload the deal report for the markets, years, and quarters selected above.
        </p>
      ) : (
        <section className="mt-5 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          <div className="h-1 bg-crimson" />
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-4">
            <p className="max-w-xl text-sm font-semibold text-deep">
              {lee
                ? `Lee & Associates: ${ordinal(lee.rankDeals)} in deals completed (${lee.deals.toLocaleString()}) | ${ordinal(lee.rankSf)} in square feet (${pct(lee.share)})`
                : "Lee & Associates is not on this report."}
            </p>
            <p className="text-sm font-semibold text-ink">{periodName} Market Share Report</p>
          </div>
          <div className="grid gap-6 p-4 lg:grid-cols-2">
            <div className="grid content-start gap-2">
              {ordered.map((row, index) => {
                const width = sortBy === "deals" ? (totalDeals > 0 ? (row.deals / totalDeals) * 100 : 0) : row.share;
                return (
                  <div key={row.id} className="grid grid-cols-[7.5rem_1fr_3.25rem] items-center gap-2">
                    {isAdmin || /^other$/i.test(row.firm) ? (
                      <button
                        type="button"
                        aria-expanded={openFirm === row.firm}
                        onClick={() => setOpenFirm((current) => (current === row.firm ? "" : row.firm))}
                        className={`truncate text-left text-xs font-medium underline-offset-2 hover:underline ${isLee(row.firm) ? "text-deep" : "text-ink-soft"}`}
                      >
                        {row.firm}
                      </button>
                    ) : (
                      <p className={`truncate text-xs font-medium ${isLee(row.firm) ? "text-deep" : "text-ink-soft"}`}>{row.firm}</p>
                    )}
                    <div className="h-3 overflow-hidden rounded-full bg-paper">
                      <div className="h-full rounded-full" style={{ width: `${Math.max(1.5, width)}%`, background: firmColor(row.firm, index) }} />
                    </div>
                    <p className="text-right text-xs font-semibold tabular-nums text-ink">{pct(width)}</p>
                  </div>
                );
              })}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Rank</th>
                    <th className="px-3 py-2 font-medium">Brokerage house</th>
                    <th className="px-3 py-2 font-medium">
                      <button type="button" onClick={() => setSortBy("sf")} className={sortBy === "sf" ? "text-deep" : ""}>Square feet</button>
                    </th>
                    <th className="px-3 py-2 font-medium">Share</th>
                    <th className="px-3 py-2 font-medium">
                      <button type="button" onClick={() => setSortBy("deals")} className={sortBy === "deals" ? "text-deep" : ""}>Deals</button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ordered.map((row) => (
                    <tr key={row.id} className={isLee(row.firm) ? "border-t border-line bg-blush" : "border-t border-line"}>
                      <td className="px-3 py-2 tabular-nums">{sortBy === "deals" ? row.rankDeals : row.rankSf}</td>
                      <td className={`px-3 py-2 font-medium ${isLee(row.firm) ? "text-deep" : "text-ink"}`}>
                        {isAdmin || /^other$/i.test(row.firm) ? (
                          <button
                            type="button"
                            aria-expanded={openFirm === row.firm}
                            onClick={() => setOpenFirm((current) => (current === row.firm ? "" : row.firm))}
                            className="text-left underline-offset-2 hover:underline"
                          >
                            {row.firm}
                          </button>
                        ) : (
                          row.firm
                        )}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{sf(row.squareFeet)}</td>
                      <td className="px-3 py-2 tabular-nums">{pct(row.share)}</td>
                      <td className="px-3 py-2 font-semibold tabular-nums">{row.deals.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {openFirm && /^other$/i.test(openFirm) ? (
            <div className="border-t border-line px-4 py-4">
              <h3 className="text-sm font-semibold text-ink">Who is in Other</h3>
              <p className="mt-1 text-sm text-muted">
                {otherHouses.length
                  ? `${otherHouses.length.toLocaleString()} ${otherHouses.length === 1 ? "house" : "houses"}. Each line is counted the same way as the Other total.`
                  : "The houses inside Other are not saved for this period. Upload the comp summary and save it."}
              </p>
              {otherHouses.length ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[28rem] text-left text-sm">
                    <thead className="text-[11px] uppercase tracking-wide text-muted">
                      <tr>
                        {["Brokerage", "Square feet", "Deals"].map((label) => (
                          <th key={label} className="px-3 py-2 font-medium">{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {otherHouses.map((house) => (
                        <tr key={house.firm} className="border-t border-line">
                          <td className="px-3 py-2 font-medium">{house.firm}</td>
                          <td className="px-3 py-2 tabular-nums">{sf(house.squareFeet)}</td>
                          <td className="px-3 py-2 font-semibold tabular-nums">{house.deals.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
          {isAdmin && openFirm && !/^other$/i.test(openFirm) ? (
            <div className="border-t border-line px-4 py-4">
              <h3 className="text-sm font-semibold text-ink">{openFirm}</h3>
              <p className="mt-1 text-sm text-muted">
                {openDeals.length
                  ? `${openDeals.length.toLocaleString()} ${openDeals.length === 1 ? "deal" : "deals"}. Comp SF is the size. Both brokerages are listed.`
                  : "No deals are saved for this house yet. Upload the comp summary and save it."}
              </p>
              {openDeals.length ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-left text-sm">
                    <thead className="text-[11px] uppercase tracking-wide text-muted">
                      <tr>
                        {["Address", "Comp SF", "Listing brokerage", "Procuring brokerage"].map((label) => (
                          <th key={label} className="px-3 py-2 font-medium">{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {openDeals.map((deal, index) => (
                        <tr key={`${deal.address}-${deal.squareFeet}-${index}`} className="border-t border-line">
                          <td className="px-3 py-2">{deal.address || "—"}</td>
                          <td className="px-3 py-2 tabular-nums">{sf(deal.squareFeet)}</td>
                          <td className="px-3 py-2">{deal.listingFirm || "—"}</td>
                          <td className="px-3 py-2">{deal.procuringFirm || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
          <p className="border-t border-line px-4 py-3 text-xs leading-5 text-muted">
            {fromLeePro ? "Source: LeePro Analytics. " : ""}
            {sf(totalSf)} SF across {totalDeals.toLocaleString()} deals. {sortBy === "deals" ? "Ranked by deals." : "Ranked by square feet."}
            {hideOther ? " Other is hidden, so the shares are retabulated without it." : " Named houses are the majors. Every other house is included in Other. Click Other to see who is in it."}
            {" "}If the same house is on both sides, it counts as one deal and the square feet are added once. Different houses each get the deal and the square feet.
          </p>
        </section>
      )}

      {isAdmin ? (
        <section className="mt-4 rounded-xl border border-line bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-ink">Upload this selection</h2>
          <p className="mt-1 text-sm text-muted">
            Upload an Excel file or a comp-summary PDF for the markets turned on. A PDF is split by each deal's sign date or sold date, so one file can cover more than one quarter. An Excel total needs one year and one quarter, or no quarter for a full year. Major houses stay on their own line, and everyone else is totaled as Other. Change the totals before they are saved. Saving replaces what is already stored for those periods.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="max-w-full text-sm text-ink file:mr-3 file:h-10 file:rounded-lg file:border-0 file:bg-ink file:px-4 file:text-sm file:font-semibold file:text-white"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onDealFile(file);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => {
                setSlots(null);
                setDraft(
                  draftFrom(
                    board.map((row) => ({ firm: row.firm, squareFeet: row.squareFeet, deals: row.deals })),
                  ),
                );
              }}
              className="h-10 rounded-lg border border-line bg-paper px-4 text-sm font-medium text-ink"
            >
              Edit saved totals
            </button>
          </div>
          {slots?.map((slot) => (
            <div key={`${slot.year}-${slot.quarter}`} className="mt-4">
              <h3 className="text-sm font-semibold text-ink">Q{slot.quarter} {slot.year}</h3>
              <p className="mt-1 text-xs text-muted">{slot.deals.length.toLocaleString()} comps from the sign date or sold date.</p>
              <DraftTable
                rows={slot.rows}
                onChange={(rows) => setSlots((current) => current?.map((item) => item.year === slot.year && item.quarter === slot.quarter ? { ...item, rows } : item) ?? null)}
              />
            </div>
          ))}
          {slots?.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => void savePeriod()}
                className="h-10 rounded-lg bg-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {saving ? "Saving…" : `Save ${slots.map((slot) => `Q${slot.quarter} ${slot.year}`).join(", ")}`}
              </button>
              <button type="button" onClick={clearDraft} className="h-10 px-2 text-sm text-muted hover:text-ink">
                Cancel
              </button>
            </div>
          ) : null}
          {draft ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[32rem] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-muted">
                  <tr>
                    {["Brokerage house", "Square feet", "Deals", ""].map((label) => (
                      <th key={label || "remove"} className="px-2 py-2 font-medium">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {draft.map((row) => (
                    <tr key={row.key} className="border-t border-line">
                      <td className="px-2 py-2">
                        <input
                          value={row.firm}
                          onChange={(event) => setDraft((current) => current?.map((item) => item.key === row.key ? { ...item, firm: event.target.value } : item) ?? null)}
                          className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm text-ink outline-none focus:border-deep"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.squareFeet}
                          inputMode="numeric"
                          onChange={(event) => setDraft((current) => current?.map((item) => item.key === row.key ? { ...item, squareFeet: event.target.value } : item) ?? null)}
                          className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm tabular-nums text-ink outline-none focus:border-deep"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          value={row.deals}
                          inputMode="numeric"
                          onChange={(event) => setDraft((current) => current?.map((item) => item.key === row.key ? { ...item, deals: event.target.value } : item) ?? null)}
                          className="h-10 w-28 rounded-lg border border-line bg-paper px-3 text-sm tabular-nums text-ink outline-none focus:border-deep"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={() => setDraft((current) => current?.filter((item) => item.key !== row.key) ?? null)}
                          className="text-sm text-muted hover:text-deep"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setDraft((current) => [...(current ?? []), { key: crypto.randomUUID(), firm: "", squareFeet: "", deals: "" }])}
                  className="h-10 rounded-lg border border-line px-4 text-sm font-medium text-ink"
                >
                  Add a house
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void savePeriod()}
                  className="h-10 rounded-lg bg-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save this period"}
                </button>
                <button type="button" onClick={clearDraft} className="h-10 px-2 text-sm text-muted hover:text-ink">
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
          {notice ? <p className="mt-3 text-sm text-ink-soft">{notice}</p> : null}
        </section>
      ) : notice ? <p className="mt-3 text-sm text-ink-soft">{notice}</p> : null}
    </div>
  );
}

function DraftTable({ rows, onChange }: { rows: DraftHouse[]; onChange: (rows: DraftHouse[]) => void }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[32rem] text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wide text-muted">
          <tr>
            {["Brokerage house", "Square feet", "Deals", ""].map((label) => (
              <th key={label || "remove"} className="px-2 py-2 font-medium">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-line">
              <td className="px-2 py-2">
                <input
                  value={row.firm}
                  onChange={(event) => onChange(rows.map((item) => item.key === row.key ? { ...item, firm: event.target.value } : item))}
                  className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm text-ink outline-none focus:border-deep"
                />
              </td>
              <td className="px-2 py-2">
                <input
                  value={row.squareFeet}
                  inputMode="numeric"
                  onChange={(event) => onChange(rows.map((item) => item.key === row.key ? { ...item, squareFeet: event.target.value } : item))}
                  className="h-10 w-full rounded-lg border border-line bg-paper px-3 text-sm tabular-nums text-ink outline-none focus:border-deep"
                />
              </td>
              <td className="px-2 py-2">
                <input
                  value={row.deals}
                  inputMode="numeric"
                  onChange={(event) => onChange(rows.map((item) => item.key === row.key ? { ...item, deals: event.target.value } : item))}
                  className="h-10 w-28 rounded-lg border border-line bg-paper px-3 text-sm tabular-nums text-ink outline-none focus:border-deep"
                />
              </td>
              <td className="px-2 py-2">
                <button type="button" onClick={() => onChange(rows.filter((item) => item.key !== row.key))} className="text-sm text-muted hover:text-deep">
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function labelList(items: string[]) {
  if (!items.length) return "No market";
  if (items.length <= 3) return items.join(", ");
  return `${items.slice(0, 2).join(", ")} +${items.length - 2}`;
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="w-20 shrink-0 text-[11px] font-medium text-muted">{label}</p>
      {children}
    </div>
  );
}

function Chip({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`h-9 rounded-lg px-3 text-sm font-medium ${on ? "bg-crimson text-white" : "bg-surface text-ink shadow-card"}`}
    >
      {label}
    </button>
  );
}

async function linesFromPdf(file: File) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const lines: string[] = [];
  for (let number = 1; number <= Math.min(doc.numPages, 80); number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    const items = (content.items as PdfTextItem[]).flatMap((item) => {
      const str = item.str?.replace(/\s+/g, " ").trim() ?? "";
      const x = item.transform?.[4];
      const y = item.transform?.[5];
      if (!str || typeof x !== "number" || typeof y !== "number") return [];
      return [{ str, x, y }];
    });
    const bands: { y: number; cells: { str: string; x: number }[] }[] = [];
    for (const item of items) {
      const band = bands.find((row) => Math.abs(row.y - item.y) < 2);
      if (band) band.cells.push(item);
      else bands.push({ y: item.y, cells: [item] });
    }
    bands.sort((a, b) => b.y - a.y);
    for (const band of bands) {
      lines.push(band.cells.sort((a, b) => a.x - b.x).map((cell) => cell.str).join(" "));
    }
  }
  return lines;
}

async function gridFromPdf(file: File) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const grid: string[][] = [];
  for (let number = 1; number <= Math.min(doc.numPages, 30); number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    grid.push(...gridFromPdfItems(content.items as PdfTextItem[]));
  }
  return grid;
}

async function downloadSharePdf({
  market,
  periodName,
  board,
  totalSf,
  totalDeals,
  fromLeePro,
  rolled,
}: {
  market: string;
  periodName: string;
  board: ReturnType<typeof standings>;
  totalSf: number;
  totalDeals: number;
  fromLeePro: boolean;
  rolled: boolean;
}) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const page = doc.addPage([792, 612]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.09, 0.16, 0.32);
  const crimson = rgb(0.8, 0.09, 0.25);
  const white = rgb(1, 1, 1);
  const ink = rgb(0.11, 0.11, 0.12);
  const muted = rgb(0.43, 0.43, 0.45);
  const blush = rgb(0.97, 0.91, 0.93);
  const line = rgb(0.9, 0.9, 0.92);
  const pageW = 792;
  const pageH = 612;
  const headerH = 64;
  page.drawRectangle({ x: 0, y: pageH - headerH, width: pageW, height: headerH, color: navy });
  page.drawSvgPath("M 548,0 L 572,0 L 628,64 L 604,64 Z", { x: 0, y: pageH, color: crimson });
  page.drawSvgPath(`M 572,0 L ${pageW},0 L ${pageW},64 L 628,64 Z`, { x: 0, y: pageH, color: white });
  const title = `Market share · ${market}`.slice(0, 48);
  page.drawText(title, { x: 28, y: pageH - 28, size: 16, font: bold, color: white });
  page.drawText(periodName, { x: 28, y: pageH - 46, size: 10, font, color: rgb(0.82, 0.86, 0.91) });
  page.drawText("LEE & ASSOCIATES", { x: pageW - 28 - bold.widthOfTextAtSize("LEE & ASSOCIATES", 9), y: pageH - 36, size: 9, font: bold, color: crimson });
  const lee = board.find((row) => isLee(row.firm));
  let callout = lee
    ? `Lee & Associates: #${lee.rankDeals} in deals completed (${lee.deals.toLocaleString()}) | #${lee.rankSf} in square feet (${pct(lee.share)})`
    : "Lee & Associates is not on this report.";
  while (callout.length > 24 && bold.widthOfTextAtSize(callout, 10) > pageW - 56) callout = callout.slice(0, -1);
  page.drawText(callout, { x: 28, y: pageH - headerH - 22, size: 10, font: bold, color: crimson });
  const headers = ["Rank", "Brokerage house", "Square feet", "Share", "Deals", ""];
  const widths = [36, 150, 90, 58, 52, 150];
  let x = 28;
  let y = pageH - headerH - 46;
  headers.forEach((label, index) => {
    page.drawText(label, { x, y, size: 8, font: bold, color: muted });
    x += widths[index] ?? 0;
  });
  y -= 8;
  page.drawRectangle({ x: 28, y, width: pageW - 56, height: 0.6, color: line });
  board.slice(0, 18).forEach((row, index) => {
    y -= 22;
    if (isLee(row.firm)) page.drawRectangle({ x: 24, y: y - 6, width: pageW - 48, height: 20, color: blush });
    const values = [String(row.rankSf), row.firm, sf(row.squareFeet), pct(row.share), row.deals.toLocaleString()];
    let cell = 28;
    values.forEach((value, cellIndex) => {
      const face = cellIndex === 1 || isLee(row.firm) ? bold : font;
      page.drawText(value.slice(0, 32), { x: cell, y, size: 9, font: face, color: isLee(row.firm) ? crimson : ink });
      cell += widths[cellIndex] ?? 0;
    });
    const barX = 28 + widths.slice(0, 5).reduce((sum, width) => sum + width, 0);
    const color = firmColor(row.firm, index);
    const red = Number.parseInt(color.slice(1, 3), 16) / 255;
    const green = Number.parseInt(color.slice(3, 5), 16) / 255;
    const blue = Number.parseInt(color.slice(5, 7), 16) / 255;
    page.drawRectangle({ x: barX, y: y - 2, width: Math.max(2, ((widths[5] ?? 150) - 8) * (row.share / 100)), height: 8, color: rgb(red, green, blue) });
  });
  const note = `${fromLeePro ? "Source: LeePro Analytics. " : ""}${sf(totalSf)} SF across ${totalDeals.toLocaleString()} deals.${rolled ? " Year is the sum of quarters on file." : ""} Ranked by square feet. The same house on both sides counts once.`;
  page.drawText(note.slice(0, 170), { x: 28, y: 22, size: 8, font, color: muted });
  const bytes = await doc.save();
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `lee-market-share-${market.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${periodName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}
