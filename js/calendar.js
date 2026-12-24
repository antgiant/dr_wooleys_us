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

export function eventFor(visit, bus, minutes = 60) {
  const start = toDate(visit.date, visit.time);
  const ready = readyBy(bus, visit.date, visit.time);
  return {
    code: visit.id,
    title: `${visit.doctorName} (${visit.specialty})`,
    start,
    end: new Date(start.getTime() + minutes * 60e3),
    alert: new Date(ready.getTime() - 60 * 60e3),
    location: visit.address,
    notes: [visit.practice, `Be downstairs for the bus by ${niceTime(toTime(ready))}.`, visit.phone && `Office phone: ${visit.phone}`, `Visit code: ${visit.id}`].filter(Boolean).join("\n"),
  };
}

/** The email that asks the front desk for a ride. It opens in the phone's mail app, to change or send from there. */
export function rideEmail(to, visit, { rider = "", changed = false } = {}) {
  const day = toDate(visit.date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const subject = `${changed ? "Changed doctor ride" : "Doctor ride"}: ${day} at ${niceTime(visit.time)}`;
  const body = [
    "Hello,", "",
    changed ? "My doctor visit has changed. Please replace my earlier ride with this one:" : "Please reserve a ride to my doctor visit:", "",
    rider ? `Name: ${rider}` : null, `Day: ${day}`, `Appointment time: ${niceTime(visit.time)}`, `Doctor: ${visit.doctorName} (${visit.specialty})`,
    visit.practice ? `Practice: ${visit.practice}` : null, `Address: ${visit.address.replace(/\s*\n\s*/g, ", ")}`, visit.phone ? `Office phone: ${visit.phone}` : null, "",
    "Please let me know that the ride is set.", "", "Thank you", rider || null,
  ].filter((line) => line !== null).join("\r\n");
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const runShortcut = (name, data) =>
  `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${encodeURIComponent(JSON.stringify(data))}`;

/** Adds the event. If one with this visit's code is already there, the shortcut removes it first. Then it opens `email`, if given. */
export const setLink = (name, ev, email) => runShortcut(name, {
  action: "set", code: ev.code, title: ev.title, start: isoLocal(ev.start), end: isoLocal(ev.end), alert: isoLocal(ev.alert),
  location: ev.location, notes: ev.notes, ...(email && { email }),
});
export const removeLink = (name, code) => runShortcut(name, { action: "remove", code });

const LOG = "dr.calendar";
/**
 * What this phone has sent to its own calendar. It is not shared: each person's calendar is their own, so each phone
 * has to know which of its events are out of date or belong to a cancelled visit.
 */
export function createCalendarLog(storage) {
  const read = () => { try { return JSON.parse(storage.getItem(LOG)) || {}; } catch { return {}; } };
  const write = (all) => storage.setItem(LOG, JSON.stringify(all));
  const stamp = (v) => [v.date, v.time, v.address].join("|");
  return {
    sent: (v) => write({ ...read(), [v.id]: { stamp: stamp(v), title: v.doctorName, date: v.date, time: v.time } }),
    forget(id) { const all = read(); delete all[id]; write(all); },
    /** "none", "current", or "old" when the visit changed after it was sent. */
    state(v) { const e = read()[v.id]; return !e ? "none" : e.stamp === stamp(v) ? "current" : "old"; },
    /** What changed since it was sent, in words. */
    changed(v) {
      const e = read()[v.id] || {};
      return [e.date !== v.date && "day", e.time !== v.time && "time"].filter(Boolean).join(" and ") || "office";
    },
    /** Upcoming events on this phone whose visit was cancelled, here or on the other phone. */
    leftovers: (exists, now = new Date()) => Object.entries(read())
      .filter(([id, e]) => !exists(id) && toDate(e.date, e.time) > now).map(([id, e]) => ({ id, ...e })),
  };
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
