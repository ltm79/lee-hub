import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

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
  const rows = await db<{ role: string; active: unknown; operations: unknown; name: string }>`
    select m.role, m.active, m.operations, u.name
    from members m
    join "user" u on u.id = m.user_id
    where m.user_id = ${userId}
  `;
  const row = rows[0];
  if (!row || !flag(row.active)) return null;
  const role = row.role === "admin" || row.role === "staff" || row.role === "assistant" ? row.role : "agent";
  const staff = role === "staff";
  return {
    db,
    role,
    name: row.name,
    canPunch: staff && !flag(row.operations),
    canReport: role === "admin" || (staff && flag(row.operations)),
    canOpen: staff || role === "admin",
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

export const loadTimeclock = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { from?: string; to?: string; userId?: string }) => data ?? {})
  .handler(async ({ context, data }) => {
    const member = await memberOf(context.userId);
    if (!member) return { ok: false as const, error: "This login cannot open the time clock." };
    if (!member.canOpen) return { ok: false as const, error: "The time clock is for staff." };
    const today = pacificDay();
    const mine = await punchesFor(member.db, context.userId, addDays(today, -55), addDays(today, 1));
    const staff = member.canReport
      ? await member.db<{ user_id: string; name: string }>`
          select m.user_id, u.name
          from members m
          join "user" u on u.id = m.user_id
          where m.active = true and m.role = 'staff'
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
      return { ok: false, error: "You already clocked out for the day. Another shift cannot be started. Notify Karen or Lejo." };
    }
    if (kind === "lunch_out" && data?.confirm !== true && recent.some((punch) => punch.day === today && punch.kind === "lunch_out")) {
      return { ok: false, error: "Confirm that you meant to punch lunch out again." };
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
    where m.user_id = ${userId} and m.active = true and m.role = 'staff'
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

