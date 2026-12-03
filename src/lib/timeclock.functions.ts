import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { MEMBER_OFFICES } from "@/lib/portal.types";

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

const KINDS = ["start", "lunch_out", "lunch_in", "end"] as const;
type Kind = (typeof KINDS)[number];

function kindOf(value: unknown): Kind | null {
  const kind = text(value);
  return (KINDS as readonly string[]).includes(kind) ? (kind as Kind) : null;
}

function dayOf(value: unknown) {
  const day = text(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
}

const ZONE = "America/Los_Angeles";

export function pacificDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function addDays(day: string, count: number) {
  const [year, month, date] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year, (month || 1) - 1, date || 1));
  next.setUTCDate(next.getUTCDate() + count);
  return next.toISOString().slice(0, 10);
}

function stamp(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return "";
}

export type TimePunch = {
  id: string;
  userId: string;
  name: string;
  kind: Kind;
  at: string;
  day: string;
  note: string;
};

type PunchRow = {
  id: string;
  user_id: string;
  person_name: string;
  kind: string;
  punched_at: unknown;
  note: string;
};

function mapPunch(row: PunchRow): TimePunch | null {
  const kind = kindOf(row.kind);
  const at = stamp(row.punched_at);
  if (!kind || !at) return null;
  return {
    id: row.id,
    userId: row.user_id,
    name: row.person_name ?? "",
    kind,
    at,
    day: pacificDay(new Date(at)),
    note: row.note ?? "",
  };
}

async function memberOf(userId: string) {
  const db = await getDb();
  const rows = await db<{ role: string; active: unknown; operations: unknown; name: string; email: string; office: string | null }>`
    select m.role, m.active, m.operations, u.name, u.email, m.office
    from members m
    join "user" u on u.id = m.user_id
    where m.user_id = ${userId}
  `;
  const row = rows[0];
  if (!row || !flag(row.active)) return null;
  const role = row.role === "admin" || row.role === "staff" || row.role === "assistant" || row.role === "operations" ? row.role : "agent";
  const manager = role === "operations" || (role === "staff" && flag(row.operations));
  return {
    db,
    role,
    name: row.name,
    email: row.email ?? "",
    office: row.office ?? "",
    canPunch: role === "staff" && !flag(row.operations),
    canReport: manager,
    canOpen: role === "staff" || manager,
  };
}

async function ensureTable(db: Awaited<ReturnType<typeof getDb>>) {
  await db`
    create table if not exists time_punches (
      id text primary key,
      user_id text not null,
      person_name text not null default '',
      kind text not null,
      punched_at timestamptz not null default now(),
      note text not null default '',
      created_at timestamptz not null default now()
    )
  `;
}
async function punchesFor(db: Awaited<ReturnType<typeof getDb>>, userId: string, from: string, to: string) {
  await ensureTable(db);
  const rows = await db<PunchRow>`
    select id, user_id, person_name, kind, punched_at, note
    from time_punches
    where user_id = ${userId}
    order by punched_at
  `;
  return rows.flatMap((row) => {
    const punch = mapPunch(row);
    return punch && punch.day >= from && punch.day < to ? [punch] : [];
  });
}

export type ClockMark = {
  day: string;
  kind: "" | "closed" | "early" | "off" | "late";
  title: string;
  close: string;
  override: "" | "closed" | "early" | "off" | "clear";
};

async function ensureDayMarks(db: Awaited<ReturnType<typeof getDb>>) {
  await db`
    create table if not exists time_day_marks (
      user_id text not null,
      day text not null,
      kind text not null,
      close_at text not null default '',
      primary key (user_id, day)
    )
  `;
}

async function clockMarks(db: Awaited<ReturnType<typeof getDb>>, userId: string, from: string, to: string): Promise<ClockMark[]> {
  if (!userId || !from || !to || to < from) return [];
  await ensureDayMarks(db);
  const events = await db<{ kind: string; title: string; note: string; user_id: string; start_date: string; end_date: string }>`
    select kind, title, note, user_id, start_date, end_date
    from calendar_events
    where status = 'approved' and end_date >= ${from} and start_date <= ${to}
  `;
  const overrides = await db<{ day: string; kind: string; close_at: string }>`
    select day, kind, close_at from time_day_marks
    where user_id = ${userId} and day >= ${from} and day <= ${to}
  `;
  const byDay = new Map(overrides.map((row) => [row.day, row]));
  const marks: ClockMark[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const mine = events.filter((event) => event.start_date.slice(0, 10) <= day && event.end_date.slice(0, 10) >= day);
    const away = mine.find((event) => event.user_id === userId && (event.kind === "ooo" || event.kind === "conference"));
    const holiday = mine.find((event) => event.kind === "holiday");
    const early = mine.find((event) => event.kind === "early");
    const late = mine.find((event) => event.user_id === userId && event.kind === "late");
    let kind: ClockMark["kind"] = "";
    let title = "";
    let close = "";
    if (away) {
      kind = "off";
      title = away.title || "Time off";
    } else if (holiday) {
      kind = "closed";
      title = holiday.title || "Office closed";
    } else if (early) {
      kind = "early";
      title = early.title || "Early close";
      close = /^([01]\d|2[0-3]):[0-5]\d$/.test(early.note) ? early.note : "";
    } else if (late) {
      kind = "late";
      title = late.title || "Arriving late";
    }
    const saved = byDay.get(day);
    const override = saved && (saved.kind === "closed" || saved.kind === "early" || saved.kind === "off" || saved.kind === "clear") ? saved.kind : "";
    if (override === "clear") {
      kind = "";
      title = "";
      close = "";
    } else if (override === "closed") {
      kind = "closed";
      title = "Office closed";
      close = "";
    } else if (override === "off") {
      kind = "off";
      title = "Time off";
      close = "";
    } else if (override === "early") {
      kind = "early";
      title = "Early close";
      close = /^([01]\d|2[0-3]):[0-5]\d$/.test(saved?.close_at ?? "") ? saved?.close_at ?? "" : "";
    }
    if (!kind && !override) continue;
    marks.push({ day, kind, title, close, override });
  }
  return marks;
}

export const loadTimeclock = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { from?: string; to?: string; userId?: string }) => data ?? {})
  .handler(async ({ context, data }) => {
    const member = await memberOf(context.userId);
    if (!member) return { ok: false as const, error: "This login cannot open the time clock." };
    if (!member.canOpen) return { ok: false as const, error: "The time clock is for staff. Reports are for an operations manager." };
    const today = pacificDay();
    const mine = await punchesFor(member.db, context.userId, addDays(today, -55), addDays(today, 1));
    const staff = member.canReport
      ? await member.db<{ user_id: string; name: string }>`
          select m.user_id, u.name
          from members m
          join "user" u on u.id = m.user_id
          where m.active = true and m.role = 'staff' and coalesce(m.operations, false) = false
          order by u.name
        `
      : [];
    const requested = text(data?.userId);
    const reportUser = !member.canReport
      ? ""
      : staff.some((person) => person.user_id === requested)
        ? requested
        : staff.some((person) => person.user_id === context.userId)
          ? context.userId
          : staff[0]?.user_id ?? "";
    let from = dayOf(data?.from) || addDays(today, -todayWeekday(today));
    let to = dayOf(data?.to) || today;
    if (to < from) {
      const swap = from;
      from = to;
      to = swap;
    }
    if (to > addDays(from, 120)) to = addDays(from, 120);
    const report = member.canReport && reportUser
      ? await punchesFor(member.db, reportUser, from, addDays(to < from ? from : to, 1))
      : [];
    const trend = member.canReport && reportUser
      ? await punchesFor(member.db, reportUser, addDays(today, -55), addDays(today, 1))
      : [];
    const marks = member.canPunch ? await clockMarks(member.db, context.userId, addDays(today, -13), today) : [];
    const reportMarks = member.canReport && reportUser ? await clockMarks(member.db, reportUser, from, to < from ? from : to) : [];
    return {
      ok: true as const,
      name: member.name,
      canPunch: member.canPunch,
      canReport: member.canReport,
      today,
      mine,
      staff: staff.map((person) => ({ userId: person.user_id, name: person.name })),
      reportUser,
      from,
      to: to < from ? from : to,
      report,
      trend,
      marks,
      reportMarks,
    };
  });

function todayWeekday(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(year, (month || 1) - 1, date || 1));
  const weekday = utc.getUTCDay();
  return weekday === 0 ? 6 : weekday - 1;
}

export const punchClock = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind?: string; confirm?: boolean }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true; punch: TimePunch } | { ok: false; error: string }> => {
    const member = await memberOf(context.userId);
    if (!member?.canPunch) return { ok: false, error: "Only staff can punch the time clock." };
    const kind = kindOf(data?.kind);
    if (!kind) return { ok: false, error: "Choose start, lunch, or end." };
    const today = pacificDay();
    const recent = await punchesFor(member.db, context.userId, addDays(today, -2), addDays(today, 1));
    const openDay = [...new Set(recent.map((punch) => punch.day))]
      .sort()
      .find((day) => {
        const dayPunches = recent.filter((punch) => punch.day === day);
        const lastPunch = dayPunches[dayPunches.length - 1];
        return lastPunch != null && lastPunch.kind !== "end";
      });
    if (openDay && openDay !== today && kind !== "end") {
      return { ok: false, error: `End the shift from ${openDay} before starting another one.` };
    }
    const current = recent.filter((punch) => punch.day === (openDay && kind === "end" ? openDay : today));
    const last = current[current.length - 1];
    const allowed =
      !last || last.kind === "end" ? kind === "start"
      : last.kind === "lunch_out" ? kind === "lunch_in"
      : kind === "lunch_out" || kind === "end";
    if (!allowed) return { ok: false, error: "That punch does not follow the last one." };
    if (kind === "start" && recent.some((punch) => punch.day === today && punch.kind === "end")) {
      return { ok: false, error: "You already clocked out for the day. Another shift cannot be started." };
    }
    if (kind === "lunch_out" && data?.confirm !== true && recent.some((punch) => punch.day === today && punch.kind === "lunch_out")) {
      return { ok: false, error: "Confirm that you meant to punch lunch out again." };
    }
    const network = await officeNetwork(member.db, member.office);
    if (network.length > 0) {
      const seen = await clientAddress();
      const onNetwork = network.some((row) => row.address === seen);
      if (!onNetwork) {
        await notifyOffsite(member.db, context.userId, member.name, member.email, member.office, seen, today);
        return { ok: false, error: "The time clock only works from the office network." };
      }
    }
    try {
      await ensureTable(member.db);
      const at = new Date().toISOString();
      const id = crypto.randomUUID();
      await member.db`
        insert into time_punches (id, user_id, person_name, kind, punched_at)
        values (${id}, ${context.userId}, ${member.name}, ${kind}, ${at})
      `;
      return { ok: true as const, punch: { id, userId: context.userId, name: member.name, kind, at, day: pacificDay(new Date(at)), note: "" } };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The punch could not be saved.";
      return { ok: false, error: message };
    }
  });

function pacificInstant(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || date < 1 || date > 31 || hour > 23 || minute > 59) return "";
  let utc = Date.UTC(year, month - 1, date, hour, minute);
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  for (let pass = 0; pass < 3; pass += 1) {
    const parts: Record<string, string> = {};
    for (const part of format.formatToParts(new Date(utc))) parts[part.type] = part.value;
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    const want = Date.UTC(year, month - 1, date, hour, minute);
    if (shown === want) break;
    utc += want - shown;
  }
  return new Date(utc).toISOString();
}

async function staffName(db: Awaited<ReturnType<typeof getDb>>, userId: string) {
  const rows = await db<{ name: string }>`
    select u.name
    from members m
    join "user" u on u.id = m.user_id
    where m.user_id = ${userId} and m.active = true and m.role = 'staff' and coalesce(m.operations, false) = false
  `;
  return rows[0]?.name ?? "";
}

export const adjustPunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id?: string; at?: string }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const member = await memberOf(context.userId);
    if (!member?.canReport) return { ok: false, error: "An operations manager adjusts punches." };
    const id = text(data?.id).slice(0, 80);
    const at = pacificInstant(text(data?.at));
    if (!id || !at) return { ok: false, error: "Choose the punch and a time." };
    if (new Date(at).getTime() > Date.now() + 5 * 60_000) return { ok: false, error: "A punch cannot be in the future." };
    const note = `Adjusted by ${member.name}`.slice(0, 160);
    const updated = await member.db<{ id: string }>`
      update time_punches
      set punched_at = ${at}, note = ${note}
      where id = ${id}
      returning id
    `;
    if (!updated[0]) return { ok: false, error: "That punch was not found." };
    return { ok: true };
  });

export const removePunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id?: string }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const member = await memberOf(context.userId);
    if (!member?.canReport) return { ok: false, error: "An operations manager adjusts punches." };
    const id = text(data?.id).slice(0, 80);
    if (!id) return { ok: false, error: "Choose the punch to remove." };
    const removed = await member.db<{ id: string }>`
      delete from time_punches where id = ${id} returning id
    `;
    if (!removed[0]) return { ok: false, error: "That punch was not found." };
    return { ok: true };
  });

export const addPunch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { userId?: string; kind?: string; at?: string }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const member = await memberOf(context.userId);
    if (!member?.canReport) return { ok: false, error: "An operations manager adjusts punches." };
    const userId = text(data?.userId).slice(0, 80);
    const kind = kindOf(data?.kind);
    const at = pacificInstant(text(data?.at));
    const name = userId ? await staffName(member.db, userId) : "";
    if (!name || !kind || !at) return { ok: false, error: "Choose the employee, the punch, and a time." };
    if (new Date(at).getTime() > Date.now() + 5 * 60_000) return { ok: false, error: "A punch cannot be in the future." };
    await ensureTable(member.db);
    await member.db`
      insert into time_punches (id, user_id, person_name, kind, punched_at, note)
      values (${crypto.randomUUID()}, ${userId}, ${name}, ${kind}, ${at}, ${`Added by ${member.name}`.slice(0, 160)})
    `;
    return { ok: true };
  });

export const saveDayMark = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { userId?: string; day?: string; kind?: string; close?: string }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const member = await memberOf(context.userId);
    if (!member?.canReport) return { ok: false, error: "An operations manager sets the day." };
    const userId = text(data?.userId).slice(0, 80);
    const day = dayOf(data?.day);
    const kind = text(data?.kind);
    const close = /^([01]\d|2[0-3]):[0-5]\d$/.test(text(data?.close)) ? text(data.close) : "";
    const name = userId ? await staffName(member.db, userId) : "";
    if (!name || !day) return { ok: false, error: "Choose the employee and the day." };
    if (kind !== "" && kind !== "closed" && kind !== "early" && kind !== "off" && kind !== "clear") {
      return { ok: false, error: "Choose how this day should be marked." };
    }
    if (kind === "early" && !close) return { ok: false, error: "Choose the early close time." };
    await ensureDayMarks(member.db);
    if (!kind) {
      await member.db`delete from time_day_marks where user_id = ${userId} and day = ${day}`;
      return { ok: true };
    }
    await member.db`
      insert into time_day_marks (user_id, day, kind, close_at)
      values (${userId}, ${day}, ${kind}, ${kind === "early" ? close : ""})
      on conflict (user_id, day) do update
      set kind = ${kind}, close_at = ${kind === "early" ? close : ""}
    `;
    return { ok: true };
  });

function normalizeIp(value: string) {
  let ip = value.trim().toLowerCase();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) {
    return ip.includes(":") && /^[0-9a-f:]+$/.test(ip) && ip.length <= 45 ? ip : "";
  }
  const parts = match.slice(1).map(Number);
  return parts.every((part) => part <= 255) ? parts.join(".") : "";
}

async function clientAddress() {
  const { getRequest } = await import("@tanstack/react-start/server");
  const request = getRequest();
  const forwarded = request.headers.get("x-forwarded-for") || request.headers.get("x-vercel-forwarded-for") || "";
  const first = forwarded.split(",")[0] || request.headers.get("x-real-ip") || "";
  return normalizeIp(first);
}

async function ensureNetworks(db: Awaited<ReturnType<typeof getDb>>) {
  await db`
    create table if not exists office_ips (
      id text primary key,
      office text not null,
      label text not null,
      address text not null,
      created_at timestamptz not null default now()
    )
  `;
  await db`
    create table if not exists clock_ip_notices (
      user_id text not null,
      day text not null,
      primary key (user_id, day)
    )
  `;
}

async function officeNetwork(db: Awaited<ReturnType<typeof getDb>>, office: string) {
  await ensureNetworks(db);
  if (!office) return [];
  return db<{ address: string }>`
    select address from office_ips where office = ${office}
  `;
}

async function notifyOffsite(
  db: Awaited<ReturnType<typeof getDb>>,
  userId: string,
  name: string,
  email: string,
  office: string,
  seen: string,
  day: string,
) {
  await ensureNetworks(db);
  const marked = await db<{ user_id: string }>`
    insert into clock_ip_notices (user_id, day)
    values (${userId}, ${day})
    on conflict (user_id, day) do nothing
    returning user_id
  `;
  if (!marked[0]) return;
  const people = await db<{ email: string }>`
    select u.email
    from members m
    join "user" u on u.id = m.user_id
    where m.active = true and m.role = 'operations' and u.email <> ''
  `;
  const to = [...new Set(people.map((person) => person.email.trim()).filter(Boolean))];
  const key = process.env.SMTP2GO_API_KEY?.trim();
  const from = email.trim();
  if (!key || !from || to.length === 0) return;
  await fetch("https://api.smtp2go.com/v3/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      accept: "application/json",
      "X-Smtp2go-Api-Key": key,
    },
    body: JSON.stringify({
      sender: name ? `${name} <${from}>` : from,
      to,
      subject: `Time clock outside the office — ${name || "Staff"}`,
      text_body: [
        `${name || "A staff member"} tried to use the time clock from outside the office.`,
        "",
        `Office: ${office || "Not set"}`,
        `Address seen: ${seen || "Unknown"}`,
        "",
        "The punch was not saved. The clock only accepts the addresses saved for that office.",
      ].join("\n"),
      custom_headers: [{ header: "Reply-To", value: from }],
    }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined);
}

async function requireAdminClock(userId: string) {
  const member = await memberOf(userId);
  return member?.role === "admin" ? member : null;
}

export const listClockIps = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const member = await requireAdminClock(context.userId);
    if (!member) return { ok: false as const, error: "An administrator sets the office addresses." };
    await ensureNetworks(member.db);
    const ips = await member.db<{ id: string; office: string; label: string; address: string }>`
      select id, office, label, address from office_ips order by office, label, address
    `;
    return { ok: true as const, ips, here: await clientAddress() };
  });

export const saveClockIp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { office?: string; label?: string; address?: string }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const member = await requireAdminClock(context.userId);
    if (!member) return { ok: false, error: "An administrator sets the office addresses." };
    const office = MEMBER_OFFICES.find((name) => name === text(data?.office)) ?? "";
    const label = text(data?.label).trim().slice(0, 40);
    const address = normalizeIp(text(data?.address));
    if (!office) return { ok: false, error: "Choose an office." };
    if (!label) return { ok: false, error: "Name the line, such as Primary or Backup." };
    if (!address) return { ok: false, error: "Enter the public IP address for that line." };
    await ensureNetworks(member.db);
    const taken = await member.db<{ id: string }>`
      select id from office_ips where office = ${office} and address = ${address}
    `;
    if (taken[0]) return { ok: false, error: "That address is already saved for this office." };
    await member.db`
      insert into office_ips (id, office, label, address)
      values (${crypto.randomUUID()}, ${office}, ${label}, ${address})
    `;
    return { ok: true };
  });

export const removeClockIp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id?: string }) => data)
  .handler(async ({ context, data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const member = await requireAdminClock(context.userId);
    if (!member) return { ok: false, error: "An administrator sets the office addresses." };
    const id = text(data?.id).slice(0, 80);
    if (!id) return { ok: false, error: "Choose an address." };
    await ensureNetworks(member.db);
    await member.db`delete from office_ips where id = ${id}`;
    return { ok: true };
  });

