/** Turns a visit into a calendar event, for the iPhone shortcut or as an .ics file. */
import { toDate, toTime, readyBy } from "./schedule.js";

export const niceTime = (t) => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};

const two = (n) => String(n).padStart(2, "0");
/** ISO 8601 with the device's offset for that date, so daylight saving cannot shift it. */
export function isoLocal(d) {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:00` +
    `${off < 0 ? "-" : "+"}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}

export function eventFor(visit, minutes = 60) {
  const start = toDate(visit.date, visit.time);
  const ready = readyBy(visit.date, visit.time);
  return {
    title: `${visit.doctorName} (${visit.specialty})`,
    start,
    end: new Date(start.getTime() + minutes * 60e3),
    alert: new Date(ready.getTime() - 60 * 60e3),
    location: visit.address,
    notes: [`Be downstairs for the bus by ${niceTime(toTime(ready))}.`, visit.phone && `Office phone: ${visit.phone}`].filter(Boolean).join("\n"),
  };
}

export function shortcutLink(name, ev) {
  const text = JSON.stringify({
    title: ev.title, start: isoLocal(ev.start), end: isoLocal(ev.end), alert: isoLocal(ev.alert), location: ev.location, notes: ev.notes,
  });
  return `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${encodeURIComponent(text)}`;
}

const utc = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
/** iCalendar lines may be at most 75 bytes; longer ones continue on a line that starts with a space. */
function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 73) { out.push(cur); cur = " "; size = 1; }
    cur += ch; size += n;
  }
  return [...out, cur].join("\r\n");
}

export function icsFor(visit, ev, now = new Date()) {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Doctor Visits//EN", "BEGIN:VEVENT",
    `UID:${visit.id}@dr.wooleys.us`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(ev.start)}`, `DTEND:${utc(ev.end)}`,
    `SUMMARY:${esc(ev.title)}`, `LOCATION:${esc(ev.location)}`, `DESCRIPTION:${esc(ev.notes)}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(ev.title)}`, `TRIGGER;VALUE=DATE-TIME:${utc(ev.alert)}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
