/** Turns a visit into a calendar event, for the iPhone shortcut or as an .ics file. */
import { toDate, toTime, readyBy } from "./schedule.js";

export const niceTime = (t) => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};

/** The event starts when to be out front for the bus, so the title gives both times: that one, then the appointment's. */
export function eventFor(visit, bus, minutes = 60) {
  const visitStart = toDate(visit.date, visit.time);
  const ready = readyBy(bus, visit.date, visit.time);
  const clock = (t) => niceTime(t).slice(0, -3);
  return {
    code: visit.id,
    title: `${visit.patient ? `${visit.patient}: ` : ""}Out Front ${clock(toTime(ready))}, ${visit.doctorName} ${clock(visit.time)}`,
    start: ready,
    end: new Date(visitStart.getTime() + minutes * 60e3),
    alert: new Date(ready.getTime() - 60 * 60e3),
    location: visit.address,
    notes: [`Be out front for the bus by ${niceTime(toTime(ready))}.`, `Appointment at ${niceTime(visit.time)}.`, visit.specialty, visit.practice, visit.phone && `Office phone: ${visit.phone}`, `Visit code: ${visit.id}`].filter(Boolean).join("\n"),
  };
}

const fullDay = (ymd) => toDate(ymd).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const oneLine = (address) => address.replace(/\s*\n\s*/g, ", ");

/**
 * The email to the front desk, with every coming visit. It opens in the phone's mail app, to change or send from there.
 * Such an email can only be plain text, so what they have to act on comes first, under headings in capitals.
 *
 * visits: coming visits by date, each with `was`: what the front desk was last told ({ date, time, address, patient }), or null.
 * cancelled: visits they were told about that are now off, as { doctorName, was }.
 */
export function rideEmail(to, visits, cancelled = [], rider = "") {
  const renamed = (v) => (v.was.patient ?? (v.patient || "")) !== (v.patient || "");
  const same = (v) => v.was && v.was.date === v.date && v.was.time === v.time && v.was.address === v.address && !renamed(v);
  const fresh = visits.filter((v) => !v.was), changed = visits.filter((v) => v.was && !same(v)), rest = visits.filter(same);
  const at = (v) => `${fullDay(v.date)} at ${niceTime(v.time)}`;
  const where = (v) => [
    v.patient && `For: ${v.patient}`,
    `Doctor: ${v.doctorName} (${v.specialty})`, v.practice && `Practice: ${v.practice}`, `Address: ${oneLine(v.address)}`, v.phone && `Office phone: ${v.phone}`,
  ].filter(Boolean);
  const moved = (v) => [
    at(v) !== at(v.was) && `OLD TIME: ${at(v.was)}`, v.address !== v.was.address && `OLD ADDRESS: ${oneLine(v.was.address)}`,
    renamed(v) && v.was.patient && `OLD NAME: ${v.was.patient}`,
  ].filter(Boolean);
  const blocks = [
    ...fresh.map((v) => ["*** NEW RIDE ***", at(v), ...where(v)]),
    ...changed.map((v) => ["*** CHANGED RIDE ***", `NEW: ${at(v)}`, ...moved(v), ...where(v)]),
    ...cancelled.map((c) => ["*** CANCELLED, NO RIDE NEEDED ***", at(c.was), `Doctor: ${c.doctorName}`]),
    ...(rest.length && rest.length < visits.length + cancelled.length ? [["--- NO CHANGE TO THESE RIDES ---"]] : []),
    ...rest.map((v) => [at(v), ...where(v)]),
  ];
  const news = [[fresh, "NEW"], [changed, "CHANGED"], [cancelled.map((c) => c.was), "CANCELLED"]].filter(([list]) => list.length);
  const short = (v) => `${toDate(v.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${niceTime(v.time)}`;
  const subject = `Doctor rides${rider ? ` for ${rider}` : ""}${news.length ? `: ${news.map(([list, word]) => `${word} ${list.map(short).join(", ")}`).join("; ")}` : ""}`;
  const body = [
    "Hello,", news.length ? "Please update my rides to the doctor. This is the full list of my coming visits." : "This is the full list of my coming doctor visits. Nothing has changed.",
    ...blocks.map((lines) => lines.join("\r\n")), "Please let me know that the rides are set.", ["Thank you", rider].filter(Boolean).join("\r\n"),
  ].join("\r\n\r\n");
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const runShortcut = (name, data) =>
  `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${encodeURIComponent(JSON.stringify(data))}`;

/** Adds the event. If one with this visit's code is already there, the shortcut removes it first. Then it opens `email`, if given. */
export const setLink = (name, ev, email) => runShortcut(name, {
  action: "set", code: ev.code, title: ev.title, start: ev.start.toISOString(), end: ev.end.toISOString(), alert: ev.alert.toISOString(),
  location: ev.location, notes: ev.notes, ...(email && { email }),
});
/** Removes the event, then opens `email`, if given. */
export const removeLink = (name, code, email) => runShortcut(name, { action: "remove", code, ...(email && { email }) });

const LOG = "dr.calendar";
/**
 * What this phone has sent to its own calendar. It is not shared: each person's calendar is their own, so each phone
 * has to know which of its events are out of date or belong to a cancelled visit.
 */
export function createCalendarLog(storage) {
  const read = () => { try { return JSON.parse(storage.getItem(LOG)) || {}; } catch { return {}; } };
  const write = (all) => storage.setItem(LOG, JSON.stringify(all));
  const stamp = (v) => [v.date, v.time, v.address, ...(v.patient ? [v.patient] : [])].join("|");
  return {
    /** It was sent, but only this person can say that it arrived. */
    sent: (v) => write({ ...read(), [v.id]: { waiting: true, stamp: stamp(v), title: v.doctorName, date: v.date, time: v.time, address: v.address } }),
    confirm(id) { const all = read(); if (all[id]) { delete all[id].waiting; write(all); } },
    forget(id) { const all = read(); delete all[id]; write(all); },
    /** "none", "current", "old" when the visit changed after it was sent, or "waiting" for someone to say that it arrived. */
    state(v) { const e = read()[v.id]; return !e ? "none" : e.stamp !== stamp(v) ? "old" : e.waiting ? "waiting" : "current"; },
    /** What changed since it was sent, in words. */
    changed(v) {
      const e = read()[v.id] || {};
      return [e.date !== v.date && "day", e.time !== v.time && "time"].filter(Boolean).join(" and ") || (e.address === v.address ? "name" : "office");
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
