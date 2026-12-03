import { useEffect, useState } from "react";
import { loadTimeclock, punchClock, adjustPunch, removePunch, addPunch, saveDayMark, type TimePunch, type ClockMark } from "@/lib/timeclock.functions";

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

type DayNote = { kind: "closed" | "early" | "off" | "late"; title: string; close: string } | null;

function hourLabel(value: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return "";
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

function noteFrom(mark?: ClockMark): DayNote {
  if (!mark?.kind) return null;
  return { kind: mark.kind, title: mark.title, close: mark.close };
}

function noteLabel(note: DayNote) {
  if (!note) return "";
  if (note.kind === "closed") return note.title || "Office closed";
  if (note.kind === "off") return note.title || "Time off";
  if (note.kind === "late") return note.title || "Arriving late";
  const close = hourLabel(note.close);
  return close ? `${note.title || "Early close"} at ${close}` : note.title || "Early close";
}

function closeMinutes(note: DayNote) {
  const match = note?.kind === "early" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(note.close) : null;
  if (!match) return END_MIN;
  return Number(match[1]) * 60 + Number(match[2]);
}

function noteMap(marks: ClockMark[]) {
  return Object.fromEntries(marks.map((mark) => [mark.day, noteFrom(mark)]));
}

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

function summarize(punches: TimePunch[], now: number, day: string, today: string, note: DayNote = null) {
  const ordered = [...punches].sort((a, b) => a.at.localeCompare(b.at));
  const shifts: TimePunch[][] = [];
  for (const punch of ordered) {
    if (punch.kind === "start" || shifts.length === 0) shifts.push([punch]);
    else shifts[shifts.length - 1]?.push(punch);
  }
  let lunchMs = 0;
  let workedMs = 0;
  let gapMs = 0;
  let previousEnd = 0;
  let started = false;
  const pieces: string[] = [];
  for (const shift of shifts) {
    const start = shift.find((punch) => punch.kind === "start");
    const end = [...shift].reverse().find((punch) => punch.kind === "end");
    const lunchOut = shift.filter((punch) => punch.kind === "lunch_out");
    const lunchIn = shift.filter((punch) => punch.kind === "lunch_in");
    const startMs = start ? new Date(start.at).getTime() : 0;
    const endMs = end ? new Date(end.at).getTime() : 0;
    let shiftLunch = 0;
    lunchOut.forEach((punch, index) => {
      const back = lunchIn[index];
      if (!back) return;
      const from = Math.max(new Date(punch.at).getTime(), startMs);
      const to = Math.min(new Date(back.at).getTime(), endMs || now);
      if (to > from) shiftLunch += to - from;
    });
    lunchMs += shiftLunch;
    if (!start) continue;
    started = true;
    if (previousEnd && startMs > previousEnd) gapMs += startMs - previousEnd;
    const openLunch = lunchOut.length > lunchIn.length ? lunchOut[lunchOut.length - 1] : null;
    const stop = end ? endMs : openLunch ? new Date(openLunch.at).getTime() : now;
    const shiftWorked = Math.max(0, stop - startMs - shiftLunch);
    workedMs += shiftWorked;
    if (end) previousEnd = endMs;
    const lunchNote = shiftLunch ? `, minus ${minutesLabel(shiftLunch / 60000)} lunch` : "";
    pieces.push(`${clockTime(start.at)}–${end ? clockTime(end.at) : "now"} is ${minutesLabel(shiftWorked / 60000)}${lunchNote}`);
  }
  const start = ordered.find((punch) => punch.kind === "start");
  const end = [...ordered].reverse().find((punch) => punch.kind === "end");
  const lunchOut = ordered.filter((punch) => punch.kind === "lunch_out");
  const lunchIn = ordered.filter((punch) => punch.kind === "lunch_in");
  const last = ordered[ordered.length - 1];
  const open = last != null && last.kind !== "end";
  const worked = started ? workedMs / 60000 : null;
  const scheduled = isWeekday(day);
  const startMinute = start ? pacificMinutes(start.at) : null;
  const late = startMinute != null && scheduled && startMinute > START_MIN && startMinute <= END_MIN ? startMinute - START_MIN : 0;
  const endMinute = end && last?.kind === "end" ? pacificMinutes(end.at) : null;
  const endLimit = closeMinutes(note);
  const excused = note?.kind === "closed" || note?.kind === "off";
  const early = endMinute != null && scheduled && !excused && endMinute < endLimit && endMinute >= START_MIN ? endLimit - endMinute : 0;
  const overtime = worked == null ? 0 : scheduled ? Math.max(0, worked - SHIFT_MIN) : worked;
  const absent = scheduled && !start && day < today && !excused;
  const waiting = scheduled && !start && day === today && !excused;
  const status = note?.kind === "closed" && !start ? "Office closed" : note?.kind === "off" && !start ? "Time off" : absent ? "Absent" : waiting ? "Not in yet" : !start ? "Weekend" : last?.kind === "lunch_out" ? "At lunch" : open ? "On shift" : "Shift ended";
  let timing = "";
  if (started) {
    const bits = [pieces.join(". ")];
    if (gapMs >= 60000) bits.push(`${minutesLabel(gapMs / 60000)} between clock-out and the next start is not counted`);
    timing = `${bits.join(". ")}.`;
  }
  return {
    start,
    end,
    lunchOut,
    lunchIn,
    lunchMinutes: lunchOut.length ? (last?.kind === "lunch_out" ? (lunchMs + Math.max(0, now - new Date(last.at).getTime())) / 60000 : lunchMs / 60000) : null,
    worked,
    late,
    early,
    overtime,
    absent,
    status,
    shifts: pieces.length,
    timing,
    noteKind: note?.kind ?? "",
    noteLabel: noteLabel(note),
  };
}

function listed(items: string[]) {
  if (items.length <= 4) return items.join(". ");
  return `${items.slice(0, 4).join(". ")}. And ${items.length - 4} more days`;
}

function spoken(minutes: number) {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 1) return "less than a minute";
  if (rounded === 1) return "1 minute";
  if (rounded < 60) return `${rounded} minutes`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  const hourLabel = hours === 1 ? "1 hour" : `${hours} hours`;
  return rest ? `${hourLabel} and ${rest === 1 ? "1 minute" : `${rest} minutes`}` : hourLabel;
}

function punchInsights(days: { day: string; punches: TimePunch[] }[], now: number, today: string, dayNotes: Record<string, DayNote> = {}) {
  const late: string[] = [];
  const onTimeDays: string[] = [];
  const lateMeal: string[] = [];
  const missedMeal: string[] = [];
  const shortMeal: string[] = [];
  const secondMeal: string[] = [];
  const early: string[] = [];
  const overtime: string[] = [];
  const longDay: string[] = [];
  const unfinished: string[] = [];
  for (const item of days) {
    const row = summarize(item.punches, now, item.day, today, dayNotes[item.day] ?? null);
    if (!row.start || item.day > today) continue;
    const label = dayLabel(item.day);
    const startMinute = pacificMinutes(row.start.at);
    if (row.late) late.push(`${label} started at ${clockTime(row.start.at)}, ${spoken(row.late)} after 8:00 AM`);
    else if (isWeekday(item.day) && startMinute > START_MIN) late.push(`${label} started at ${clockTime(row.start.at)}`);
    else if (isWeekday(item.day)) onTimeDays.push(`${label} started at ${row.start ? clockTime(row.start.at) : "8:00 AM"}`);
    const startMs = new Date(row.start.at).getTime();
    const firstMeal = row.lunchOut[0];
    const endMs = row.end ? new Date(row.end.at).getTime() : item.day === today ? now : null;
    const span = endMs == null ? null : endMs - startMs;
    if (firstMeal) {
      const waited = (new Date(firstMeal.at).getTime() - startMs) / 60000;
      if (waited >= 5 * 60) lateMeal.push(`${label}: you started at ${clockTime(row.start.at)} and did not begin lunch until ${clockTime(firstMeal.at)}, which is ${spoken(waited)} later`);
    } else if (span != null && span > 6 * 60 * 60 * 1000) {
      missedMeal.push(`${label} ran ${spoken(span / 60000)} with no lunch`);
    }
    row.lunchOut.forEach((punch, index) => {
      const back = row.lunchIn[index];
      if (!back) {
        if (item.day < today) unfinished.push(`${label}: lunch out at ${clockTime(punch.at)}, and no lunch in`);
        return;
      }
      const minutes = (new Date(back.at).getTime() - new Date(punch.at).getTime()) / 60000;
      if (minutes >= 0 && minutes < 60) shortMeal.push(`${label} was ${spoken(minutes)}, from ${clockTime(punch.at)} to ${clockTime(back.at)}`);
    });
    if ((row.worked ?? 0) > 10 * 60 && row.lunchOut.length < 2) secondMeal.push(`${label} was ${spoken(row.worked ?? 0)} with only one lunch`);
    if (row.early) {
      const limit = closeMinutes(dayNotes[item.day] ?? null);
      const until = limit === END_MIN ? "5:00 PM" : hourLabel(`${String(Math.floor(limit / 60)).padStart(2, "0")}:${String(limit % 60).padStart(2, "0")}`);
      early.push(`${label} ended at ${row.end ? clockTime(row.end.at) : "—"}, ${spoken(row.early)} before ${until}`);
    }
    if (row.overtime > 0) overtime.push(`${label} was ${spoken(row.overtime)} past an 8-hour day`);
    if ((row.worked ?? 0) > 12 * 60) longDay.push(`${label} was ${spoken(row.worked ?? 0)}`);
    if (item.day < today && !row.end) unfinished.push(`${label}: started at ${clockTime(row.start.at)} and never punched out`);
  }
  const notes: { watch: boolean; title: string; detail: string }[] = [];
  if (late.length) notes.push({ watch: true, title: "You started late", detail: `Weekdays start at 8:00 AM. ${listed(late)}.` });
  else if (onTimeDays.length) notes.push({ watch: false, title: "You started on time", detail: `Weekdays start at 8:00 AM. ${listed(onTimeDays)}.` });
  if (lateMeal.length) notes.push({ watch: true, title: "Lunch started too late", detail: `Lunch has to begin before you have worked 5 hours. If you start at 8:00 AM, that means before 1:00 PM. ${listed(lateMeal)}.` });
  if (missedMeal.length) notes.push({ watch: true, title: "A long day had no lunch", detail: `A day longer than 6 hours needs a lunch, and that lunch has to start before 5 hours of work. ${listed(missedMeal)}.` });
  if (shortMeal.length) notes.push({ watch: true, title: "Lunch was shorter than 1 hour", detail: `The office lunch is 1 hour. ${listed(shortMeal)}.` });
  if (secondMeal.length) notes.push({ watch: true, title: "A very long day had only one lunch", detail: `After 10 hours, a second lunch is expected. ${listed(secondMeal)}.` });
  if (early.length) notes.push({ watch: true, title: "You left before the office closed", detail: `Weekdays run to 5:00 PM unless the calendar closes earlier. ${listed(early)}.` });
  if (overtime.length) notes.push({ watch: false, title: "You worked past 8 hours", detail: listed(overtime) + "." });
  if (longDay.length) notes.push({ watch: true, title: "A day went past 12 hours", detail: listed(longDay) + "." });
  if (unfinished.length) notes.push({ watch: true, title: "A punch looks unfinished", detail: `Ask an operations manager to correct it if the time is wrong. ${listed(unfinished)}.` });
  if (!notes.length) notes.push({ watch: false, title: "Nothing to review yet", detail: "Punches from the last 14 days will show up here." });
  return notes;
}

function mealCue(start: string | undefined, lunchOut: number, now: number) {
  if (!start || lunchOut > 0) return "";
  const startMs = new Date(start).getTime();
  const elapsed = now - startMs;
  const due = clockTime(new Date(startMs + 5 * 60 * 60 * 1000).toISOString());
  if (elapsed >= 5 * 60 * 60 * 1000) return `Lunch should have started by ${due}. That is 5 hours after you clocked in. Punch Lunch out now if you are still working. The lunch is 1 hour.`;
  if (elapsed >= 4 * 60 * 60 * 1000) return `Punch Lunch out before ${due}. That is 5 hours after you started, which is the latest lunch can begin. The lunch is 1 hour.`;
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

async function exportTimePdf(name: string, from: string, to: string, punches: TimePunch[], today: string, notes: Record<string, DayNote> = {}) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.12, 0.13);
  const muted = rgb(0.38, 0.38, 0.42);
  const crimson = rgb(0.59, 0, 0.18);
  const white = rgb(1, 1, 1);
  const days = spanDays(from, to, punches, today, true).slice().reverse();
  const totals = tally(days, Date.now(), today, notes);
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
    totals.closed ? `Office closed ${totals.closed}` : "",
    totals.off ? `Time off ${totals.off}` : "",
    totals.earlyClose ? `Early close ${totals.earlyClose}` : "",
  ].filter(Boolean);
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
    const row = summarize(item.punches, now, item.day, today, notes[item.day] ?? null);
    const mark = row.noteLabel;
    const cells = [
      dayLabel(item.day),
      row.start ? clockTime(row.start.at) : row.absent ? "Absent" : mark || "—",
      row.lunchOut.map((punch) => clockTime(punch.at)).join(", ") || "—",
      row.lunchIn.map((punch) => clockTime(punch.at)).join(", ") || "—",
      row.end ? clockTime(row.end.at) : "—",
      row.late ? minutesLabel(row.late) : "—",
      row.overtime ? minutesLabel(row.overtime) : "—",
      minutesLabel(row.worked),
    ];
    cells.forEach((cell, index) => page.drawText(pdfText(cell).slice(0, 28), { x: cols[index], y, size: 9, font, color: ink }));
    if (mark && row.start) {
      y -= 11;
      page.drawText(pdfText(mark).slice(0, 70), { x: 48, y, size: 8, font, color: muted });
    }
    y -= 18;
  }
  if (y < 64) nextPage();
  page.drawText("Late is a weekday start after 8:00 AM. A day can also show an office closure, early close, or approved time off from the staff calendar.", {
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

function tally(days: { day: string; punches: TimePunch[] }[], now: number, today: string, notes: Record<string, DayNote> = {}) {
  return days.reduce(
    (sum, item) => {
      const row = summarize(item.punches, now, item.day, today, notes[item.day] ?? null);
      return {
        worked: sum.worked + (row.worked ?? 0),
        late: sum.late + row.late,
        lateDays: sum.lateDays + (row.late > 0 ? 1 : 0),
        early: sum.early + row.early,
        overtime: sum.overtime + row.overtime,
        absent: sum.absent + (row.absent ? 1 : 0),
        closed: sum.closed + (row.noteKind === "closed" ? 1 : 0),
        off: sum.off + (row.noteKind === "off" ? 1 : 0),
        earlyClose: sum.earlyClose + (row.noteKind === "early" ? 1 : 0),
      };
    },
    { worked: 0, late: 0, lateDays: 0, early: 0, overtime: 0, absent: 0, closed: 0, off: 0, earlyClose: 0 },
  );
}

function DayTable({
  days,
  now,
  today,
  userId = "",
  onChanged,
  marks = [],
}: {
  days: { day: string; punches: TimePunch[] }[];
  now: number;
  today: string;
  userId?: string;
  onChanged?: () => Promise<void>;
  marks?: ClockMark[];
}) {
  if (!days.length) return <p className="text-sm text-muted">No days in this range.</p>;
  const notes = noteMap(marks);
  const byDay = Object.fromEntries(marks.map((mark) => [mark.day, mark]));
  const totals = tally(days, now, today, notes);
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
              const row = summarize(punches, now, day, today, notes[day] ?? null);
              return (
                <tr key={day} className="border-t border-line align-top">
                  <td className="px-3 py-2 font-medium text-ink">
                    <p>{dayLabel(day)}</p>
                    {row.noteLabel ? <p className="mt-1 text-xs font-medium text-deep">{row.noteLabel}</p> : null}
                    {editable && onChanged ? <DayOverride key={`${day}-${byDay[day]?.override ?? "calendar"}-${byDay[day]?.close ?? ""}`} userId={userId} day={day} mark={byDay[day]} onChanged={onChanged} /> : null}
                  </td>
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

function DayOverride({ userId, day, mark, onChanged }: { userId: string; day: string; mark?: ClockMark; onChanged: () => Promise<void> }) {
  const [kind, setKind] = useState(mark?.override || "");
  const [close, setClose] = useState(mark?.close || "13:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      <select
        value={kind}
        onChange={(event) => {
          const next = event.target.value;
          setKind(next);
          if (!next) {
            setBusy(true);
            setError("");
            void saveDayMark({ data: { userId, day, kind: "" } })
              .then(async (result) => {
                if (!result.ok) setError(result.error);
                else await onChanged();
              })
              .catch(() => setError("Not saved"))
              .finally(() => setBusy(false));
          }
        }}
        className="h-8 rounded-md border border-line bg-surface px-1 text-xs text-ink"
      >
        <option value="">Calendar</option>
        <option value="closed">Office closed</option>
        <option value="early">Early close</option>
        <option value="off">Time off</option>
        <option value="clear">Ignore calendar</option>
      </select>
      {kind === "early" ? <input type="time" value={close} onChange={(event) => setClose(event.target.value)} className="h-8 rounded-md border border-line bg-surface px-1 text-xs text-ink" /> : null}
      {kind && kind !== mark?.override ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError("");
            void saveDayMark({ data: { userId, day, kind, close } })
              .then(async (result) => {
                if (!result.ok) setError(result.error);
                else await onChanged();
              })
              .catch(() => setError("Not saved"))
              .finally(() => setBusy(false));
          }}
          className="text-xs font-semibold text-ink"
        >
          Save
        </button>
      ) : null}
      {error ? <span className="text-xs text-deep">{error}</span> : null}
    </span>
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
  const summary = summarize(active.punches, now, active.day, data.today, noteFrom((data.marks ?? []).find((mark) => mark.day === data.today)));
  const last = active.punches[active.punches.length - 1];
  const shiftOpen = last != null && last.kind !== "end";
  const canLunch = data.canPunch && shiftOpen && last.kind !== "lunch_out";
  const canEnd = data.canPunch && shiftOpen && last.kind !== "lunch_out";
  const canReturn = data.canPunch && last?.kind === "lunch_out";
  const dayClosed = todayPunches.some((punch) => punch.kind === "end");
  const canStart = data.canPunch && !shiftOpen && !dayClosed;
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
            {summary.late ? ` · ${minutesLabel(summary.late)} late` : summary.start && isWeekday(active.day) && pacificMinutes(summary.start.at) <= START_MIN ? " · On time" : summary.start && isWeekday(active.day) ? " · After 8:00 AM" : ""}
            {summary.early ? ` · left ${minutesLabel(summary.early)} early` : ""}
            {summary.overtime ? ` · ${minutesLabel(summary.overtime)} overtime` : ""}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-5">
            <ClockFact label={summary.shifts > 1 ? "First in" : "Start"} value={summary.start ? clockTime(summary.start.at) : "—"} />
            <ClockFact label="Lunch out" value={summary.lunchOut.length ? summary.lunchOut.map((punch) => clockTime(punch.at)).join(", ") : "—"} />
            <ClockFact label="Lunch in" value={summary.lunchIn.length ? summary.lunchIn.map((punch) => clockTime(punch.at)).join(", ") : "—"} />
            <ClockFact label={summary.shifts > 1 ? "Last out" : "End"} value={summary.end ? clockTime(summary.end.at) : "—"} />
            <ClockFact label="Worked" value={minutesLabel(summary.worked)} />
          </div>
          {summary.timing ? <p className="mt-3 text-sm text-ink-soft">{summary.timing}</p> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {canStart ? <Action label={busy ? "Saving…" : "Start shift"} disabled={busy} onClick={() => void punch("start")} primary /> : null}
            {canLunch ? <Action label={busy ? "Saving…" : "Lunch out"} disabled={busy} onClick={() => lunchOuts.length ? setAskLunch(true) : void punch("lunch_out")} /> : null}
            {canReturn ? <Action label={busy ? "Saving…" : "Lunch in"} disabled={busy} onClick={() => void punch("lunch_in")} primary /> : null}
            {canEnd ? <Action label={busy ? "Saving…" : "End shift"} disabled={busy} onClick={() => void punch("end")} /> : null}
          </div>
          {dayClosed && !shiftOpen ? <p className="mt-3 text-sm text-ink">You already clocked out for the day. Another shift cannot be started.</p> : null}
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
        <h2 className="text-sm font-semibold text-ink">Insight</h2>
        <ul className="mt-3 grid gap-2">
          {punchInsights(mine, now, data.today, noteMap(data.marks ?? [])).map((note) => (
            <li key={note.title} className="rounded-lg bg-paper px-3 py-3">
              <p className={`text-sm font-semibold ${note.watch ? "text-deep" : "text-ink"}`}>{note.title}</p>
              <p className="mt-1 text-sm text-ink-soft">{note.detail}</p>
            </li>
          ))}
        </ul>
      </section>
      ) : null}

      {data.canPunch ? (
      <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
        <h2 className="text-sm font-semibold text-ink">My days</h2>
        <p className="mt-1 text-sm text-muted">Late means a weekday start after 8:00 AM. A red out time is before the office closes. Holidays, early closes, and approved time off come from the staff calendar.</p>
        <div className="mt-3">
          <DayTable days={mine} now={now} today={data.today} marks={data.marks ?? []} />
        </div>
      </section>
      ) : null}

      {data.canReport ? (
        <section className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <h2 className="text-sm font-semibold text-ink">Staff report</h2>
          <p className="mt-1 text-sm text-muted">Pick a from and through date. Saturday and Sunday are included. Calendar marks can be overridden on a day.</p>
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
                void exportTimePdf(person?.name ?? "Staff", data.from, data.to, data.report, data.today, noteMap(data.reportMarks ?? []))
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
            <DayTable days={spanDays(data.from, data.to, data.report, data.today, true)} now={now} today={data.today} userId={userId} marks={data.reportMarks ?? []} onChanged={async () => { await reload(); }} />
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
