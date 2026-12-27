import type { MarketField, MarketPoint } from "@/lib/market.types";

export function periodKey(year: number, quarter: number) {
  return year * 10 + quarter;
}

export function periodLabel(year: number, quarter: number) {
  return `Q${quarter} ${year}`;
}

export function quarterName(quarter: number) {
  return ["", "1st", "2nd", "3rd", "4th"][quarter] ?? `${quarter}`;
}

export function priorPeriod(year: number, quarter: number, back: number) {
  const index = year * 4 + (quarter - 1) - back;
  const quarterIndex = ((index % 4) + 4) % 4;
  return { year: Math.floor(index / 4), quarter: quarterIndex + 1 };
}

function sumOf(rows: MarketPoint[], key: MarketField): number | null {
  let total = 0;
  let any = false;
  for (const row of rows) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      total += value;
      any = true;
    }
  }
  return any ? total : null;
}

function weighted(rows: MarketPoint[], rate: MarketField, weight: MarketField): number | null {
  let weightedTotal = 0;
  let weightTotal = 0;
  for (const row of rows) {
    const value = row[rate];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const basis = row[weight];
    const share = typeof basis === "number" && basis > 0 ? basis : 1;
    weightedTotal += value * share;
    weightTotal += share;
  }
  return weightTotal ? weightedTotal / weightTotal : null;
}

export function combine(rows: MarketPoint[], market: string, submarket: string, city: string, year: number, quarter: number): MarketPoint {
  const point: MarketPoint = {
    id: "",
    market,
    submarket,
    city,
    year,
    quarter,
    inventorySf: sumOf(rows, "inventorySf"),
    vacancyRate: weighted(rows, "vacancyRate", "inventorySf"),
    availabilityRate: weighted(rows, "availabilityRate", "inventorySf"),
    askingRent: weighted(rows, "askingRent", "inventorySf"),
    directRent: weighted(rows, "directRent", "inventorySf"),
    leasingSf: sumOf(rows, "leasingSf"),
    absorptionSf: sumOf(rows, "absorptionSf"),
    underConstructionSf: sumOf(rows, "underConstructionSf"),
    completionsSf: sumOf(rows, "completionsSf"),
    salePricePsf: weighted(rows, "salePricePsf", "salesSf"),
    capRate: weighted(rows, "capRate", "salesVolume"),
    salesVolume: sumOf(rows, "salesVolume"),
    salesSf: sumOf(rows, "salesSf"),
    salesCount: sumOf(rows, "salesCount"),
    transactions: sumOf(rows, "transactions"),
    buildings: sumOf(rows, "buildings"),
    vacantSf: sumOf(rows, "vacantSf"),
    subletSf: sumOf(rows, "subletSf"),
    availableSf: sumOf(rows, "availableSf"),
    notes: "",
    source: "rollup",
  };
  if (point.vacancyRate == null && point.vacantSf != null && point.inventorySf) {
    point.vacancyRate = (point.vacantSf / point.inventorySf) * 100;
  }
  if (point.availabilityRate == null && point.availableSf != null && point.inventorySf) {
    point.availabilityRate = (point.availableSf / point.inventorySf) * 100;
  }
  return point;
}

function childrenOf(rows: MarketPoint[], market: string, submarket: string, year: number, quarter: number) {
  const period = rows.filter((row) => row.market === market && row.year === year && row.quarter === quarter);
  if (submarket) return period.filter((row) => row.submarket === submarket && row.city);
  const cities = period.filter((row) => row.city);
  if (cities.length) return cities;
  return period.filter((row) => row.submarket && !row.city);
}

export function resolveSeries(rows: MarketPoint[], market: string, submarket: string, city: string) {
  const scoped = rows.filter((row) => row.market === market);
  const keys = new Set<number>();
  for (const row of scoped) {
    if (city && (row.submarket !== submarket || row.city !== city)) continue;
    if (!city && submarket && row.submarket !== submarket) continue;
    keys.add(periodKey(row.year, row.quarter));
  }
  const points: MarketPoint[] = [];
  let rolled = false;
  for (const key of [...keys].sort((a, b) => a - b)) {
    const year = Math.floor(key / 10);
    const quarter = key % 10;
    const exact = scoped.find(
      (row) => row.year === year && row.quarter === quarter && row.submarket === submarket && row.city === city,
    );
    if (exact) {
      points.push(exact);
      continue;
    }
    const kids = childrenOf(scoped, market, submarket, year, quarter);
    if (!kids.length) continue;
    rolled = true;
    points.push(combine(kids, market, submarket, city, year, quarter));
  }
  return { points, rolled };
}

export function findPoint(points: MarketPoint[], year: number, quarter: number) {
  return points.find((point) => point.year === year && point.quarter === quarter) ?? null;
}

const ABSORPTION_SLACK = 1_000;

export type AbsorptionRead = {
  absorption: number | null;
  leasing: number | null;
  /** Leasing minus net absorption. Positive means deals signed did not all become occupied space. */
  offset: number | null;
  completions: number | null;
  /** Net absorption minus deliveries. Positive means standing buildings filled after new product was covered. */
  standing: number | null;
  subletChange: number | null;
  lines: string[];
};

export function absorptionRead(current: MarketPoint, prior: MarketPoint | null): AbsorptionRead {
  const absorption = current.absorptionSf;
  const leasing = current.leasingSf;
  const completions = current.completionsSf;
  const offset = absorption != null && leasing != null ? leasing - absorption : null;
  const standing = absorption != null && completions != null ? absorption - completions : null;
  const subletChange = current.subletSf != null && prior?.subletSf != null ? current.subletSf - prior.subletSf : null;
  const lines: string[] = [];

  if (absorption != null && leasing != null && offset != null) {
    if (absorption < -ABSORPTION_SLACK) {
      lines.push(
        leasing > ABSORPTION_SLACK
          ? `${compactSf(leasing)} still leased, but occupied space fell by ${compactSf(Math.abs(absorption))}. Tenants gave back more than the new deals filled.`
          : `Occupied space fell by ${compactSf(Math.abs(absorption))}, and almost nothing leased to replace it.`,
      );
    } else if (offset > ABSORPTION_SLACK) {
      lines.push(
        `${compactSf(leasing)} leased, and ${compactSf(absorption)} of it showed up as occupied space. The other ${compactSf(offset)} was renewals or space another tenant gave back.`,
      );
    } else if (offset < -ABSORPTION_SLACK) {
      lines.push(
        `Occupied space grew by ${compactSf(absorption)}, more than the ${compactSf(leasing)} leased this quarter. That is usually a preleased delivery or a lease signed earlier.`,
      );
    } else {
      lines.push(`Leasing and net absorption both landed near ${compactSf(absorption)}, so almost every signed foot became occupied space.`);
    }
  }

  if (standing != null && completions != null && absorption != null && Math.abs(completions) > ABSORPTION_SLACK) {
    if (absorption < -ABSORPTION_SLACK) {
      lines.push(
        `${compactSf(completions)} also delivered. Move-outs and new supply both added vacancy.`,
      );
    } else if (standing > ABSORPTION_SLACK) {
      lines.push(
        `Deliveries were ${compactSf(completions)}. Absorption covered them and filled another ${compactSf(standing)} of buildings already standing.`,
      );
    } else if (standing < -ABSORPTION_SLACK) {
      lines.push(
        `Deliveries of ${compactSf(completions)} outpaced absorption of ${compactSf(absorption)}. About ${compactSf(Math.abs(standing))} of the new product was still empty.`,
      );
    } else {
      lines.push(`Deliveries were ${compactSf(completions)}, about the same as absorption, so new product was taken up and standing vacancy barely moved.`);
    }
  }

  if (subletChange != null && Math.abs(subletChange) > ABSORPTION_SLACK) {
    lines.push(
      subletChange > 0
        ? `Sublet space grew by ${compactSf(subletChange)}. Those tenants are still in the space, so it is not in net absorption, but it can come back vacant.`
        : `Sublet space fell by ${compactSf(Math.abs(subletChange))}. Some of that shadow space was leased or pulled back.`,
    );
  }

  return { absorption, leasing, offset, completions, standing, subletChange, lines };
}

export type AbsorptionPlace = {
  name: string;
  absorption: number | null;
  leasing: number | null;
  completions: number | null;
};

export function absorptionContributors(
  rows: MarketPoint[],
  market: string,
  submarket: string,
  city: string,
  year: number,
  quarter: number,
): AbsorptionPlace[] {
  if (!market || city) return [];
  const period = rows.filter((row) => row.market === market && row.year === year && row.quarter === quarter);
  const places = submarket
    ? period.filter((row) => row.submarket === submarket && row.city)
    : period.some((row) => row.city)
      ? period.filter((row) => row.city)
      : period.filter((row) => row.submarket && !row.city);
  return places
    .map((row) => ({
      name: row.city && row.submarket && !submarket ? `${row.city} · ${row.submarket}` : row.city || row.submarket,
      absorption: row.absorptionSf,
      leasing: row.leasingSf,
      completions: row.completionsSf,
    }))
    .filter((row) => row.name && (row.absorption != null || row.leasing != null || row.completions != null))
    .sort((a, b) => (b.absorption ?? Number.NEGATIVE_INFINITY) - (a.absorption ?? Number.NEGATIVE_INFINITY));
}

export type RentPace = {
  asking: number | null;
  direct: number | null;
  spread: number | null;
  qoq: number | null;
  yoy: number | null;
  yoyPct: number | null;
  quarterPace: number | null;
  directYoyPct: number | null;
  spreadYoy: number | null;
  cagr: number | null;
  cagrYears: number | null;
  cagrFrom: string | null;
  lines: string[];
};

function yearsBetween(from: { year: number; quarter: number }, to: { year: number; quarter: number }) {
  return (to.year * 4 + (to.quarter - 1) - (from.year * 4 + (from.quarter - 1))) / 4;
}

function rentAnchor(current: MarketPoint, history: MarketPoint[]) {
  const now = periodKey(current.year, current.quarter);
  const scored = history
    .filter((point) => point.askingRent != null && point.askingRent > 0 && periodKey(point.year, point.quarter) < now)
    .map((point) => ({ point, years: yearsBetween(point, current) }))
    .filter((item) => item.years >= 2);
  return scored.sort((a, b) => Math.abs(a.years - 3) - Math.abs(b.years - 3))[0] ?? null;
}

export function rentGrowth(current: MarketPoint, priorQ: MarketPoint | null, priorY: MarketPoint | null, history: MarketPoint[]): RentPace {
  const asking = current.askingRent;
  const direct = current.directRent;
  const spread = asking != null && direct != null ? asking - direct : null;
  const qoq = asking != null && priorQ?.askingRent != null ? asking - priorQ.askingRent : null;
  const yoy = asking != null && priorY?.askingRent != null ? asking - priorY.askingRent : null;
  const yoyPct = change(asking, priorY?.askingRent ?? null);
  const qoqPct = change(asking, priorQ?.askingRent ?? null);
  const quarterPace = qoqPct != null && Math.abs(qoqPct) <= 8 ? (Math.pow(1 + qoqPct / 100, 4) - 1) * 100 : null;
  const directYoyPct = change(direct, priorY?.directRent ?? null);
  const priorSpread = priorY?.askingRent != null && priorY.directRent != null ? priorY.askingRent - priorY.directRent : null;
  const spreadYoy = spread != null && priorSpread != null ? spread - priorSpread : null;
  const anchor = asking != null && asking > 0 ? rentAnchor(current, history) : null;
  const cagr = anchor?.point.askingRent ? (Math.pow(asking! / anchor.point.askingRent, 1 / anchor.years) - 1) * 100 : null;
  const cagrYears = anchor?.years ?? null;
  const cagrFrom = anchor ? periodLabel(anchor.point.year, anchor.point.quarter) : null;
  const lines: string[] = [];

  if (asking != null && yoy != null && yoyPct != null) {
    const dir = yoy > 0.005 ? "up" : yoy < -0.005 ? "down" : "unchanged";
    const moved = dir === "unchanged" ? "unchanged from a year ago" : `${dir} ${rent(Math.abs(yoy))} (${Math.abs(yoyPct).toFixed(1)}%) from a year ago`;
    const quarter = qoq == null ? "" : Math.abs(qoq) < 0.005 ? " Last quarter was flat." : qoq > 0 ? ` Last quarter added ${rent(qoq)}.` : ` Last quarter gave back ${rent(Math.abs(qoq))}.`;
    const pace = quarterPace == null || Math.abs(quarterPace - yoyPct) < 4
      ? ""
      : quarterPace > yoyPct
        ? ` If that quarter repeated, rent would run about ${quarterPace.toFixed(1)}% a year, faster than the past year.`
        : ` If that quarter repeated, rent would run about ${quarterPace.toFixed(1)}% a year, slower than the past year.`;
    lines.push(`Asking rent is ${rent(asking)} NNN, ${moved}.${quarter}${pace}`);
  } else if (asking != null) {
    lines.push(`Asking rent is ${rent(asking)} NNN. There is no matching quarter a year ago, so the growth rate is not comparable yet.`);
  }

  if (asking != null && direct != null && spread != null) {
    const directBit = directYoyPct == null ? "" : ` Direct rent is ${directYoyPct >= 0 ? "up" : "down"} ${Math.abs(directYoyPct).toFixed(1)}% over the same year.`;
    const gapBit = spreadYoy == null || Math.abs(spreadYoy) < 0.005
      ? spreadYoy == null ? "" : " The gap is about the same as a year ago."
      : spreadYoy > 0
        ? ` The gap widened by ${rent(spreadYoy)} from a year ago.`
        : ` The gap narrowed by ${rent(Math.abs(spreadYoy))} from a year ago.`;
    lines.push(`Asking sits ${rent(Math.abs(spread))} ${spread >= 0 ? "above" : "below"} direct.${directBit}${gapBit}`);
  }

  const vacancyYoy = current.vacancyRate != null && priorY?.vacancyRate != null ? current.vacancyRate - priorY.vacancyRate : null;
  if (yoyPct != null && vacancyYoy != null && (Math.abs(yoyPct) >= 1 || Math.abs(vacancyYoy) >= 0.3)) {
    if (yoyPct > 1 && vacancyYoy < -0.3) lines.push("Rent rose while vacancy tightened.");
    else if (yoyPct > 1 && vacancyYoy > 0.3) lines.push("Asking rent rose even as vacancy loosened. Newer buildings can hold the average up after older product stops getting its ask.");
    else if (yoyPct < -1 && vacancyYoy > 0.3) lines.push("Asking rent came down as vacancy rose.");
    else if (yoyPct < -1 && vacancyYoy < -0.3) lines.push("Asking rent eased even though vacancy tightened.");
  }

  if (cagr != null && cagrFrom && cagrYears != null) {
    const span = Math.abs(cagrYears - 3) < 0.2 ? "three years" : `${cagrYears.toFixed(1)} years`;
    lines.push(`Since ${cagrFrom}, asking rent has compounded about ${Math.abs(cagr).toFixed(1)}% a year, over ${span}${cagr < 0 ? ", downward" : ""}.`);
  }

  return { asking, direct, spread, qoq, yoy, yoyPct, quarterPace, directYoyPct, spreadYoy, cagr, cagrYears, cagrFrom, lines };
}

export type RentPlace = {
  name: string;
  asking: number | null;
  yoy: number | null;
  yoyPct: number | null;
  direct: number | null;
  spread: number | null;
  share: number | null;
  /** How many dollars per square foot this place moved the inventory-weighted ask. */
  contribution: number | null;
};

export type RentDrivers = {
  samePlace: number | null;
  mix: number | null;
  cross: number | null;
  lines: string[];
};

function rentChildren(rows: MarketPoint[], market: string, submarket: string, city: string, year: number, quarter: number) {
  if (!market || city) return [];
  const period = rows.filter((row) => row.market === market && row.year === year && row.quarter === quarter);
  return submarket
    ? period.filter((row) => row.submarket === submarket && row.city)
    : period.some((row) => row.city)
      ? period.filter((row) => row.city)
      : period.filter((row) => row.submarket && !row.city);
}

function rentPlaceName(row: MarketPoint, submarket: string) {
  return row.city && row.submarket && !submarket ? `${row.city} · ${row.submarket}` : row.city || row.submarket;
}

function signedRent(value: number) {
  if (Math.abs(value) < 0.005) return "about flat";
  return `${value > 0 ? "up" : "down"} ${rent(Math.abs(value))}`;
}

export function rentGrowthPlaces(
  rows: MarketPoint[],
  market: string,
  submarket: string,
  city: string,
  year: number,
  quarter: number,
): RentPlace[] {
  const places = rentChildren(rows, market, submarket, city, year, quarter);
  const currentInventory = places.reduce((sum, row) => sum + (row.inventorySf != null && row.inventorySf > 0 ? row.inventorySf : 0), 0);
  const paired = places.flatMap((row) => {
    const ago = rows.find(
      (prior) =>
        prior.market === row.market &&
        prior.submarket === row.submarket &&
        prior.city === row.city &&
        prior.year === year - 1 &&
        prior.quarter === quarter,
    );
    if (row.askingRent == null || ago?.askingRent == null || !(row.inventorySf != null && row.inventorySf > 0) || !(ago.inventorySf != null && ago.inventorySf > 0)) return [];
    return [{ row, ago }];
  });
  const oldInventory = paired.reduce((sum, item) => sum + (item.ago.inventorySf ?? 0), 0);
  const newInventory = paired.reduce((sum, item) => sum + (item.row.inventorySf ?? 0), 0);
  return places
    .map((row) => {
      const ago = rows.find(
        (prior) =>
          prior.market === row.market &&
          prior.submarket === row.submarket &&
          prior.city === row.city &&
          prior.year === year - 1 &&
          prior.quarter === quarter,
      );
      const asking = row.askingRent;
      const direct = row.directRent;
      const match = paired.find((item) => item.row === row);
      const contribution = match && oldInventory > 0 && newInventory > 0
        ? ((match.row.inventorySf ?? 0) / newInventory) * (match.row.askingRent ?? 0) - ((match.ago.inventorySf ?? 0) / oldInventory) * (match.ago.askingRent ?? 0)
        : null;
      return {
        name: rentPlaceName(row, submarket),
        asking,
        yoy: asking != null && ago?.askingRent != null ? asking - ago.askingRent : null,
        yoyPct: change(asking, ago?.askingRent ?? null),
        direct,
        spread: asking != null && direct != null ? asking - direct : null,
        share: currentInventory > 0 && row.inventorySf != null && row.inventorySf > 0 ? (row.inventorySf / currentInventory) * 100 : null,
        contribution,
      };
    })
    .filter((row) => row.name && row.asking != null)
    .sort((a, b) => {
      if (a.contribution == null && b.contribution == null) return (b.yoyPct ?? Number.NEGATIVE_INFINITY) - (a.yoyPct ?? Number.NEGATIVE_INFINITY);
      if (a.contribution == null) return 1;
      if (b.contribution == null) return -1;
      return b.contribution - a.contribution;
    });
}

export function rentGrowthDrivers(
  current: MarketPoint,
  priorY: MarketPoint | null,
  rows: MarketPoint[],
  market: string,
  submarket: string,
  city: string,
): RentDrivers {
  const places = rentChildren(rows, market, submarket, city, current.year, current.quarter);
  const paired = places.flatMap((row) => {
    const ago = rows.find(
      (prior) =>
        prior.market === row.market &&
        prior.submarket === row.submarket &&
        prior.city === row.city &&
        prior.year === current.year - 1 &&
        prior.quarter === current.quarter,
    );
    if (row.askingRent == null || ago?.askingRent == null || !(row.inventorySf != null && row.inventorySf > 0) || !(ago.inventorySf != null && ago.inventorySf > 0)) return [];
    return [{ now: row.askingRent, then: ago.askingRent, inventory: row.inventorySf, agoInventory: ago.inventorySf }];
  });
  const oldInventory = paired.reduce((sum, item) => sum + item.agoInventory, 0);
  const newInventory = paired.reduce((sum, item) => sum + item.inventory, 0);
  let samePlace: number | null = null;
  let mix: number | null = null;
  let cross: number | null = null;
  if (paired.length >= 2 && oldInventory > 0 && newInventory > 0) {
    samePlace = 0;
    mix = 0;
    cross = 0;
    for (const item of paired) {
      const weightThen = item.agoInventory / oldInventory;
      const weightNow = item.inventory / newInventory;
      const rentChange = item.now - item.then;
      const weightChange = weightNow - weightThen;
      samePlace += weightThen * rentChange;
      mix += item.then * weightChange;
      cross += weightChange * rentChange;
    }
  }
  const lines: string[] = [];
  if (samePlace != null && mix != null && cross != null) {
    if (Math.abs(mix) < 0.005 && Math.abs(samePlace) >= 0.005) {
      lines.push(`The average moved ${signedRent(samePlace)} because the same places changed their ask. The mix of stock barely changed.`);
    } else if (Math.abs(samePlace) < 0.005 && Math.abs(mix) >= 0.005) {
      lines.push(
        mix > 0
          ? "Asks in the same places were about flat. The average rose because more of the stock now sits in higher-rent places."
          : "Asks in the same places were about flat. The average fell because more of the stock now sits in lower-rent places.",
      );
    } else if (Math.abs(samePlace) >= 0.005 || Math.abs(mix) >= 0.005) {
      const toward = mix > 0.005 ? ", toward higher-rent places" : mix < -0.005 ? ", toward lower-rent places" : "";
      lines.push(`Same-place asks moved the average ${signedRent(samePlace)}. The mix of stock moved it ${signedRent(mix)}${toward}.`);
    }
    if (Math.abs(cross) >= 0.01) {
      lines.push(`Places that both changed their ask and their share of the stock ${cross > 0 ? "added" : "took off"} another ${rent(Math.abs(cross))}.`);
    }
    const published = current.askingRent != null && priorY?.askingRent != null ? current.askingRent - priorY.askingRent : null;
    const explained = samePlace + mix + cross;
    if (published != null && Math.abs(published - explained) >= 0.02) {
      lines.push(`The market print moved ${signedRent(published)}. The places underneath explain ${signedRent(explained)}. The rest is a missing year-ago rent, or a market total that is not a straight inventory weight.`);
    }
  }
  const askingPace = change(current.askingRent, priorY?.askingRent ?? null);
  const directPace = change(current.directRent, priorY?.directRent ?? null);
  if (askingPace != null && directPace != null && askingPace - directPace >= 2) {
    lines.push(`Asking rent grew ${askingPace.toFixed(1)}% and direct rent grew ${directPace.toFixed(1)}%. The extra is in the ask, not in direct deals.`);
  } else if (askingPace != null && directPace != null && directPace - askingPace >= 2) {
    lines.push(`Direct rent grew ${directPace.toFixed(1)}% while the ask grew ${askingPace.toFixed(1)}%. Signed direct deals are ahead of the sticker.`);
  }
  if (
    askingPace != null &&
    askingPace > 1 &&
    current.completionsSf != null &&
    current.inventorySf != null &&
    current.inventorySf > 0 &&
    current.completionsSf / current.inventorySf >= 0.008
  ) {
    lines.push(`Deliveries were ${((current.completionsSf / current.inventorySf) * 100).toFixed(1)}% of inventory. New buildings often list above the standing stock, and this sheet does not separate their rent.`);
  }
  const subletChange = current.subletSf != null && priorY?.subletSf != null ? current.subletSf - priorY.subletSf : null;
  if (subletChange != null && subletChange > 1000 && (askingPace == null || askingPace < 4)) {
    lines.push(`Sublet space grew by ${compactSf(subletChange)} over the year. That space competes with the direct ask.`);
  }
  return { samePlace, mix, cross, lines };
}

export function change(current: number | null, prior: number | null) {
  if (current == null || prior == null || prior === 0) return null;
  return ((current - prior) / Math.abs(prior)) * 100;
}

const POINT_FIELDS = new Set<MarketField>(["vacancyRate", "availabilityRate", "capRate"]);
const DOLLAR_FIELDS = new Set<MarketField>(["askingRent", "directRent", "salePricePsf"]);

export function movement(field: MarketField, current: number | null, prior: number | null) {
  if (current == null || prior == null) return null;
  if (POINT_FIELDS.has(field) || DOLLAR_FIELDS.has(field)) return current - prior;
  if (prior === 0) return null;
  return ((current - prior) / Math.abs(prior)) * 100;
}

export function movementText(field: MarketField, value: number | null) {
  if (value == null) return "";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  const size = Math.abs(value);
  if (POINT_FIELDS.has(field)) return `${sign}${size.toFixed(1)} pts`;
  if (DOLLAR_FIELDS.has(field)) return `${sign}$${size.toFixed(2)}`;
  return `${sign}${size.toFixed(1)}%`;
}

export function placesFor(rows: MarketPoint[], market: string, submarket: string, year: number, quarter: number) {
  const period = rows.filter((row) => row.market === market && row.year === year && row.quarter === quarter);
  const list = submarket
    ? period.filter((row) => row.submarket === submarket && row.city)
    : period.filter((row) => row.submarket && !row.city);
  const cities = list.length || submarket ? list : period.filter((row) => row.city);
  return [...cities].sort((a, b) => (b.inventorySf ?? 0) - (a.inventorySf ?? 0));
}

export function placeName(point: MarketPoint) {
  return point.city || point.submarket || point.market;
}

export function compactSf(value: number | null) {
  if (value == null) return "—";
  const sign = value < 0 ? "-" : "";
  const size = Math.abs(value);
  if (size >= 1_000_000) {
    const millions = size / 1_000_000;
    const digits = millions >= 100 ? 0 : 1;
    return `${sign}${millions.toFixed(digits)}M SF`;
  }
  if (size >= 1_000) return `${sign}${Math.round(size / 1_000)}K SF`;
  return `${sign}${Math.round(size)} SF`;
}

export function fullSf(value: number | null) {
  if (value == null) return "—";
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value)} SF`;
}

export function percent(value: number | null, digits = 1) {
  if (value == null) return "—";
  return `${value.toFixed(digits)}%`;
}

export function rent(value: number | null) {
  if (value == null) return "—";
  return `$${value.toFixed(2)}`;
}

export function price(value: number | null) {
  if (value == null) return "—";
  return `$${new Intl.NumberFormat("en-US", { maximumFractionDigits: value >= 20 ? 0 : 2 }).format(value)}`;
}

export function dollars(value: number | null) {
  if (value == null) return "—";
  const sign = value < 0 ? "-" : "";
  const size = Math.abs(value);
  if (size >= 1_000_000_000) return `${sign}$${(size / 1_000_000_000).toFixed(1)}B`;
  if (size >= 1_000_000) return `${sign}$${(size / 1_000_000).toFixed(1)}M`;
  if (size >= 1_000) return `${sign}$${Math.round(size / 1_000)}K`;
  return `${sign}$${Math.round(size)}`;
}

export function deltaText(value: number | null) {
  if (value == null) return "";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

const UP_IS_GOOD = new Set<MarketField>([
  "askingRent",
  "directRent",
  "leasingSf",
  "absorptionSf",
  "salesVolume",
  "salesSf",
  "salesCount",
  "salePricePsf",
  "transactions",
]);

export function deltaTone(field: MarketField, value: number | null) {
  if (value == null || Math.abs(value) < 0.05) return "text-muted";
  const good = UP_IS_GOOD.has(field) ? value > 0 : value < 0;
  return good ? "text-teal" : "text-deep";
}
