import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { FileDown } from "lucide-react";
import { MarketData } from "@/components/market-data";
import { listMarket } from "@/lib/market.functions";
import {
  absorptionContributors,
  absorptionRead,
  change,
  compactSf,
  deltaTone,
  dollars,
  findPoint,
  fullSf,
  movement,
  movementText,
  percent,
  periodLabel,
  price,
  priorPeriod,
  quarterName,
  rent,
  rentGrowth,
  rentGrowthDrivers,
  rentGrowthPlaces,
  resolveSeries,
} from "@/lib/market.metrics";
import { SUBMARKETS } from "@/lib/market.places";
import type { MarketField, MarketPoint } from "@/lib/market.types";

const TABS = ["Overview", "Submarkets", "Vacancy", "Rent", "Leasing", "Construction", "Sales", "Data"] as const;
type Tab = (typeof TABS)[number];

const CRIMSON = "#cd163f";
const TEAL = "#1a6b74";
const SAND = "#8a5a2b";
const ABSORPTION_COLORS: Record<string, string> = {
  "LA Central": CRIMSON,
  "San Gabriel Valley": TEAL,
  "Mid Counties": SAND,
  "South Bay": "#3d4c6b",
  "Inland Empire West": "#6b4c7a",
  "Inland Empire East": "#b86e00",
};

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1 text-[11px] font-medium text-muted">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 rounded-lg border border-transparent bg-surface px-3 text-sm font-medium text-ink transition duration-150 hover:border-line focus:border-deep focus:outline-none"
      >
        {options.map((option) => (
          <option key={option.value || "all"} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Kpi({
  label,
  value,
  field,
  qoq,
  yoy,
}: {
  label: string;
  value: string;
  field: MarketField;
  qoq: number | null;
  yoy: number | null;
}) {
  return (
    <article className="px-4 py-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight text-ink">{value}</p>
      <p className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
        <span className={`rounded-full bg-paper px-2 py-0.5 ${deltaTone(field, yoy)}`}>YoY {movementText(field, yoy) || "—"}</span>
        <span className={`rounded-full bg-paper px-2 py-0.5 ${deltaTone(field, qoq)}`}>QoQ {movementText(field, qoq) || "—"}</span>
      </p>
    </article>
  );
}

function ChartCard({ title, caption, range, legend, rows, children }: { title: string; caption: string; range: string; legend: { key: string; name: string; color: string; unit: "percent" | "sf" | "money" | "count" }[]; rows: Record<string, string | number | null>[]; children: ReactNode }) {
  const chartRef = useRef<HTMLDivElement>(null);
  const user = useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preparedBy = user?.displayName?.trim() || user?.primaryEmail?.split("@")[0] || "Lee & Associates";
  return (
    <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <div className="flex flex-wrap gap-3">
          {legend.map((item) => (
            <span key={item.name} className="inline-flex items-center gap-1.5 text-[11px] text-muted">
              <span className="size-2 rounded-full" style={{ background: item.color }} />
              {item.name}
            </span>
          ))}
        </div>
      </div>
      <div ref={chartRef} className="mt-3 h-64">{children}</div>
      <div className="mt-2 flex items-center justify-end gap-2">
        {error ? <p className="text-xs text-deep">{error}</p> : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const node = chartRef.current;
            if (!node) return;
            setBusy(true);
            setError("");
            void exportChartPdf(node, title, caption, range, legend, rows, preparedBy)
              .catch(() => setError("The PDF could not be created."))
              .finally(() => setBusy(false));
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink transition duration-150 hover:border-deep hover:text-deep disabled:opacity-60"
        >
          <FileDown className="size-3.5" />
          {busy ? "Creating…" : "Export PDF"}
        </button>
      </div>
    </section>
  );
}

const ChartPlace = createContext("Industrial");

function pdfSafe(value: string) {
  return value.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
}

function pdfFit(text: string, face: { widthOfTextAtSize: (value: string, size: number) => number }, size: number, max: number) {
  let value = pdfSafe(text);
  if (face.widthOfTextAtSize(value, size) <= max) return value;
  while (value.length > 1 && face.widthOfTextAtSize(`${value}...`, size) > max) value = value.slice(0, -1);
  return `${value}...`;
}

async function rasterSvg(url: string, width: number, viewBox?: string) {
  let xml = await fetch(url).then((response) => {
    if (!response.ok) throw new Error("Logo missing");
    return response.text();
  });
  if (viewBox) {
    xml = xml
      .replace(/viewBox="[^"]+"/, `viewBox="${viewBox}"`)
      .replace(/\swidth="[^"]*"/, "")
      .replace(/\sheight="[^"]*"/, "");
    const box = /viewBox="([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)"/.exec(xml);
    const boxW = box?.[3] ?? String(width);
    const boxH = box?.[4] ?? String(width);
    xml = xml.replace("<svg", `<svg width="${boxW}" height="${boxH}"`);
  }
  const view = /viewBox="(?:[\d.]+ ){2}([\d.]+) ([\d.]+)"/.exec(xml);
  const vbW = Number(view?.[1] ?? width);
  const vbH = Number(view?.[2] ?? width);
  const height = Math.max(1, Math.round(width * (vbH / vbW)));
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const next = new Image();
    next.onload = () => resolve(next);
    next.onerror = () => reject(new Error("Logo missing"));
    next.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  });
  const canvas = document.createElement("canvas");
  const scale = 3;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Logo missing");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error("Logo missing"));
      else void blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
  return { bytes, width, height };
}

function tableNumber(value: unknown, unit: "percent" | "sf" | "money" | "count", key: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  if (unit === "count" || key === "saleCount") return Math.round(value).toLocaleString("en-US");
  if (unit === "percent") return `${value.toFixed(1)}%`;
  if (unit === "money") {
    if (key === "rent" || key === "direct") return `$${value.toFixed(2)}`;
    return `$${value.toLocaleString("en-US", { maximumFractionDigits: value >= 20 ? 0 : 2 })}`;
  }
  return Math.round(value).toLocaleString("en-US");
}

async function exportChartPdf(
  node: HTMLElement,
  title: string,
  caption: string,
  range: string,
  legend: { key: string; name: string; color: string; unit: "percent" | "sf" | "money" | "count" }[],
  rows: Record<string, string | number | null>[],
  preparedBy: string,
) {
  const svg = node.querySelector("svg");
  if (!svg) throw new Error("No chart");
  const box = svg.getBoundingClientRect();
  if (box.width < 10 || box.height < 10) throw new Error("Chart is not ready");
  const clone = svg.cloneNode(true) as SVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(Math.round(box.width)));
  clone.setAttribute("height", String(Math.round(box.height)));
  const xml = new XMLSerializer().serializeToString(clone);
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const next = new Image();
    next.onload = () => resolve(next);
    next.onerror = () => reject(new Error("Chart image failed"));
    next.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  });
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(box.width * scale);
  canvas.height = Math.round(box.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Chart image failed");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<ArrayBuffer>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error("Chart image failed"));
      else void blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const pageW = 792;
  const pageH = 612;
  const page = doc.addPage([pageW, pageH]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.12, 0.13);
  const muted = rgb(0.35, 0.38, 0.44);
  const crimson = rgb(0.8, 0.09, 0.25);
  const navy = rgb(0.1, 0.16, 0.28);
  const white = rgb(1, 1, 1);
  const mist = rgb(0.82, 0.86, 0.91);
  const picture = await doc.embedPng(png);
  const stamped = new Date().toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
  const edge = 28;
  const headerH = 86;
  const slashTop = 496;
  const slashBottom = 588;
  page.drawRectangle({ x: 0, y: pageH - headerH, width: pageW, height: headerH, color: navy });
  page.drawSvgPath(`M ${slashTop - 11},0 L ${slashTop},0 L ${slashBottom},${headerH} L ${slashBottom - 11},${headerH} Z`, { x: 0, y: pageH, color: crimson });
  page.drawSvgPath(`M ${slashTop},0 L ${pageW},0 L ${pageW},${headerH} L ${slashBottom},${headerH} Z`, { x: 0, y: pageH, color: white });
  const safeTitle = pdfFit(title, bold, 18, slashTop - edge - 24) || "Chart";
  page.drawText(safeTitle, { x: edge, y: pageH - 34, size: 18, font: bold, color: white });
  const span = pdfFit(range.replace(/[–—]/g, " to "), font, 10, slashTop - edge - 24);
  if (span) page.drawText(span, { x: edge, y: pageH - 52, size: 10, font, color: mist });
  const description = caption ? pdfFit(`Description: ${caption.replace(/[·•]/g, "|")}`, font, 9, slashTop - edge - 24) : "";
  if (description) page.drawText(description, { x: edge, y: pageH - 70, size: 9, font, color: mist });
  try {
    const logo = await rasterSvg("/lee-logo.svg", 118);
    const logoImage = await doc.embedPng(logo.bytes);
    page.drawImage(logoImage, {
      x: pageW - edge - logo.width,
      y: pageH - headerH + (headerH - logo.height) / 2,
      width: logo.width,
      height: logo.height,
    });
  } catch {
    page.drawText("LEE & ASSOCIATES", { x: pageW - edge - 140, y: pageH - 48, size: 8, font: bold, color: crimson });
  }
  const metaY = pageH - headerH - 18;
  const byline = pdfFit(`Prepared By: ${preparedBy}`, font, 9, 280);
  page.drawText(byline, { x: edge, y: metaY, size: 9, font, color: ink });
  page.drawText("Prepared For:", { x: 340, y: metaY, size: 9, font, color: ink });
  const dateLine = `Date: ${stamped}`;
  page.drawText(dateLine, { x: pageW - edge - font.widthOfTextAtSize(dateLine, 9), y: metaY, size: 9, font, color: ink });
  page.drawRectangle({ x: edge, y: metaY - 8, width: pageW - edge * 2, height: 0.6, color: rgb(0.86, 0.87, 0.9) });

  const pieces = legend.map((item) => {
    const label = pdfSafe(item.name).slice(0, 28);
    return { ...item, label, width: font.widthOfTextAtSize(label, 8) + 18 };
  });
  const rowsFit = rows.length > 0 && rows.length <= 16 && pieces.length > 0 && pieces.length <= 8;
  const legendTop = metaY - 26;
  let legendX = edge;
  let legendY = legendTop;
  const legendWidth = pieces.reduce((sum, item) => sum + item.width, 0);
  if (legendWidth <= pageW - edge * 2) legendX = (pageW - legendWidth) / 2;
  for (const item of pieces) {
    if (legendX + item.width > pageW - edge) {
      legendX = edge;
      legendY -= 14;
    }
    const color = item.color.replace("#", "");
    const value = Number.parseInt(color.length === 6 ? color : "888888", 16);
    const swatch = Number.isFinite(value) ? value : 0x888888;
    page.drawRectangle({
      x: legendX,
      y: legendY,
      width: 8,
      height: 8,
      color: rgb(((swatch >> 16) & 255) / 255, ((swatch >> 8) & 255) / 255, (swatch & 255) / 255),
    });
    page.drawText(item.label, { x: legendX + 12, y: legendY, size: 8, font, color: ink });
    legendX += item.width;
  }

  const footerTop = 42;
  const tableHead = 16;
  const tableRow = 13;
  const tableH = rowsFit ? tableHead + pieces.length * tableRow : 0;
  const tableGap = rowsFit ? 10 : 0;
  const chartBottom = footerTop + tableH + tableGap + 8;
  const chartTop = legendY - 12;
  const maxHeight = chartTop - chartBottom;
  const maxWidth = pageW - edge * 2;
  let drawW = maxWidth;
  let drawH = maxWidth * (box.height / box.width);
  if (drawH > maxHeight) {
    drawH = maxHeight;
    drawW = maxHeight * (box.width / box.height);
  }
  page.drawImage(picture, {
    x: (pageW - drawW) / 2,
    y: chartBottom + (maxHeight - drawH) / 2,
    width: drawW,
    height: drawH,
  });

  if (rowsFit) {
    const left = edge;
    const width = pageW - edge * 2;
    const longest = Math.max(...pieces.map((item) => bold.widthOfTextAtSize(pdfSafe(item.name), 7)), 48);
    const nameW = Math.min(118, Math.max(72, longest + 12));
    const colW = (width - nameW) / rows.length;
    const top = footerTop + tableH;
    page.drawRectangle({ x: left, y: top - tableHead, width, height: tableHead, color: navy });
    rows.forEach((row, index) => {
      const label = pdfFit(String(row.label ?? ""), font, 6.5, colW - 3);
      const textW = font.widthOfTextAtSize(label, 6.5);
      page.drawText(label, {
        x: left + nameW + index * colW + Math.max(1, (colW - textW) / 2),
        y: top - tableHead + 5,
        size: 6.5,
        font,
        color: white,
      });
    });
    pieces.forEach((item, index) => {
      const y = top - tableHead - (index + 1) * tableRow;
      page.drawRectangle({ x: left, y, width: nameW, height: tableRow, color: navy });
      if (index % 2 === 1) page.drawRectangle({ x: left + nameW, y, width: width - nameW, height: tableRow, color: rgb(0.96, 0.965, 0.97) });
      page.drawRectangle({ x: left + nameW, y: y + tableRow - 0.4, width: width - nameW, height: 0.4, color: rgb(0.86, 0.87, 0.9) });
      page.drawText(pdfFit(item.name, bold, 7, nameW - 10), { x: left + 6, y: y + 3.5, size: 7, font: bold, color: white });
      const size = colW < 46 ? 6 : 6.5;
      rows.forEach((row, column) => {
        const text = pdfFit(tableNumber(row[item.key], item.unit, item.key), font, size, colW - 4);
        const textW = font.widthOfTextAtSize(text, size);
        page.drawText(text, { x: left + nameW + column * colW + colW - 3 - textW, y: y + 3.5, size, font, color: ink });
      });
    });
  }

  const steps = 90;
  for (let index = 0; index < steps; index += 1) {
    const t = index / (steps - 1);
    page.drawRectangle({
      x: (pageW / steps) * index,
      y: 30,
      width: pageW / steps + 0.6,
      height: 7,
      color: rgb(0.8 * (1 - t) + 0.08 * t, 0.09 * (1 - t) + 0.09 * t, 0.25 * (1 - t) + 0.14 * t),
    });
  }
  try {
    const mark = await rasterSvg("/lee-mark.svg", 16, "2 0 70 48");
    const markImage = await doc.embedPng(mark.bytes);
    const footerSize = 8;
    const footerBaseline = 12;
    const markY = footerBaseline + footerSize * 0.35 - mark.height / 2;
    page.drawImage(markImage, { x: edge, y: markY, width: mark.width, height: mark.height });
    page.drawText("Lee & Associates", { x: edge + mark.width + 8, y: footerBaseline, size: footerSize, font, color: muted });
  } catch {
    page.drawText("Lee & Associates", { x: edge, y: 12, size: 8, font, color: muted });
  }
  const footerRight = "Commercial Real Estate Services";
  page.drawText(footerRight, { x: pageW - edge - font.widthOfTextAtSize(footerRight, 8), y: 12, size: 8, font, color: muted });

  const bytes = await doc.save();
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const slug = pdfSafe(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "chart";
  link.href = url;
  link.download = `market-${slug}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}

function axis(value: number) {
  return compactSf(value).replace(" SF", "");
}

export function MarketInsight({ isAdmin, homeMarket = "" }: { isAdmin: boolean; homeMarket?: string }) {
  const [rows, setRows] = useState<MarketPoint[] | null>(null);
  const [error, setError] = useState("");
  const [market, setMarket] = useState("");
  const [submarket, setSubmarket] = useState("");
  const [city, setCity] = useState("");
  const [period, setPeriod] = useState("");
  const [tab, setTab] = useState<Tab>("Overview");
  const [chartSpan, setChartSpan] = useState<"10" | "all">("10");

  function reload() {
    void listMarket()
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
        setError("Market Insight could not be loaded.");
        setRows([]);
      });
  }

  useEffect(() => {
    reload();
  }, []);

  const markets = useMemo(() => [...new Set((rows ?? []).map((row) => row.market))].sort(), [rows]);
  const fallback = markets.includes(homeMarket) ? homeMarket : (markets[0] ?? "");
  const chosenMarket = markets.includes(market) ? market : fallback;
  const submarkets = useMemo(
    () => [...new Set((rows ?? []).filter((row) => row.market === chosenMarket && row.submarket).map((row) => row.submarket))].sort(),
    [rows, chosenMarket],
  );
  const chosenSub = submarkets.includes(submarket) ? submarket : "";
  const cities = useMemo(
    () =>
      [
        ...new Set(
          (rows ?? [])
            .filter((row) => row.market === chosenMarket && row.city && (!chosenSub || row.submarket === chosenSub))
            .map((row) => row.city),
        ),
      ].sort(),
    [rows, chosenMarket, chosenSub],
  );
  const chosenCity = cities.includes(city) ? city : "";
  const series = useMemo(
    () => resolveSeries(rows ?? [], chosenMarket, chosenSub, chosenCity),
    [rows, chosenMarket, chosenSub, chosenCity],
  );
  const periods = [...series.points].reverse();
  const chosenPeriod = periods.find((point) => periodLabel(point.year, point.quarter) === period) ?? periods[0] ?? null;
  const priorQ = chosenPeriod ? findPoint(series.points, priorPeriod(chosenPeriod.year, chosenPeriod.quarter, 1).year, priorPeriod(chosenPeriod.year, chosenPeriod.quarter, 1).quarter) : null;
  const priorY = chosenPeriod ? findPoint(series.points, priorPeriod(chosenPeriod.year, chosenPeriod.quarter, 4).year, priorPeriod(chosenPeriod.year, chosenPeriod.quarter, 4).quarter) : null;
  const qoqOf = (field: MarketField) => movement(field, chosenPeriod?.[field] ?? null, priorQ?.[field] ?? null);
  const yoyOf = (field: MarketField) => movement(field, chosenPeriod?.[field] ?? null, priorY?.[field] ?? null);
  const chartRows = series.points.map((point) => ({
    label: periodLabel(point.year, point.quarter),
    vacancy: point.vacancyRate,
    availability: point.availabilityRate,
    rent: point.askingRent,
    direct: point.directRent,
    leasing: point.leasingSf,
    absorption: point.absorptionSf,
    construction: point.underConstructionSf,
    completions: point.completionsSf,
    price: point.salePricePsf,
    cap: point.capRate,
    sales: point.salesSf,
    saleCount: point.salesCount,
  }));
  const chartWindow = 40;
  const visibleCharts = chartSpan === "10" && chartRows.length > chartWindow ? chartRows.slice(chartRows.length - chartWindow) : chartRows;
  const chartFrom = visibleCharts[0]?.label ?? "";
  const chartTo = visibleCharts[visibleCharts.length - 1]?.label ?? "";
  const placeTitle = chosenCity || chosenSub || chosenMarket || "Industrial";

  if (!rows) return <p className="text-sm text-muted">Opening Market Insight…</p>;

  return (
    <ChartPlace.Provider value={placeTitle}>
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-deep">Market Analytics</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink">{placeTitle}</h1>
          <p className="mt-1 text-sm text-muted">
            Industrial
            {chosenPeriod ? ` · ${quarterName(chosenPeriod.quarter)} ${chosenPeriod.year}` : ""}
            {series.rolled ? " · rolled up from the places below" : ""}
          </p>
        </div>
      </div>

      <div className={`mt-4 grid grid-cols-2 gap-2 rounded-xl bg-white p-2 shadow-card ${submarkets.length ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
          <Select
            label="Submarket"
            value={chosenMarket}
            options={markets.map((name) => ({ value: name, label: name }))}
            onChange={(value) => {
              setMarket(value);
              setSubmarket("");
              setCity("");
              setChartSpan("10");
            }}
          />
          {submarkets.length > 0 ? (
            <Select
              label="Breakout"
              value={chosenSub}
              options={[{ value: "", label: "All" }, ...submarkets.map((name) => ({ value: name, label: name }))]}
              onChange={(value) => {
                setSubmarket(value);
                setCity("");
              }}
            />
          ) : null}
          <Select
            label="City"
            value={chosenCity}
            options={[{ value: "", label: "All" }, ...cities.map((name) => ({ value: name, label: name }))]}
            onChange={setCity}
          />
          <Select
            label="Quarter"
            value={chosenPeriod ? periodLabel(chosenPeriod.year, chosenPeriod.quarter) : ""}
            options={periods.map((point) => {
              const label = periodLabel(point.year, point.quarter);
              return { value: label, label };
            })}
            onChange={setPeriod}
          />
      </div>

      {error ? <p className="mt-4 text-sm text-red-deep">{error}</p> : null}
      {!chosenPeriod ? (
        <p className="mt-8 text-sm text-muted">
          No industrial figures yet. An administrator can import an Excel sheet from the Data tab.
        </p>
      ) : (
        <>
          <div className={`mt-5 grid overflow-hidden rounded-xl border border-line bg-surface shadow-card sm:grid-cols-2 ${chosenPeriod.vacancyRate != null || chosenPeriod.availabilityRate != null || chosenPeriod.askingRent != null || chosenPeriod.leasingSf != null || chosenPeriod.absorptionSf != null || chosenPeriod.underConstructionSf != null ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
            {(chosenPeriod.vacancyRate != null || chosenPeriod.availabilityRate != null || chosenPeriod.askingRent != null || chosenPeriod.leasingSf != null || chosenPeriod.absorptionSf != null || chosenPeriod.underConstructionSf != null
              ? [
                  ["Overall vacancy", percent(chosenPeriod.vacancyRate), "vacancyRate"] as const,
                  ["Availability", percent(chosenPeriod.availabilityRate), "availabilityRate"] as const,
                  ["Asking lease rate NNN", rent(chosenPeriod.askingRent), "askingRent"] as const,
                  ["Net absorption", compactSf(chosenPeriod.absorptionSf), "absorptionSf"] as const,
                  ["Leasing activity", compactSf(chosenPeriod.leasingSf), "leasingSf"] as const,
                ]
              : [
                  ["Sale price", price(chosenPeriod.salePricePsf), "salePricePsf"] as const,
                  ["Sales activity", compactSf(chosenPeriod.salesSf), "salesSf"] as const,
                  ["Cap rate", percent(chosenPeriod.capRate), "capRate"] as const,
                  ["Sales volume", dollars(chosenPeriod.salesVolume), "salesVolume"] as const,
                ].filter(([, value]) => value !== "—")
            ).map(([label, value, field], index, list) => (
              <div key={label} className={index === list.length - 1 ? "" : "border-b border-line sm:border-r xl:border-b-0"}>
                <Kpi label={label} value={value} field={field} qoq={qoqOf(field)} yoy={yoyOf(field)} />
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {[
              ["Inventory", chosenPeriod.inventorySf == null ? "" : compactSf(chosenPeriod.inventorySf)],
              ["Under construction", chosenPeriod.underConstructionSf == null ? "" : compactSf(chosenPeriod.underConstructionSf)],
              ["Deliveries", chosenPeriod.completionsSf == null ? "" : compactSf(chosenPeriod.completionsSf)],
              ["Leasing deals", chosenPeriod.transactions == null ? "" : chosenPeriod.transactions.toLocaleString()],
              ["Sale price", chosenPeriod.vacancyRate == null && chosenPeriod.askingRent == null ? "" : chosenPeriod.salePricePsf == null ? "" : price(chosenPeriod.salePricePsf)],
              ["Cap rate", chosenPeriod.vacancyRate == null && chosenPeriod.askingRent == null ? "" : chosenPeriod.capRate == null ? "" : percent(chosenPeriod.capRate)],
              ["Sales activity", chosenPeriod.vacancyRate == null && chosenPeriod.askingRent == null ? "" : chosenPeriod.salesSf == null ? "" : compactSf(chosenPeriod.salesSf)],
              ["Sales volume", chosenPeriod.vacancyRate == null && chosenPeriod.askingRent == null ? "" : chosenPeriod.salesVolume == null ? "" : dollars(chosenPeriod.salesVolume)],
            ]
              .filter(([, value]) => value)
              .map(([label, value]) => (
              <div key={label} className="shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 shadow-card transition duration-150 hover:border-deep">
                <span className="text-[11px] text-muted">{label}</span>
                <span className="ml-2 text-sm font-semibold tabular-nums text-ink">{value}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="sticky top-0 z-10 -mx-1 mt-5 bg-paper/95 px-1 py-2 backdrop-blur">
        <div className="flex gap-1 overflow-x-auto rounded-xl bg-white p-1 shadow-card">
          {TABS.filter((item) => item !== "Data" || isAdmin).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(item)}
              className={
                tab === item
                  ? "shrink-0 rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white"
                  : "shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-muted transition duration-150 hover:bg-paper hover:text-ink"
              }
            >
              {item}
            </button>
          ))}
          {chartRows.length > chartWindow ? (
            <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
              <button
                type="button"
                onClick={() => setChartSpan("10")}
                className={chartSpan === "10" ? "rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white" : "rounded-lg px-3 py-2 text-sm font-medium text-muted transition duration-150 hover:bg-paper hover:text-ink"}
              >
                Last 10 years
              </button>
              <button
                type="button"
                onClick={() => setChartSpan("all")}
                className={chartSpan === "all" ? "rounded-lg bg-ink px-3 py-2 text-sm font-semibold text-white" : "rounded-lg px-3 py-2 text-sm font-medium text-muted transition duration-150 hover:bg-paper hover:text-ink"}
              >
                All
              </button>
              {chartFrom ? <span className="px-2 text-xs text-muted">{chartFrom} – {chartTo}</span> : null}
            </div>
          ) : null}
        </div>
      </div>

      {tab === "Data" && isAdmin ? (
        <MarketData rows={rows} onChanged={reload} />
      ) : tab === "Submarkets" ? (
        <SubmarketBoard
          rows={rows}
          span={chartSpan}
          onOpen={(name, label) => {
            setMarket(name);
            setSubmarket("");
            setCity("");
            setPeriod(label);
            setTab("Overview");
          }}
        />
      ) : !chosenPeriod ? null : tab === "Overview" ? (
        <Overview
          current={chosenPeriod}
          priorQ={priorQ}
          priorY={priorY}
          chartRows={visibleCharts}
          qoqOf={qoqOf}
          yoyOf={yoyOf}
        />
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {tab === "Vacancy" ? (
            <>
              <TimeChart title="Vacancy and availability" rows={visibleCharts} unit="percent" lines={[{ key: "vacancy", name: "Vacancy", color: CRIMSON }, { key: "availability", name: "Availability", color: TEAL }]} />
              <TimeChart title="Leasing versus absorption" rows={visibleCharts} unit="sf" bars={[{ key: "leasing", name: "Leasing", color: TEAL }, { key: "absorption", name: "Absorption", color: CRIMSON }]} />
              <div className="lg:col-span-2">
                <VacancyAnalysis rows={rows ?? []} span={chartSpan} year={chosenPeriod.year} quarter={chosenPeriod.quarter} />
              </div>
            </>
          ) : null}
          {tab === "Rent" ? (
            <div className="grid gap-4 lg:col-span-2">
              <TimeChart title="Asking and direct rent" rows={visibleCharts} unit="money" lines={[{ key: "rent", name: "Asking NNN", color: CRIMSON }, { key: "direct", name: "Direct", color: TEAL }]} />
              <RentGrowthPanel
                current={chosenPeriod}
                priorQ={priorQ}
                priorY={priorY}
                history={series.points}
                rows={rows ?? []}
                market={chosenMarket}
                submarket={chosenSub}
                city={chosenCity}
              />
            </div>
          ) : null}
          {tab === "Leasing" ? (
            <div className="grid gap-4 lg:col-span-2">
              <TimeChart title="Leasing activity and net absorption" rows={visibleCharts} unit="sf" bars={[{ key: "leasing", name: "Leasing", color: TEAL }, { key: "absorption", name: "Absorption", color: CRIMSON }]} />
              <AbsorptionDrivers
                current={chosenPeriod}
                prior={priorQ}
                rows={rows ?? []}
                market={chosenMarket}
                submarket={chosenSub}
                city={chosenCity}
              />
            </div>
          ) : null}
          {tab === "Construction" ? (
            <TimeChart title="Under construction and completions" rows={visibleCharts} unit="sf" bars={[{ key: "completions", name: "Completions", color: SAND }]} lines={[{ key: "construction", name: "Under construction", color: CRIMSON }]} />
          ) : null}
          {tab === "Sales" ? (
            <>
              <TimeChart title="Sale price and cap rate" rows={visibleCharts} unit="money" right="percent" lines={[{ key: "price", name: "Sale price / SF", color: TEAL }, { key: "cap", name: "Cap rate", color: SAND, axis: "right" }]} />
              <TimeChart title="Sales activity" rows={visibleCharts} unit="sf" right="count" bars={[{ key: "sales", name: "Building SF", color: CRIMSON }]} lines={[{ key: "saleCount", name: "Sales", color: TEAL, axis: "right" }]} />
            </>
          ) : null}
        </div>
      )}
    </div>
    </ChartPlace.Provider>
  );
}

function SubmarketBoard({ rows, span, onOpen }: { rows: MarketPoint[]; span: "10" | "all"; onOpen: (name: string, label: string) => void }) {
  const periods = useMemo(() => {
    const seen = new Map<string, { year: number; quarter: number }>();
    for (const row of rows) {
      if (!(SUBMARKETS as readonly string[]).includes(row.market) || row.submarket || row.city) continue;
      seen.set(periodLabel(row.year, row.quarter), { year: row.year, quarter: row.quarter });
    }
    return [...seen.entries()].sort((a, b) => b[1].year - a[1].year || b[1].quarter - a[1].quarter);
  }, [rows]);
  const [picked, setPicked] = useState(periods[0]?.[0] ?? "");
  const label = periods.some(([name]) => name === picked) ? picked : (periods[0]?.[0] ?? "");
  const period = periods.find(([name]) => name === label)?.[1];
  const cards = SUBMARKETS.map((name) => {
    const total = period
      ? rows.find((row) => row.market === name && !row.submarket && !row.city && row.year === period.year && row.quarter === period.quarter) ?? null
      : null;
    const cities = period
      ? rows
          .filter((row) => row.market === name && row.city && row.year === period.year && row.quarter === period.quarter)
          .sort((a, b) => (b.inventorySf ?? 0) - (a.inventorySf ?? 0))
      : [];
    return { name, total, cities };
  });
  const peak = Math.max(10, ...cards.map((card) => card.total?.vacancyRate ?? 0));
  if (!period) {
    return <p className="mt-6 text-sm text-muted">Upload a quarter for one of the six submarkets to compare them.</p>;
  }
  return (
    <div className="mt-4 grid gap-4">
      <VacancyTrends rows={rows} span={span} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Submarket segmentation</h2>
          <p className="mt-1 text-sm text-muted">Same quarter across the six submarkets. Open one for its history. Cities show under a submarket after they are uploaded.</p>
        </div>
        <label className="grid gap-1 text-[11px] font-medium text-muted">
          Quarter
          <select value={label} onChange={(event) => setPicked(event.target.value)} className="h-10 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink">
            {periods.map(([name]) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <button
            key={card.name}
            type="button"
            onClick={() => onOpen(card.name, label)}
            className="rounded-xl border border-line bg-surface p-4 text-left shadow-card transition duration-150 hover:border-deep"
          >
            <p className="text-sm font-semibold text-ink">{card.name}</p>
            {card.total ? (
              <>
                <p className="mt-2 text-3xl font-semibold tracking-tight text-ink">{percent(card.total.vacancyRate)}</p>
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Vacancy</p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-paper">
                  <div className="h-full rounded-full bg-deep" style={{ width: `${Math.min(100, ((card.total.vacancyRate ?? 0) / peak) * 100)}%` }} />
                </div>
                <p className="mt-3 text-sm text-ink-soft">
                  {rent(card.total.askingRent)} NNN · {compactSf(card.total.absorptionSf)} absorption
                </p>
                <p className="mt-1 text-xs text-muted">{compactSf(card.total.inventorySf)} inventory</p>
              </>
            ) : (
              <p className="mt-3 text-sm text-muted">No {label} total yet.</p>
            )}
            {card.cities.length ? (
              <ul className="mt-3 grid gap-1 border-t border-line pt-3">
                {card.cities.slice(0, 4).map((city) => (
                  <li key={city.id || city.city} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-ink">{city.city}</span>
                    <span className="shrink-0 tabular-nums text-muted">{percent(city.vacancyRate)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

function Overview({
  current,
  priorQ,
  priorY,
  chartRows,
  qoqOf,
  yoyOf,
}: {
  current: MarketPoint;
  priorQ: MarketPoint | null;
  priorY: MarketPoint | null;
  chartRows: { label: string; vacancy: number | null; availability: number | null }[];
  qoqOf: (field: MarketField) => number | null;
  yoyOf: (field: MarketField) => number | null;
}) {
  const story = quarterStory(current, priorQ, priorY);
  const history: [string, MarketField, (value: number | null) => string][] = [
    ["Inventory", "inventorySf", fullSf],
    ["Vacancy", "vacancyRate", (value) => percent(value)],
    ["Availability", "availabilityRate", (value) => percent(value)],
    ["Asking rent NNN", "askingRent", rent],
    ["Leasing activity", "leasingSf", fullSf],
    ["Net absorption", "absorptionSf", fullSf],
    ["Under construction", "underConstructionSf", fullSf],
    ["Completions", "completionsSf", fullSf],
    ["Sales SF", "salesSf", fullSf],
    ["Sale price / SF", "salePricePsf", price],
    ["Cap rate", "capRate", (value) => percent(value)],
    ["Sales volume", "salesVolume", dollars],
    ["Sales", "salesCount", (value) => (value == null ? "—" : Math.round(value).toLocaleString())],
  ];
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-5">
      <div className="grid gap-4 lg:col-span-3">
        <TimeChart
          title="Vacancy vs availability"
          rows={chartRows}
          unit="percent"
          lines={[
            { key: "vacancy", name: "Vacancy", color: CRIMSON },
            { key: "availability", name: "Availability", color: TEAL },
          ]}
        />
        <section className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
          <h2 className="px-4 pt-4 text-sm font-semibold text-ink">Historic comparison</h2>
          <table className="mt-2 w-full min-w-[36rem] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2 font-medium" />
                <th className="px-3 py-2 text-right font-medium">{priorY ? periodLabel(priorY.year, priorY.quarter) : "Year ago"}</th>
                <th className="px-3 py-2 text-right font-medium">{priorQ ? periodLabel(priorQ.year, priorQ.quarter) : "Prior quarter"}</th>
                <th className="px-3 py-2 text-right font-medium">{periodLabel(current.year, current.quarter)}</th>
                <th className="px-3 py-2 text-right font-medium">QoQ</th>
                <th className="px-4 py-2 text-right font-medium">YoY</th>
              </tr>
            </thead>
            <tbody>
              {history.map(([label, field, format]) =>
                current[field] == null && priorQ?.[field] == null && priorY?.[field] == null ? null : (
                  <tr key={label} className="border-t border-line transition duration-150 hover:bg-paper">
                    <td className="px-4 py-2 text-ink-soft">{label}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{format(priorY?.[field] ?? null)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{format(priorQ?.[field] ?? null)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{format(current[field])}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${deltaTone(field, qoqOf(field))}`}>{movementText(field, qoqOf(field)) || "—"}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${deltaTone(field, yoyOf(field))}`}>{movementText(field, yoyOf(field)) || "—"}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </section>
      </div>
      <aside className="grid content-start gap-4 lg:col-span-2">
        <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-ink">This quarter</h2>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <StoryStat label="Vacancy vs last quarter" value={pointChange(current.vacancyRate, priorQ?.vacancyRate ?? null)} />
            <StoryStat label="Net absorption" value={current.absorptionSf == null ? "—" : compactSf(current.absorptionSf)} />
            <StoryStat label="Rent vs a year ago" value={rentChange(current.askingRent, priorY?.askingRent ?? null)} />
          </div>
          <div className="mt-3 grid gap-2">
            {story.map((line) => (
              <p key={line} className="text-sm leading-6 text-ink-soft">{line}</p>
            ))}
          </div>
        </section>
        {current.notes ? (
          <section className="rounded-xl border border-line bg-blush p-4 shadow-card">
            <h2 className="text-sm font-semibold text-deep">Note on this quarter</h2>
            <p className="mt-2 text-sm leading-6 text-ink">{current.notes}</p>
          </section>
        ) : null}
      </aside>
    </div>
  );
}

function pointChange(current: number | null, prior: number | null) {
  if (current == null || prior == null) return "—";
  const diff = current - prior;
  const sign = diff > 0 ? "+" : "";
  return `${sign}${diff.toFixed(1)} pts`;
}

function rentChange(current: number | null, prior: number | null) {
  if (current == null || prior == null) return "—";
  const diff = current - prior;
  const sign = diff > 0 ? "+" : "";
  return `${sign}$${diff.toFixed(2)}`;
}

function StoryStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-paper px-2 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-sm font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

function quarterStory(current: MarketPoint, priorQ: MarketPoint | null, priorY: MarketPoint | null) {
  const lines: string[] = [];
  if (current.vacancyRate != null) {
    const prior = priorQ?.vacancyRate;
    const verb = prior == null ? "is" : current.vacancyRate > prior + 0.05 ? "rose to" : current.vacancyRate < prior - 0.05 ? "eased to" : "held at";
    const fromQ = prior == null ? "" : ` from ${percent(prior)} last quarter`;
    const fromY = priorY?.vacancyRate == null ? "" : `${fromQ ? " and" : " from"} ${percent(priorY.vacancyRate)} a year ago`;
    lines.push(`Vacancy ${verb} ${percent(current.vacancyRate)}${fromQ}${fromY}.`);
  }
  const read = absorptionRead(current, priorQ);
  if (read.lines.length) {
    lines.push(...read.lines);
  } else if (current.absorptionSf != null) {
    const amount = compactSf(Math.abs(current.absorptionSf));
    lines.push(
      current.absorptionSf < 0
        ? `Tenants gave back ${amount}.`
        : current.absorptionSf > 0
          ? `The quarter absorbed ${amount}.`
          : "Net absorption was flat.",
    );
  }
  if (current.leasingSf != null && current.transactions != null) {
    lines.push(`${current.transactions.toLocaleString()} deals were signed.`);
  }
  if (current.askingRent != null) {
    const fromQ = priorQ?.askingRent == null ? "" : ` from ${rent(priorQ.askingRent)} last quarter`;
    const fromY = priorY?.askingRent == null ? "" : `${fromQ ? " and" : " from"} ${rent(priorY.askingRent)} a year ago`;
    const yearPace = change(current.askingRent, priorY?.askingRent ?? null);
    const pace = yearPace == null ? "" : Math.abs(yearPace) < 0.05 ? ", flat on the year" : `, ${yearPace > 0 ? "up" : "down"} ${Math.abs(yearPace).toFixed(1)}% on the year`;
    lines.push(`Asking rent is ${rent(current.askingRent)} NNN${fromQ}${fromY}${pace}.`);
  }
  const coveredDeliveries = read.lines.some((line) => line.includes("delivered") || line.startsWith("Deliveries"));
  if (coveredDeliveries) {
    if (current.underConstructionSf != null) lines.push(`${compactSf(current.underConstructionSf)} is still under construction.`);
  } else if (current.completionsSf != null || current.underConstructionSf != null) {
    const delivered = current.completionsSf != null ? `${compactSf(current.completionsSf)} was delivered` : "";
    const pipeline = current.underConstructionSf != null ? `${compactSf(current.underConstructionSf)} is still under construction` : "";
    const sentence = [delivered, pipeline].filter(Boolean).join(", and ");
    lines.push(`${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`);
  }
  return lines;
}

function submarketSeries(rows: MarketPoint[], span: "10" | "all", field: "vacancyRate") {
  const totals = rows.filter((row) => (SUBMARKETS as readonly string[]).includes(row.market) && !row.submarket && !row.city);
  const keys = [...new Set(totals.map((row) => row.year * 10 + row.quarter))].sort((a, b) => a - b);
  const windowed = span === "10" && keys.length > 40 ? keys.slice(-40) : keys;
  return windowed.map((key) => {
    const year = Math.floor(key / 10);
    const quarter = key % 10;
    const point: Record<string, string | number | null> = { label: periodLabel(year, quarter) };
    for (const name of SUBMARKETS) {
      const match = totals.find((row) => row.market === name && row.year === year && row.quarter === quarter);
      point[name] = match?.[field] ?? null;
    }
    return point;
  });
}

function VacancyTrends({ rows, span }: { rows: MarketPoint[]; span: "10" | "all" }) {
  const data = submarketSeries(rows, span, "vacancyRate");
  const lines = SUBMARKETS.filter((name) => data.some((row) => typeof row[name] === "number")).map((name) => ({
    key: name,
    name,
    color: ABSORPTION_COLORS[name] ?? TEAL,
  }));
  if (!lines.length) return null;
  return <TimeChart title="Vacancy rate by submarket" rows={data} unit="percent" lines={lines} />;
}

function pointLabel(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${Math.abs(value).toFixed(1)} pts`;
}

function VacancyAnalysis({ rows, span, year, quarter }: { rows: MarketPoint[]; span: "10" | "all"; year: number; quarter: number }) {
  const totals = rows.filter((row) => (SUBMARKETS as readonly string[]).includes(row.market) && !row.submarket && !row.city);
  const ranked = SUBMARKETS.flatMap((name) => {
    const current = totals.find((row) => row.market === name && row.year === year && row.quarter === quarter);
    if (current?.vacancyRate == null) return [];
    const yearAgo = totals.find((row) => row.market === name && row.year === year - 1 && row.quarter === quarter);
    const history = totals
      .filter((row) => row.market === name && row.vacancyRate != null && (row.year < year || (row.year === year && row.quarter <= quarter)))
      .sort((a, b) => a.year - b.year || a.quarter - b.quarter);
    const sample = span === "10" ? history.slice(-40) : history;
    const average = sample.length ? sample.reduce((sum, row) => sum + (row.vacancyRate ?? 0), 0) / sample.length : null;
    return [{
      name,
      vacancy: current.vacancyRate,
      availability: current.availabilityRate,
      yoy: yearAgo?.vacancyRate == null ? null : current.vacancyRate - yearAgo.vacancyRate,
      average,
      versusAverage: average == null ? null : current.vacancyRate - average,
    }];
  }).sort((a, b) => a.vacancy - b.vacancy);
  if (!ranked.length) return null;
  const tightest = ranked[0];
  const loosest = ranked[ranked.length - 1];
  const averageNote = span === "10" ? "10-year average" : "history average";
  return (
    <div className="grid gap-4">
      {ranked.length ? (
        <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-ink">Vacancy in {periodLabel(year, quarter)}</h2>
          {tightest && loosest && ranked.length > 1 ? (
            <p className="mt-2 text-sm leading-6 text-ink-soft">
              {tightest.name} is the tightest at {percent(tightest.vacancy)}
              {tightest.versusAverage == null ? "" : `, ${pointLabel(tightest.versusAverage)} versus its ${averageNote}`}.
              {" "}
              {loosest.name} is the loosest at {percent(loosest.vacancy)}
              {loosest.versusAverage == null ? "" : `, ${pointLabel(loosest.versusAverage)} versus its ${averageNote}`}.
            </p>
          ) : null}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  {["Submarket", "Vacancy", "Vs year ago", averageNote, "Vs average", "Availability gap"].map((label) => (
                    <th key={label} className="px-3 py-2 font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ranked.map((row) => (
                  <tr key={row.name} className="border-t border-line">
                    <td className="px-3 py-2 font-medium text-ink">{row.name}</td>
                    <td className="px-3 py-2 tabular-nums">{percent(row.vacancy)}</td>
                    <td className={`px-3 py-2 tabular-nums ${row.yoy == null ? "text-muted" : row.yoy > 0.05 ? "text-deep" : row.yoy < -0.05 ? "text-teal" : "text-muted"}`}>{pointLabel(row.yoy)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.average == null ? "—" : percent(row.average)}</td>
                    <td className={`px-3 py-2 tabular-nums ${row.versusAverage == null ? "text-muted" : row.versusAverage > 0.05 ? "text-deep" : row.versusAverage < -0.05 ? "text-teal" : "text-muted"}`}>{pointLabel(row.versusAverage)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.availability == null ? "—" : pointLabel(row.availability - row.vacancy)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function RentGrowthPanel({
  current,
  priorQ,
  priorY,
  history,
  rows,
  market,
  submarket,
  city,
}: {
  current: MarketPoint;
  priorQ: MarketPoint | null;
  priorY: MarketPoint | null;
  history: MarketPoint[];
  rows: MarketPoint[];
  market: string;
  submarket: string;
  city: string;
}) {
  const pace = rentGrowth(current, priorQ, priorY, history);
  const places = rentGrowthPlaces(rows, market, submarket, city, current.year, current.quarter);
  const drivers = rentGrowthDrivers(current, priorY, rows, market, submarket, city);
  if (pace.asking == null && !places.length) return null;
  const movers = places.filter((place) => place.contribution != null);
  const addedMost = movers[0];
  const draggedMost = movers.length > 1 ? movers[movers.length - 1] : undefined;
  const percentLeader = [...places].filter((place) => place.yoyPct != null).sort((a, b) => (b.yoyPct ?? 0) - (a.yoyPct ?? 0))[0];
  const peak = Math.max(0.01, ...movers.map((place) => Math.abs(place.contribution ?? 0)));
  const yoyLabel = pace.yoy == null || pace.yoyPct == null
    ? "—"
    : `${pace.yoy > 0 ? "+" : pace.yoy < 0 ? "-" : ""}$${Math.abs(pace.yoy).toFixed(2)} · ${pace.yoyPct > 0 ? "+" : ""}${pace.yoyPct.toFixed(1)}%`;
  const moneyTone = (value: number | null) => (value == null || Math.abs(value) < 0.005 ? "text-ink" : value > 0 ? "text-teal" : "text-deep");
  const stats = [
    pace.asking == null ? null : ["Asking NNN", rent(pace.asking), "text-ink"],
    pace.yoy == null ? null : ["Vs a year ago", yoyLabel, moneyTone(pace.yoy)],
    drivers.samePlace == null ? null : ["Same-place asks", `${drivers.samePlace > 0.005 ? "+" : drivers.samePlace < -0.005 ? "-" : ""}${rent(Math.abs(drivers.samePlace))}`, moneyTone(drivers.samePlace)],
    drivers.mix == null ? null : ["Stock mix", `${drivers.mix > 0.005 ? "+" : drivers.mix < -0.005 ? "-" : ""}${rent(Math.abs(drivers.mix))}`, moneyTone(drivers.mix)],
    pace.quarterPace == null ? null : ["If the quarter held", `${pace.quarterPace > 0 ? "+" : ""}${pace.quarterPace.toFixed(1)}% a year`, pace.quarterPace > 0.5 ? "text-teal" : pace.quarterPace < -0.5 ? "text-deep" : "text-ink"],
    pace.cagr == null || pace.cagrFrom == null ? null : [`Since ${pace.cagrFrom}`, `${pace.cagr > 0 ? "+" : ""}${pace.cagr.toFixed(1)}% a year`, pace.cagr > 0.5 ? "text-teal" : pace.cagr < -0.5 ? "text-deep" : "text-ink"],
    pace.direct == null ? null : ["Direct rent", rent(pace.direct), "text-ink"],
    pace.spread == null ? null : [pace.spread >= 0 ? "Asking above direct" : "Direct above asking", rent(Math.abs(pace.spread)), "text-ink"],
  ].filter((item): item is [string, string, string] => item != null);
  return (
    <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
      <h2 className="text-sm font-semibold text-ink">Rent growth in {periodLabel(current.year, current.quarter)}</h2>
      {addedMost && (addedMost.contribution ?? 0) > 0.005 ? (
        <p className="mt-2 text-sm leading-6 text-ink-soft">
          {addedMost.name} added the most to the average, {rent(addedMost.contribution)}.
          {draggedMost && (draggedMost.contribution ?? 0) < -0.005 ? ` ${draggedMost.name} pulled it down the most, ${rent(Math.abs(draggedMost.contribution ?? 0))}.` : ""}
          {percentLeader && percentLeader.name !== addedMost.name && percentLeader.yoyPct != null
            ? ` ${percentLeader.name} had the bigger percent move, ${percentLeader.yoyPct > 0 ? "up" : "down"} ${Math.abs(percentLeader.yoyPct).toFixed(1)}%, but it is a smaller share of the stock.`
            : ""}
        </p>
      ) : null}
      <div className="mt-3 grid gap-2">
        {[...drivers.lines, ...pace.lines].map((line) => (
          <p key={line} className="text-sm leading-6 text-ink-soft">{line}</p>
        ))}
      </div>
      {stats.length ? (
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {stats.map(([label, value, tone]) => (
            <div key={label} className="rounded-lg bg-paper px-3 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">{label}</p>
              <p className={`mt-1 text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
            </div>
          ))}
        </div>
      ) : null}
      {drivers.samePlace != null ? (
        <p className="mt-3 text-xs leading-5 text-muted">
          Same-place is the rent change weighted by last year's stock. Mix is inventory shifting toward higher- or lower-rent places. Added is how many dollars that place moved the average.
        </p>
      ) : null}
      {places.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-muted">
              <tr>
                {["Place", "Share", "Asking NNN", "Vs year ago", "Added", ""].map((label) => (
                  <th key={label || "bar"} className="px-3 py-2 font-medium">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {places.map((place) => (
                <tr key={place.name} className="border-t border-line">
                  <td className="px-3 py-2 font-medium text-ink">{place.name}</td>
                  <td className="px-3 py-2 tabular-nums text-ink-soft">{place.share == null ? "—" : `${Math.round(place.share)}%`}</td>
                  <td className="px-3 py-2 tabular-nums">{rent(place.asking)}</td>
                  <td className={`px-3 py-2 tabular-nums ${place.yoyPct == null ? "text-muted" : place.yoyPct > 0.5 ? "text-teal" : place.yoyPct < -0.5 ? "text-deep" : "text-muted"}`}>
                    {place.yoyPct == null ? "—" : `${place.yoyPct > 0 ? "+" : ""}${place.yoyPct.toFixed(1)}%`}
                  </td>
                  <td className={`px-3 py-2 tabular-nums ${place.contribution == null ? "text-muted" : (place.contribution ?? 0) > 0.005 ? "text-teal" : (place.contribution ?? 0) < -0.005 ? "text-deep" : "text-muted"}`}>
                    {place.contribution == null ? "—" : `${place.contribution > 0.005 ? "+" : place.contribution < -0.005 ? "-" : ""}${rent(Math.abs(place.contribution))}`}
                  </td>
                  <td className="w-28 px-3 py-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-paper">
                      <div
                        className={`h-full rounded-full ${(place.contribution ?? place.yoy ?? 0) < 0 ? "bg-deep" : "bg-teal"}`}
                        style={{ width: `${Math.min(100, (Math.abs(place.contribution ?? 0) / peak) * 100)}%` }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function placeRead(absorption: number | null, completions: number | null) {
  if (absorption == null) return "—";
  if (absorption < -1000) return "Gave space back";
  if (Math.abs(absorption) <= 1000) return "Flat";
  if (completions != null && completions > 1000 && absorption + 1000 < completions) return "New product sat";
  if (completions != null && completions > 1000) return "Covered deliveries";
  return "Filled standing stock";
}

function AbsorptionDrivers({
  current,
  prior,
  rows,
  market,
  submarket,
  city,
}: {
  current: MarketPoint;
  prior: MarketPoint | null;
  rows: MarketPoint[];
  market: string;
  submarket: string;
  city: string;
}) {
  const read = absorptionRead(current, prior);
  const places = absorptionContributors(rows, market, submarket, city, current.year, current.quarter);
  if (read.absorption == null && read.leasing == null && !places.length) return null;
  const peak = Math.max(1, ...places.map((place) => Math.abs(place.absorption ?? 0)));
  const gained = places.filter((place) => (place.absorption ?? 0) > 1000);
  const gave = places.filter((place) => (place.absorption ?? 0) < -1000);
  const gaveMost = gave[gave.length - 1];
  const stats = [
    read.leasing == null ? null : ["Leasing signed", compactSf(read.leasing), "text-ink"],
    read.offset == null ? null : [read.offset >= 0 ? "Renewals and givebacks" : "Beyond recorded leasing", compactSf(Math.abs(read.offset)), read.offset > 1000 ? "text-deep" : "text-teal"],
    read.absorption == null ? null : ["Net absorption", compactSf(read.absorption), read.absorption > 1000 ? "text-teal" : read.absorption < -1000 ? "text-deep" : "text-ink"],
    read.completions == null ? null : ["Deliveries", compactSf(read.completions), "text-ink"],
    read.standing == null ? null : [read.standing >= 0 ? "Standing stock filled" : "Deliveries still empty", compactSf(Math.abs(read.standing)), read.standing >= 0 ? "text-teal" : "text-deep"],
    read.subletChange == null ? null : [read.subletChange >= 0 ? "Sublet added" : "Sublet pulled back", compactSf(Math.abs(read.subletChange)), read.subletChange > 1000 ? "text-deep" : "text-teal"],
  ].filter((item): item is [string, string, string] => item != null);
  return (
    <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
      <h2 className="text-sm font-semibold text-ink">What moved absorption in {periodLabel(current.year, current.quarter)}</h2>
      {gained[0] || gaveMost ? (
        <p className="mt-2 text-sm leading-6 text-ink-soft">
          {gained[0] ? `${gained[0].name} added the most occupied space, ${compactSf(gained[0].absorption)}.` : ""}
          {gained[0] && gaveMost ? " " : ""}
          {gaveMost ? `${gaveMost.name} gave back the most, ${compactSf(Math.abs(gaveMost.absorption ?? 0))}.` : ""}
        </p>
      ) : null}
      <div className="mt-3 grid gap-2">
        {read.lines.map((line) => (
          <p key={line} className="text-sm leading-6 text-ink-soft">{line}</p>
        ))}
      </div>
      {stats.length ? (
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {stats.map(([label, value, tone]) => (
            <div key={label} className="rounded-lg bg-paper px-3 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">{label}</p>
              <p className={`mt-1 text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
            </div>
          ))}
        </div>
      ) : null}
      <p className="mt-3 text-xs leading-5 text-muted">
        Leasing is space signed. Net absorption is space that became occupied. The gap is renewals plus move-outs. The sheet does not split those two.
      </p>
      {places.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-muted">
              <tr>
                {["Place", "Net absorption", "", "Leasing", "Deliveries", "What it did"].map((label) => (
                  <th key={label || "bar"} className="px-3 py-2 font-medium">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {places.map((place) => (
                <tr key={place.name} className="border-t border-line">
                  <td className="px-3 py-2 font-medium text-ink">{place.name}</td>
                  <td className={`px-3 py-2 tabular-nums ${(place.absorption ?? 0) > 1000 ? "text-teal" : (place.absorption ?? 0) < -1000 ? "text-deep" : "text-muted"}`}>
                    {compactSf(place.absorption)}
                  </td>
                  <td className="w-28 px-3 py-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-paper">
                      <div
                        className={`h-full rounded-full ${(place.absorption ?? 0) < 0 ? "bg-deep" : "bg-teal"}`}
                        style={{ width: `${Math.min(100, (Math.abs(place.absorption ?? 0) / peak) * 100)}%` }}
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2 tabular-nums text-ink-soft">{compactSf(place.leasing)}</td>
                  <td className="px-3 py-2 tabular-nums text-ink-soft">{compactSf(place.completions)}</td>
                  <td className="px-3 py-2 text-ink-soft">{placeRead(place.absorption, place.completions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function yearTick(value: string, total: number) {
  const match = /^Q1 (\d{4})$/.exec(value);
  if (!match?.[1]) return "";
  const year = Number(match[1]);
  if (total > 60 && year % 2 !== 0) return "";
  return String(year);
}

function tipValue(key: string, value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (key === "saleCount") return Math.round(value).toLocaleString();
  if (key === "vacancy" || key === "availability" || key === "cap") return percent(value);
  if (key === "price") return price(value);
  if (key === "rent" || key === "direct") return rent(value);
  return compactSf(value);
}

function axisOf(unit: "percent" | "sf" | "money" | "count") {
  if (unit === "percent") return (value: number) => `${value}%`;
  if (unit === "money") return (value: number) => `$${value}`;
  if (unit === "count") return (value: number) => Math.round(value).toLocaleString();
  return axis;
}

function endDot(color: string, count: number) {
  return function Dot(props: { index?: number; cx?: number; cy?: number }) {
    if (props.index !== count - 1 || props.cx == null || props.cy == null) return <g />;
    return <circle cx={props.cx} cy={props.cy} r={4} fill={color} stroke="#fff" strokeWidth={2} />;
  };
}

function TimeChart({
  title,
  rows,
  bars = [],
  lines = [],
  unit = "percent",
  right,
}: {
  title: string;
  rows: Record<string, string | number | null>[];
  bars?: { key: string; name: string; color: string; axis?: "left" | "right" }[];
  lines?: { key: string; name: string; color: string; axis?: "left" | "right" }[];
  unit?: "percent" | "sf" | "money" | "count";
  right?: "percent" | "sf" | "money" | "count";
}) {
  const legend = [...bars, ...lines].map((item) => ({
    key: item.key,
    name: item.name,
    color: item.color,
    unit: (item.axis === "right" ? right : unit) ?? unit,
  }));
  const place = useContext(ChartPlace);
  const first = String(rows[0]?.label ?? "");
  const last = String(rows[rows.length - 1]?.label ?? "");
  const range = first && last && first !== last ? `${first} – ${last}` : first;
  return (
    <ChartCard title={title} caption={place === "Industrial" ? "Industrial" : `${place} · Industrial`} range={range} legend={legend} rows={rows}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ left: 4, right: right ? 4 : 8, top: 8 }}>
          <CartesianGrid stroke="#e5e5ea" vertical={false} />
          <XAxis dataKey="label" interval={0} tickFormatter={(value) => yearTick(String(value), rows.length)} tick={{ fontSize: 11, fill: "#6e6e73" }} axisLine={false} tickLine={false} />
          <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#6e6e73" }} axisLine={false} tickLine={false} tickFormatter={axisOf(unit)} width={56} />
          {right ? (
            <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "#6e6e73" }} axisLine={false} tickLine={false} tickFormatter={axisOf(right)} width={48} />
          ) : null}
          {unit === "sf" ? <ReferenceLine yAxisId="left" y={0} stroke="#d2d2d7" /> : null}
          <Tooltip
            labelFormatter={(label) => String(label)}
            formatter={(value, name, item) => [tipValue(String(item?.dataKey ?? ""), value), name]}
          />
          {bars.map((bar) => (
            <Bar key={bar.key} yAxisId={bar.axis ?? "left"} dataKey={bar.key} name={bar.name} fill={bar.color} radius={[3, 3, 0, 0]} maxBarSize={18} />
          ))}
          {lines.map((line) => (
            <Line key={line.key} yAxisId={line.axis ?? "left"} dataKey={line.key} name={line.name} stroke={line.color} strokeWidth={2} dot={endDot(line.color, rows.length)} activeDot={{ r: 4 }} />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
