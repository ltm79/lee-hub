import { useEffect, useState } from "react";
import { loadTimeclock, punchClock, adjustPunch, removePunch, addPunch, type TimePunch } from "@/lib/timeclock.functions";

const ZONE = "America/Los_Angeles";

const LABELS: Record<TimePunch["kind"], string> = {
  start: "Start shift",
  lunch_out: "Lunch out",
  lunch_in: "Lunch in",
  end: "End shift",
};

function pacificInput(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function clockTime(value: string) {
  return new Date(value).toLocaleTimeString("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
}

function dayLabel(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function minutesLabel(value: number | null) {
  if (value == null) return "—";
  const minutes = Math.max(0, Math.round(value));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h ${rest}m` : `${rest}m`;
}

const START_MIN = 8 * 60;
const END_MIN = 17 * 60;
const SHIFT_MIN = 8 * 60;

function pacificMinutes(value: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(value));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function weekday(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, (month || 1) - 1, date || 1)).getUTCDay();
}

function isWeekday(day: string) {
  const dayNumber = weekday(day);
  return dayNumber >= 1 && dayNumber <= 5;
}

function addDays(day: string, count: number) {
  const [year, month, date] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year, (month || 1) - 1, date || 1));
  next.setUTCDate(next.getUTCDate() + count);
  return next.toISOString().slice(0, 10);
}

function summarize(punches: TimePunch[], now: number, day: string, today: string) {
  const shifts: TimePunch[][] = [];
  for (const punch of punches) {
    if (punch.kind === "start" || shifts.length === 0) shifts.push([punch]);
    else shifts[shifts.length - 1]?.push(punch);
  }
  let lunchMs = 0;
  let workedMs = 0;
  let started = false;
  for (const shift of shifts) {
    const start = shift.find((punch) => punch.kind === "start");
    const end = [...shift].reverse().find((punch) => punch.kind === "end");
    const lunchOut = shift.filter((punch) => punch.kind === "lunch_out");
    const lunchIn = shift.filter((punch) => punch.kind === "lunch_in");
    let shiftLunch = 0;
    lunchOut.forEach((punch, index) => {
      const back = lunchIn[index];
      if (back) shiftLunch += new Date(back.at).getTime() - new Date(punch.at).getTime();
    });
    lunchMs += shiftLunch;
    if (!start) continue;
    started = true;
    const openLunch = lunchOut.length > lunchIn.length ? lunchOut[lunchOut.length - 1] : null;
    const stop = end ? new Date(end.at).getTime() : openLunch ? new Date(openLunch.at).getTime() : now;
    workedMs += Math.max(0, stop - new Date(start.at).getTime() - shiftLunch);
  }
  const start = punches.find((punch) => punch.kind === "start");
  const end = [...punches].reverse().find((punch) => punch.kind === "end");
  const lunchOut = punches.filter((punch) => punch.kind === "lunch_out");
  const lunchIn = punches.filter((punch) => punch.kind === "lunch_in");
  const last = punches[punches.length - 1];
  const open = last != null && last.kind !== "end" && last.kind !== undefined;
  const worked = started ? workedMs / 60000 : null;
  const scheduled = isWeekday(day);
  const startMinute = start ? pacificMinutes(start.at) : null;
  const late = startMinute != null && scheduled && startMinute > START_MIN && startMinute <= END_MIN ? startMinute - START_MIN : 0;
  const endMinute = end && last?.kind === "end" ? pacificMinutes(end.at) : null;
  const early = endMinute != null && scheduled && endMinute < END_MIN && endMinute >= START_MIN ? END_MIN - endMinute : 0;
  const overtime = worked == null ? 0 : scheduled ? Math.max(0, worked - SHIFT_MIN) : worked;
  const absent = scheduled && !start && day < today;
  const waiting = scheduled && !start && day === today;
  const status = absent ? "Absent" : waiting ? "Not in yet" : !start ? "Weekend" : last?.kind === "lunch_out" ? "At lunch" : open ? "On shift" : "Shift ended";
  return {
    start,
    end,
    lunchOut,
    lunchIn,
    lunchMinutes: last?.kind === "lunch_out" ? (lunchMs + now - new Date(last.at).getTime()) / 60000 : lunchOut.length ? lunchMs / 60000 : null,
    worked,
    late,
    early,
    overtime,
    absent,
    status,
  };
}

function listed(items: string[]) {
  if (items.length <= 5) return items.join(", ");
  return `${items.slice(0, 5).join(", ")} and ${items.length - 5} more`;
}

function punchInsights(days: { day: string; punches: TimePunch[] }[], now: number, today: string) {
  const late: string[] = [];
  const lateMeal: string[] = [];
  const missedMeal: string[] = [];
  const shortMeal: string[] = [];
  const secondMeal: string[] = [];
  const early: string[] = [];
  const overtime: string[] = [];
  const longDay: string[] = [];
  const unfinished: string[] = [];
  let onTime = 0;
  for (const item of days) {
    const row = summarize(item.punches, now, item.day, today);
    if (!row.start || item.day > today) continue;
    const label = dayLabel(item.day);
    if (row.late) late.push(`${label} (${minutesLabel(row.late)})`);
    else if (isWeekday(item.day)) onTime += 1;
    const startMs = new Date(row.start.at).getTime();
    const firstMeal = row.lunchOut[0];
    const endMs = row.end ? new Date(row.end.at).getTime() : item.day === today ? now : null;
    const span = endMs == null ? null : endMs - startMs;
    if (firstMeal) {
      if (new Date(firstMeal.at).getTime() - startMs >= 5 * 60 * 60 * 1000) lateMeal.push(label);
    } else if (span != null && span > 6 * 60 * 60 * 1000) {
      missedMeal.push(label);
    }
    row.lunchOut.forEach((punch, index) => {
      const back = row.lunchIn[index];
      if (!back) {
        if (item.day < today) unfinished.push(`${label} has a lunch out without a lunch in`);
        return;
      }
      const minutes = (new Date(back.at).getTime() - new Date(punch.at).getTime()) / 60000;
      if (minutes >= 0 && minutes < 60) shortMeal.push(`${label} (${Math.round(minutes)}m)`);
    });
    if ((row.worked ?? 0) > 10 * 60 && row.lunchOut.length < 2) secondMeal.push(label);
    if (row.early) early.push(label);
    if (row.overtime > 0) overtime.push(`${label} (${minutesLabel(row.overtime)})`);
    if ((row.worked ?? 0) > 12 * 60) longDay.push(label);
    if (item.day < today && !row.end) unfinished.push(`${label} has no end punch`);
  }
  const notes: { watch: boolean; text: string }[] = [];
  if (late.length) notes.push({ watch: true, text: `Late start on ${listed(late)}. Weekdays are scheduled for 8:00 AM.` });
  else if (onTime) notes.push({ watch: false, text: `On time at the start of ${onTime} weekday${onTime === 1 ? "" : "s"}.` });
  if (lateMeal.length) notes.push({ watch: true, text: `The first meal started after 5 hours on ${listed(lateMeal)}. In California it generally has to begin before the end of the 5th hour.` });
  if (missedMeal.length) notes.push({ watch: true, text: `No meal break on ${listed(missedMeal)}, and the day ran longer than 6 hours.` });
  if (shortMeal.length) notes.push({ watch: true, text: `Lunch was shorter than 1 hour on ${listed(shortMeal)}.` });
  if (secondMeal.length) notes.push({ watch: true, text: `No second meal on ${listed(secondMeal)}, and the day ran past 10 hours.` });
  if (early.length) notes.push({ watch: true, text: `Left before 5:00 PM on ${listed(early)}.` });
  if (overtime.length) notes.push({ watch: false, text: `Past 8 hours on ${listed(overtime)}.` });
  if (longDay.length) notes.push({ watch: true, text: `Past 12 hours on ${listed(longDay)}.` });
  if (unfinished.length) notes.push({ watch: true, text: listed(unfinished) + "." });
  if (!notes.length) notes.push({ watch: false, text: "No shifts in the last 14 days yet." });
  else if (!notes.some((note) => note.watch)) notes.push({ watch: false, text: "Meal breaks in this stretch started within the first 5 hours." });
  return notes;
}

function mealCue(start: string | undefined, lunchOut: number, now: number) {
  if (!start || lunchOut > 0) return "";
  const startMs = new Date(start).getTime();
  const elapsed = now - startMs;
  const due = clockTime(new Date(startMs + 5 * 60 * 60 * 1000).toISOString());
  if (elapsed >= 5 * 60 * 60 * 1000) return `The 5-hour point passed at ${due}. Start the meal break if you are still on the clock.`;
  if (elapsed >= 4 * 60 * 60 * 1000) return `Start lunch before ${due} so the meal begins before 5 hours of work.`;
  return "";
}

function spanDays(from: string, to: string, punches: TimePunch[], today: string, includeWeekend = false) {
  const grouped = new Map<string, TimePunch[]>();
  for (const punch of punches) {
    const list = grouped.get(punch.day) ?? [];
    list.push(punch);
    grouped.set(punch.day, list);
  }
  const end = to > today ? today : to;
  const days: { day: string; punches: TimePunch[] }[] = [];
  for (let day = from; day <= end; day = addDays(day, 1)) {
    const list = grouped.get(day) ?? [];
    if (!includeWeekend && !isWeekday(day) && list.length === 0) continue;
    days.push({ day, punches: list });
  }
  return days.reverse();
}

function pdfText(value: string) {
  return value.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
}

async function exportTimePdf(name: string, from: string, to: string, punches: TimePunch[], today: string) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.12, 0.13);
  const muted = rgb(0.38, 0.38, 0.42);
  const crimson = rgb(0.59, 0, 0.18);
  const white = rgb(1, 1, 1);
  const days = spanDays(from, to, punches, today, true).slice().reverse();
  const totals = tally(days, Date.now(), today);
  let page = doc.addPage([612, 792]);
  const banner = () => {
    page.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: crimson });
    page.drawText("LEE & ASSOCIATES", { x: 48, y: 764, size: 11, font: bold, color: white });
    page.drawText("Lee Hub  ·  Time clock", { x: 48, y: 750, size: 9, font, color: white });
  };
  banner();
  let y = 710;
  const nextPage = () => {
    page = doc.addPage([612, 792]);
    banner();
    y = 710;
  };
  page.drawText(pdfText(name).slice(0, 48) || "Staff", { x: 48, y, size: 20, font: bold, color: ink });
  y -= 18;
  page.drawText(pdfText(`${dayLabel(from)} through ${dayLabel(to)}  ·  Weekdays, 8:00 AM to 5:00 PM Pacific`), { x: 48, y, size: 10, font, color: muted });
  y -= 26;
  const facts = [
    `Worked ${minutesLabel(totals.worked)}`,
    totals.lateDays ? `Late ${totals.lateDays} ${totals.lateDays === 1 ? "day" : "days"}, ${minutesLabel(totals.late)}` : "Late none",
    totals.overtime ? `Overtime ${minutesLabel(totals.overtime)}` : "Overtime none",
    totals.absent ? `Absent ${totals.absent}` : "Absent none",
  ];
  page.drawText(facts.join("    "), { x: 48, y, size: 10, font: bold, color: ink });
  y -= 26;
  const cols = [48, 112, 168, 248, 328, 388, 448, 508];
  const heads = ["Day", "In", "Lunch out", "Lunch in", "Out", "Late", "OT", "Worked"];
  const headerRow = () => {
    heads.forEach((label, index) => page.drawText(label.toUpperCase(), { x: cols[index], y, size: 8, font: bold, color: muted }));
    y -= 8;
    page.drawLine({ start: { x: 48, y }, end: { x: 564, y }, thickness: 0.5, color: rgb(0.85, 0.85, 0.87) });
    y -= 16;
  };
  headerRow();
  const now = Date.now();
  for (const item of days) {
    if (y < 72) {
      nextPage();
      headerRow();
    }
    const row = summarize(item.punches, now, item.day, today);
    const cells = [
      dayLabel(item.day),
      row.start ? clockTime(row.start.at) : row.absent ? "Absent" : "—",
      row.lunchOut.map((punch) => clockTime(punch.at)).join(", ") || "—",
      row.lunchIn.map((punch) => clockTime(punch.at)).join(", ") || "—",
      row.end ? clockTime(row.end.at) : "—",
      row.late ? minutesLabel(row.late) : "—",
      row.overtime ? minutesLabel(row.overtime) : "—",
      minutesLabel(row.worked),
    ];
    cells.forEach((cell, index) => page.drawText(pdfText(cell).slice(0, 24), { x: cols[index], y, size: 9, font, color: ink }));
    y -= 18;
  }
  if (y < 64) nextPage();
  page.drawText("Late is a weekday start after 8:00 AM. Overtime is time past 8 hours, or any weekend shift.", {
    x: 48,
    y: 48,
    size: 8,
    font,
    color: muted,
  });
  const bytes = await doc.save();
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const who = pdfText(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "staff";
  link.href = url;
  link.download = `time-clock-${who}-${from}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}

function tally(days: { day: string; punches: TimePunch[] }[], now: number, today: string) {
  return days.reduce(
    (sum, item) => {
      const row = summarize(item.punches, now, item.day, today);
      return {
        worked: sum.worked + (row.worked ?? 0),
        late: sum.late + row.late,
        lateDays: sum.lateDays + (row.late > 0 ? 1 : 0),
        early: sum.early + row.early,
        overtime: sum.overtime + row.overtime,
        absent: sum.absent + (row.absent ? 1 : 0),
      };
    },
    { worked: 0, late: 0, lateDays: 0, early: 0, overtime: 0, absent: 0 },
  );
}

function DayTable({
  days,
  now,
  today,
  userId = "",
  onChanged,
}: {
  days: { day: string; punches: TimePunch[] }[];
  now: number;
  today: string;
  userId?: string;
  onChanged?: () => Promise<void>;
}) {
  if (!days.length) return <p className="text-sm text-muted">No days in this range.</p>;
  const totals = tally(days, now, today);
  const editable = Boolean(onChanged && userId);
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <ClockFact label="Worked" value={minutesLabel(totals.worked)} />
        <ClockFact label="Late" value={totals.lateDays ? `${totals.lateDays} day${totals.lateDays === 1 ? "" : "s"} · ${minutesLabel(totals.late)}` : "None"} />
        <ClockFact label="Overtime" value={totals.overtime ? minutesLabel(totals.overtime) : "None"} />
        <ClockFact label="Absent" value={totals.absent ? String(totals.absent) : "None"} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[58rem] text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wide text-muted">
            <tr>
              {["Day", "In", "Lunch out", "Lunch in", "Out", "Late", "Overtime", "Worked"].map((label) => (
                <th key={label} className="px-3 py-2 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map(({ day, punches }) => {
              const row = summarize(punches, now, day, today);
              return (
                <tr key={day} className="border-t border-line align-top">
                  <td className="px-3 py-2 font-medium text-ink">{dayLabel(day)}</td>
                  <PunchCell day={day} kind="start" punches={punches} empty={row.absent ? "Absent" : "—"} tone={row.late ? "text-deep" : ""} editable={editable} userId={userId} onChanged={onChanged} />
                  <PunchCell day={day} kind="lunch_out" punches={punches} editable={editable} userId={userId} onChanged={onChanged} />
                  <PunchCell day={day} kind="lunch_in" punches={punches} editable={editable} userId={userId} onChanged={onChanged} />
                  <PunchCell day={day} kind="end" punches={punches} tone={row.early ? "text-deep" : ""} editable={editable} userId={userId} onChanged={onChanged} />
                  <td className={`px-3 py-2 tabular-nums ${row.late ? "font-semibold text-deep" : "text-muted"}`}>{row.late ? minutesLabel(row.late) : "—"}</td>
                  <td className={`px-3 py-2 tabular-nums ${row.overtime ? "font-semibold text-teal" : "text-muted"}`}>{row.overtime ? minutesLabel(row.overtime) : "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{minutesLabel(row.worked)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PunchCell({
  day,
  kind,
  punches,
  empty = "—",
  tone = "",
  editable,
  userId,
  onChanged,
}: {
  day: string;
  kind: TimePunch["kind"];
  punches: TimePunch[];
  empty?: string;
  tone?: string;
  editable: boolean;
  userId: string;
  onChanged?: () => Promise<void>;
}) {
  const matches = punches.filter((punch) => punch.kind === kind);
  if (!editable || !onChanged) {
    return (
      <td className={`px-3 py-2 tabular-nums ${tone}`}>
        {matches.length ? matches.map((punch) => <span key={punch.id} className="block">{clockTime(punch.at)}</span>) : empty}
      </td>
    );
  }
  return (
    <td className="px-3 py-2">
      <div className="grid gap-1">
        {matches.map((punch) => <EditPunch key={`${punch.id}-${punch.at}`} punch={punch} day={day} onChanged={onChanged} />)}
        <AddPunch day={day} kind={kind} userId={userId} onChanged={onChanged} />
      </div>
    </td>
  );
}

function EditPunch({ punch, day, onChanged }: { punch: TimePunch; day: string; onChanged: () => Promise<void> }) {
  const original = pacificInput(punch.at).slice(11, 16);
  const [value, setValue] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="flex flex-wrap items-center gap-1">
      <input type="time" value={value} onChange={(event) => setValue(event.target.value)} className="h-8 rounded-md border border-line bg-surface px-1 text-sm text-ink" />
      {value !== original ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError("");
            void adjustPunch({ data: { id: punch.id, at: `${day}T${value}` } })
              .then(async (result) => {
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                await onChanged();
              })
              .catch(() => setError("Not saved"))
              .finally(() => setBusy(false));
          }}
          className="text-xs font-semibold text-ink"
        >
          Save
        </button>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError("");
          void removePunch({ data: { id: punch.id } })
            .then(async (result) => {
              if (!result.ok) {
                setError(result.error);
                return;
              }
              await onChanged();
            })
            .catch(() => setError("Not removed"))
            .finally(() => setBusy(false));
        }}
        className="text-xs font-semibold text-deep"
      >
        Remove
      </button>
      {error ? <span className="text-xs text-deep">{error}</span> : null}
    </span>
  );
}

function AddPunch({ day, kind, userId, onChanged }: { day: string; kind: TimePunch["kind"]; userId: string; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-left text-xs text-muted">Add</button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-1">
      <input type="time" value={value} onChange={(event) => setValue(event.target.value)} className="h-8 rounded-md border border-line bg-surface px-1 text-sm text-ink" />
      <button
        type="button"
        disabled={busy || !value}
        onClick={() => {
          setBusy(true);
          setError("");
          void addPunch({ data: { userId, kind, at: `${day}T${value}` } })
            .then(async (result) => {
              if (!result.ok) {
                setError(result.error);
                return;
              }
              setOpen(false);
              setValue("");
              await onChanged();
            })
            .catch(() => setError("Not added"))
            .finally(() => setBusy(false));
        }}
        className="text-xs font-semibold text-ink disabled:opacity-50"
      >
        Save
      </button>
      {error ? <span className="text-xs text-deep">{error}</span> : null}
    </span>
  );
}

export function TimeClock() {
  const [now, setNow] = useState(() => Date.now());
  const [data, setData] = useState<Awaited<ReturnType<typeof loadTimeclock>> | { ok: false; error: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<TimePunch[]>([]);
  const [busy, setBusy] = useState(false);
  const [askLunch, setAskLunch] = useState(false);
  const [running, setRunning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [userId, setUserId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  async function reload(next?: { userId?: string; from?: string; to?: string }) {
    const result = await loadTimeclock({ data: { userId: next?.userId ?? userId, from: next?.from ?? from, to: next?.to ?? to } }).catch(() => ({
      ok: false as const,
      error: "The time clock could not be loaded.",
    }));
    setData(result);
    if (!result.ok) setError(result.error);
    else {
      setError("");
      setUserId(result.reportUser);
      setFrom(result.from);
      setTo(result.to);
      setSaved((current) => current.filter((punch) => !result.mine.some((row) => row.id === punch.id)));
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    void reload();
    return () => window.clearInterval(timer);
    // The first load uses the server's default week.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function punch(kind: TimePunch["kind"], confirm = false) {
    if (!data?.ok) return;
    setBusy(true);
    setAskLunch(false);
    setError("");
    setNotice("Saving…");
    try {
      const result = await punchClock({ data: { kind, confirm } });
      if (!result?.ok) {
        setNotice("");
        setError(result?.error || "The punch could not be saved.");
        return;
      }
      setSaved((current) => [...current, result.punch]);
      setNotice(`${LABELS[kind]} saved at ${clockTime(result.punch.at)}.`);
      await reload();
    } catch (error) {
      setNotice("");
      setError(error instanceof Error && error.message ? error.message : "The punch could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted">
        <Spinner />
        Loading the time clock…
      </p>
    );
  }
  if (!data.ok) return <p className="text-sm text-deep">{error || data.error}</p>;

  const punches = [...data.mine, ...saved.filter((punch) => !data.mine.some((row) => row.id === punch.id))];
  const mine = spanDays(addDays(data.today, -13), data.today, punches, data.today);
  const todayPunches = punches.filter((punch) => punch.day === data.today);
  const open = [...punches].reverse().find((punch) => {
    const laterEnd = punches.some((item) => item.day === punch.day && item.kind === "end" && item.at > punch.at);
    return punch.kind !== "end" && !laterEnd && (punch.kind === "start" || punch.kind === "lunch_out" || punch.kind === "lunch_in");
  });
  const active = open
    ? { day: open.day, punches: punches.filter((punch) => punch.day === open.day) }
    : { day: data.today, punches: todayPunches };
  const summary = summarize(active.punches, now, active.day, data.today);
  const last = active.punches[active.punches.length - 1];
  const shiftOpen = last != null && last.kind !== "end";
  const canLunch = data.canPunch && shiftOpen && last.kind !== "lunch_out";
  const canEnd = data.canPunch && shiftOpen && last.kind !== "lunch_out";
  const canReturn = data.canPunch && last?.kind === "lunch_out";
  const canStart = data.canPunch && !shiftOpen;
  const lunchOuts = punches.filter((punch) => punch.day === data.today && punch.kind === "lunch_out");

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{data.canPunch ? "Time clock" : "Time reports"}</h1>
          <p className="mt-1 text-sm text-muted">{data.canPunch ? `${data.name} · Punch any time. Weekdays are scheduled 8:00 AM to 5:00 PM.` : "Review staff punches, correct a time, and export a PDF."}</p>
        </div>
        {data.canPunch ? (
          <p className="text-3xl font-semibold tabular-nums tracking-tight text-ink">
            {new Date(now).toLocaleTimeString("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" })}
          </p>
        ) : null}
      </div>

      {error ? <p className="text-sm text-deep">{error}</p> : null}

      {data.canPunch ? (
        <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
            {summary.status}
            {open && open.day !== data.today ? ` · ${dayLabel(open.day)} still open` : ""}
            {summary.late ? ` · ${minutesLabel(summary.late)} late` : summary.start && isWeekday(active.day) ? " · On time" : ""}
            {summary.early ? ` · left ${minutesLabel(summary.early)} early` : ""}
            {summary.overtime ? ` · ${minutesLabel(summary.overtime)} overtime` : ""}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-5">
            <ClockFact label="Start" value={summary.start ? clockTime(summary.start.at) : "—"} />
            <ClockFact label="Lunch out" value={summary.lunchOut.length ? summary.lunchOut.map((punch) => clockTime(punch.at)).join(", ") : "—"} />
            <ClockFact label="Lunch in" value={summary.lunchIn.length ? summary.lunchIn.map((punch) => clockTime(punch.at)).join(", ") : "—"} />
            <ClockFact label="End" value={summary.end ? clockTime(summary.end.at) : "—"} />
            <ClockFact label="Worked" value={minutesLabel(summary.worked)} />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {canStart ? <Action label={busy ? "Saving…" : "Start shift"} disabled={busy} onClick={() => void punch("start")} primary /> : null}
            {canLunch ? <Action label={busy ? "Saving…" : "Lunch out"} disabled={busy} onClick={() => lunchOuts.length ? setAskLunch(true) : void punch("lunch_out")} /> : null}
            {canReturn ? <Action label={busy ? "Saving…" : "Lunch in"} disabled={busy} onClick={() => void punch("lunch_in")} primary /> : null}
            {canEnd ? <Action label={busy ? "Saving…" : "End shift"} disabled={busy} onClick={() => void punch("end")} /> : null}
          </div>
          {askLunch ? (
            <div className="mt-3 rounded-lg border border-line bg-paper p-3">
              <p className="text-sm text-ink">You already punched lunch out at {lunchOuts.map((punch) => clockTime(punch.at)).join(" and ")}. Punch lunch out again only if you are leaving for another lunch.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void punch("lunch_out", true)} className="h-10 rounded-lg bg-deep px-3 text-sm font-semibold text-white disabled:opacity-60">Yes, lunch out again</button>
                <button type="button" disabled={busy} onClick={() => setAskLunch(false)} className="h-10 rounded-lg border border-line px-3 text-sm font-semibold text-ink">No, that was a mistake</button>
              </div>
            </div>
          ) : null}
          {mealCue(summary.start?.at, summary.lunchOut.length, now) ? (
            <p className="mt-3 text-sm text-ink">{mealCue(summary.start?.at, summary.lunchOut.length, now)}</p>
          ) : null}
          <ol className="mt-4 divide-y divide-line">
            {active.punches.length ? active.punches.map((punch) => (
              <li key={punch.id} className="flex items-center justify-between py-2 text-sm">
                <span className="text-ink-soft">{LABELS[punch.kind]}</span>
                <span className="font-medium tabular-nums text-ink">{clockTime(punch.at)}</span>
              </li>
            )) : <li className="py-2 text-sm text-muted">No punches yet today.</li>}
          </ol>
        </section>
      ) : null}

      {data.canPunch ? (
      <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
        <h2 className="text-sm font-semibold text-ink">Your pattern</h2>
        <p className="mt-1 text-sm text-muted">The last 14 days. The office lunch is 1 hour, and it still needs to start before the end of the 5th hour. This is a punch pattern, not a payroll decision.</p>
        <ul className="mt-3 grid gap-2">
          {punchInsights(mine, now, data.today).map((note) => (
            <li key={note.text} className={`text-sm ${note.watch ? "text-deep" : "text-ink"}`}>{note.text}</li>
          ))}
        </ul>
      </section>
      ) : null}

      {data.canPunch ? (
      <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
        <h2 className="text-sm font-semibold text-ink">My days</h2>
        <p className="mt-1 text-sm text-muted">Late means a weekday start after 8:00 AM. A red out time is before 5:00 PM.</p>
        <div className="mt-3">
          <DayTable days={mine} now={now} today={data.today} />
        </div>
      </section>
      ) : null}

      {data.canReport ? (
        <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-ink">Staff report</h2>
          <p className="mt-1 text-sm text-muted">Pick a from and through date. Saturday and Sunday are included.</p>
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setRunning(true);
              void reload().finally(() => setRunning(false));
            }}
          >
            <label className="grid gap-1 text-[11px] font-medium text-muted">
              Employee
              <select value={userId} onChange={(event) => setUserId(event.target.value)} className="h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink">
                {data.staff.map((person) => (
                  <option key={person.userId} value={person.userId}>{person.name}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-[11px] font-medium text-muted">
              From
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink" />
            </label>
            <label className="grid gap-1 text-[11px] font-medium text-muted">
              Through
              <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-10 rounded-lg border border-line bg-surface px-3 text-sm text-ink" />
            </label>
            <button type="submit" disabled={running} className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink px-4 text-sm font-semibold text-white disabled:opacity-60">
              {running ? <Spinner light /> : null}
              {running ? "Running…" : "Run report"}
            </button>
            <button
              type="button"
              disabled={exporting || !userId}
              onClick={() => {
                const person = data.staff.find((item) => item.userId === userId);
                setExporting(true);
                void exportTimePdf(person?.name ?? "Staff", data.from, data.to, data.report, data.today)
                  .catch(() => setError("The PDF could not be created."))
                  .finally(() => setExporting(false));
              }}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink disabled:opacity-60"
            >
              {exporting ? <Spinner /> : null}
              {exporting ? "Creating…" : "Export PDF"}
            </button>
          </form>
          <div className="mt-4">
            <DayTable days={spanDays(data.from, data.to, data.report, data.today, true)} now={now} today={data.today} userId={userId} onChanged={async () => { await reload(); }} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ClockFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-paper px-3 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

function Action({ label, onClick, disabled, primary }: { label: string; onClick: () => void; disabled: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={primary
        ? "inline-flex h-11 items-center gap-2 rounded-lg bg-deep px-4 text-sm font-semibold text-white disabled:opacity-70"
        : "inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink disabled:opacity-70"}
    >
      {disabled ? <Spinner light={primary} /> : null}
      {label}
    </button>
  );
}

function Spinner({ light = false }: { light?: boolean }) {
  return (
    <span
      className={`size-4 animate-spin rounded-full border-2 border-current border-r-transparent ${light ? "text-white" : "text-deep"}`}
      aria-hidden="true"
    />
  );
}
