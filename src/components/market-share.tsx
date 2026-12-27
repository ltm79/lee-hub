import { useEffect, useMemo, useState } from "react";
import { FileDown } from "lucide-react";
import { listShare, replaceShare } from "@/lib/market.share.functions";
import {
  firmColor,
  isLee,
  parseSharePaste,
  periodRows,
  standings,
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

export function MarketShare({ isAdmin, homeMarket = "" }: { isAdmin: boolean; homeMarket?: string }) {
  const [rows, setRows] = useState<ShareRow[] | null>(null);
  const [error, setError] = useState("");
  const [market, setMarket] = useState("");
  const [year, setYear] = useState(0);
  const [span, setSpan] = useState<"year" | "quarter">("year");
  const [quarter, setQuarter] = useState(1);
  const [paste, setPaste] = useState("");
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");

  function reload() {
    void listShare()
      .then((result) => {
        if (!result.ok) {
          setError(result.error);
          setRows([]);
          return;
        }
        setError("");
        setRows(result.rows);
      })
      .catch(() => {
        setError("Market share could not be loaded.");
        setRows([]);
      });
  }

  useEffect(() => {
    reload();
  }, []);

  const markets = useMemo(() => [...new Set((rows ?? []).map((row) => row.market))].sort(), [rows]);
  const chosenMarket = markets.includes(market) ? market : markets.includes(homeMarket) ? homeMarket : (markets[0] ?? "San Gabriel Valley");
  const years = useMemo(
    () => [...new Set((rows ?? []).filter((row) => row.market === chosenMarket).map((row) => row.year))].sort((a, b) => b - a),
    [rows, chosenMarket],
  );
  const chosenYear = years.includes(year) ? year : (years[0] ?? new Date().getFullYear());
  const period = periodRows(rows ?? [], chosenMarket, chosenYear, span === "year" ? "year" : quarter);
  const board = standings(period.rows);
  const lee = board.find((row) => isLee(row.firm));
  const totalSf = board.reduce((sum, row) => sum + row.squareFeet, 0);
  const totalDeals = board.reduce((sum, row) => sum + row.deals, 0);
  const periodName = span === "year" ? String(chosenYear) : `Q${quarter} ${chosenYear}`;
  const fromLeePro = board.length > 0 && board.every((row) => row.source === "leepro");

  async function savePeriod() {
    const parsed = parseSharePaste(paste);
    if (!parsed.ok) {
      setNotice(parsed.error);
      return;
    }
    setSaving(true);
    setNotice("");
    const result = await replaceShare({
      data: { market: chosenMarket, year: chosenYear, quarter: span === "year" ? 0 : quarter, rows: parsed.rows },
    }).catch(() => ({ ok: false as const, error: "Market share could not be saved." }));
    setSaving(false);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setPaste("");
    setNotice(`Saved ${result.saved} houses for ${periodName}.`);
    reload();
  }

  async function exportPdf() {
    if (!board.length) return;
    setExporting(true);
    setNotice("");
    try {
      await downloadSharePdf({ market: chosenMarket, periodName, board, totalSf, totalDeals, fromLeePro, rolled: period.rolled });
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
            {chosenMarket} · {periodName} · Share of square feet
            {period.rolled ? " · rolled up from the quarters on file" : ""}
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

      <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-white p-2 shadow-card sm:grid-cols-4">
        <label className="grid gap-1 text-[11px] font-medium text-muted">
          Market
          <select
            value={chosenMarket}
            onChange={(event) => setMarket(event.target.value)}
            className="h-10 rounded-lg border border-transparent bg-surface px-3 text-sm font-medium text-ink"
          >
            {(markets.length ? markets : [chosenMarket]).map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-medium text-muted">
          Show
          <select
            value={span}
            onChange={(event) => setSpan(event.target.value === "quarter" ? "quarter" : "year")}
            className="h-10 rounded-lg border border-transparent bg-surface px-3 text-sm font-medium text-ink"
          >
            <option value="year">Year</option>
            <option value="quarter">Quarter</option>
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-medium text-muted">
          Year
          <select
            value={chosenYear}
            onChange={(event) => setYear(Number(event.target.value))}
            className="h-10 rounded-lg border border-transparent bg-surface px-3 text-sm font-medium text-ink"
          >
            {(years.length ? years : [chosenYear]).map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-medium text-muted">
          Quarter
          <select
            value={quarter}
            disabled={span === "year"}
            onChange={(event) => setQuarter(Number(event.target.value))}
            className="h-10 rounded-lg border border-transparent bg-surface px-3 text-sm font-medium text-ink disabled:opacity-50"
          >
            {[1, 2, 3, 4].map((value) => (
              <option key={value} value={value}>Q{value}</option>
            ))}
          </select>
        </label>
      </div>

      {error ? <p className="mt-4 text-sm text-red-deep">{error}</p> : null}

      {!board.length ? (
        <p className="mt-8 text-sm text-muted">
          No share for {chosenMarket} in {periodName}. An administrator can paste the houses for this period.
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
              {board.map((row, index) => (
                <div key={row.id} className="grid grid-cols-[7.5rem_1fr_3.25rem] items-center gap-2">
                  <p className={`truncate text-xs font-medium ${isLee(row.firm) ? "text-deep" : "text-ink-soft"}`}>{row.firm}</p>
                  <div className="h-3 overflow-hidden rounded-full bg-paper">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(1.5, row.share)}%`, background: firmColor(row.firm, index) }} />
                  </div>
                  <p className="text-right text-xs font-semibold tabular-nums text-ink">{pct(row.share)}</p>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-muted">
                  <tr>
                    {["Rank", "Brokerage house", "Square feet", "Share", "Deals"].map((label) => (
                      <th key={label} className="px-3 py-2 font-medium">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {board.map((row) => (
                    <tr key={row.id} className={isLee(row.firm) ? "border-t border-line bg-blush" : "border-t border-line"}>
                      <td className="px-3 py-2 tabular-nums">{row.rankSf}</td>
                      <td className={`px-3 py-2 font-medium ${isLee(row.firm) ? "text-deep" : "text-ink"}`}>{row.firm}</td>
                      <td className="px-3 py-2 tabular-nums">{sf(row.squareFeet)}</td>
                      <td className="px-3 py-2 tabular-nums">{pct(row.share)}</td>
                      <td className="px-3 py-2 font-semibold tabular-nums">{row.deals.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="border-t border-line px-4 py-3 text-xs leading-5 text-muted">
            {fromLeePro ? "Source: LeePro Analytics. " : ""}
            {sf(totalSf)} SF across {totalDeals.toLocaleString()} sides. Ranked by square feet. Share is of the houses in this report. A deal is one side: a house on both sides counts as two deals, and the square feet are credited on each side.
          </p>
        </section>
      )}

      {isAdmin ? (
        <section className="mt-4 rounded-xl border border-line bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-ink">
            {span === "year" ? `Replace the ${chosenYear} annual report` : `Replace ${periodName}`}
          </h2>
          <p className="mt-1 text-sm text-muted">
            One house per line: name, square feet, deals. This replaces only {periodName} for {chosenMarket}.
          </p>
          <textarea
            value={paste}
            onChange={(event) => setPaste(event.target.value)}
            rows={6}
            placeholder={"JLL, 2741992, 18\nLee & Associates, 2022149, 160"}
            className="mt-3 w-full rounded-lg border border-line bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-deep"
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={() => void savePeriod()}
              className="h-10 rounded-lg bg-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save this period"}
            </button>
            {notice ? <p className="text-sm text-ink-soft">{notice}</p> : null}
          </div>
        </section>
      ) : notice ? <p className="mt-3 text-sm text-ink-soft">{notice}</p> : null}
    </div>
  );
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
  const note = `${fromLeePro ? "Source: LeePro Analytics. " : ""}${sf(totalSf)} SF across ${totalDeals.toLocaleString()} sides.${rolled ? " Year is the sum of quarters on file." : ""} Ranked by square feet. A deal is one side. Square feet are credited on each side.`;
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
