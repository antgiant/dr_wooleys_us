/** Turns a visit into a calendar event, for the iPhone shortcut or as an .ics file. */
import { phoneText } from "./phone.js";
import { toDate, toTime, toYmd, readyBy } from "./schedule.js";

export const niceTime = (t) => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};

/** The first line of the address of an office, and of a visit there, when the doctor or nurse comes to the person's own home. */
export const AT_HOME = "At Home";
export const atHome = (x) => x.address?.split("\n")[0] === AT_HOME;
/** The town in an address that ends like "Town, FL 32700", or "". */
export const townOf = (x) => x.address?.match(/(?:^|[\n,])\s*([A-Za-z][A-Za-z .'-]*?),?\s+(?:FL|Florida)\.?(?:\s+\d{5}(?:-\d{4})?)?\s*$/i)?.[1].trim() || "";
/** An address without that line. */
export const streetOf = (x) => (atHome(x) ? x.address.slice(AT_HOME.length).trim() : x.address);
/**
 * What visit.ride holds when the facility agreed to take a visit outside the bus schedule: only good for this day, time and
 * place. The app no longer asks about it, but visits saved with it keep their out front time.
 */
export const rideKey = (v) => `${v.date}|${v.time}|${v.address}`;
export const hasRide = (v) => !v.special || v.ride === rideKey(v);
/** True when the bus and the front desk have no part in a visit: it is at home, or alternate transportation is arranged. */
export const noBus = (v) => atHome(v) || !!v.alternate;
/** When to be out front, or null when no bus is needed or known to come. */
export const outFront = (v, bus) => (bus.id !== "none" && !noBus(v) && hasRide(v) ? readyBy(bus, v.date, v.time) : null);

/**
 * The event starts when to be out front for the bus, so the title gives both times: that one, then the appointment's.
 * With no such time it starts at the appointment. The reason for the visit, if there is one, comes before the times, to say first why they are going.
 */
export function eventFor(visit, bus, minutes = 60) {
  const visitStart = toDate(visit.date, visit.time);
  const front = outFront(visit, bus);
  const ready = front || visitStart;
  const clock = (t) => niceTime(t).slice(0, -3);
  return {
    code: visit.id,
    title: `${visit.patient ? `${visit.patient}: ` : ""}${visit.reason ? `${visit.reason}, ` : ""}${front ? `Out Front ${clock(toTime(front))}, ` : atHome(visit) ? "At Home, " : ""}${visit.doctorName} ${clock(visit.time)}`,
    start: ready,
    end: new Date(visitStart.getTime() + minutes * 60e3),
    alert: new Date(ready.getTime() - 60 * 60e3),
    location: streetOf(visit) || AT_HOME,
    notes: [front && `Be out front for the bus by ${niceTime(toTime(front))}.`, `Appointment at ${niceTime(visit.time)}.`, visit.specialty, visit.practice, visit.phone && `Office phone: ${phoneText(visit.phone)}`, `Visit code: ${visit.id}`].filter(Boolean).join("\n"),
  };
}

const fullDay = (ymd) => toDate(ymd).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const oneLine = (address) => address.replace(/\s*\n\s*/g, ", ");

/** The last day the front desk hears about: two months ahead, or the end of that month when it is shorter. */
export function lastDeskDay(now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth() + 3, 0, 12);
  const day = new Date(now.getFullYear(), now.getMonth() + 2, now.getDate(), 12);
  return toYmd(day < end ? day : end);
}
/** The first day on which a visit's day is within those two months. */
export function firstDeskDay(ymd) {
  const day = toDate(ymd);
  day.setDate(day.getDate() - 63);
  while (lastDeskDay(day) < ymd) day.setDate(day.getDate() + 1);
  return toYmd(day);
}

/**
 * The email to the front desk, with every visit in the next two months for everyone in order of date. It opens in the mail app and can only be plain text. What is new since they were last
 * told has a heading of its own right above it, and so does a visit that the regular bus cannot make.
 * A later one is there only if it was moved from a day on which they still expect it. until: the last day of those two months.
 * Who a visit is for is not a change for them, so it never gives a heading.
 * visit.was and cancelled[].was: what they were last told, { date, time, address, patient, special }; no `was` for a new visit.
 */
export function rideEmail(to, visits, cancelled = [], rider = "", until = "") {
  const same = (v) => v.was && v.was.date === v.date && v.was.time === v.time && v.was.address === v.address && !v.was.special === !v.special;
  const at = (v) => `${fullDay(v.date)} at ${niceTime(v.time)}`;
  const was = (now, before) => (before && before !== now ? ` (was ${before})` : "");
  const headingOf = (v) => (same(v) ? "" : !hasRide(v) ? "TRANSPORTATION NEEDED" : v.was ? "CHANGED" : "NEW");
  const linesOf = (v) => [
    `${at(v)}${was(at(v), v.was && at(v.was))}`,
    `${v.patient ? `${v.patient}: ` : ""}${v.doctorName} (${v.specialty})`,
    v.practice,
    `${oneLine(v.address)}${was(oneLine(v.address), v.was && oneLine(v.was.address))}`,
    v.phone && `Office phone: ${phoneText(v.phone)}`,
    v.special && (hasRide(v) ? "Special bus ride, already confirmed." : same(v) ? "This is outside the regular bus schedule." : "This couldn't be scheduled at a different time. Are you able to accommodate it?"),
    v.special && v.was && !v.was.special && "The regular ride for this visit is no longer needed.",
  ];
  const items = [
    ...visits.map((v) => ({ date: v.date, time: v.time, heading: headingOf(v), lines: linesOf(v) })),
    ...cancelled.map(({ was: w, doctorName }) => ({ date: w.date, time: w.time, heading: "CANCELLED", lines: [at(w), `${w.patient ? `${w.patient}: ` : ""}${doctorName}`, "No ride is needed."] })),
  ].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const short = (v) => `${toDate(v.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${niceTime(v.time)}`;
  const news = ["NEW", "CHANGED", "TRANSPORTATION NEEDED", "CANCELLED"].map((word) => [word, items.filter((x) => x.heading === word)]).filter(([, list]) => list.length);
  const subject = `Doctor rides${rider ? ` for ${rider}` : ""}${news.length ? `: ${news.map(([word, list]) => `${word} ${list.map(short).join(", ")}`).join("; ")}` : ""}`;
  const body = [
    "Hello,",
    !news.length ? "These are all of our doctor visits in the next two months that need a ride. Nothing has changed."
      : `These are all of our doctor visits in the next two months that need a ride, in order of date.${until && items.some((x) => x.date > until) ? " A later visit is listed only because it changed after we told you about it." : ""}${items.some((x) => !x.heading) ? " The ones with no heading have not changed." : ""}`,
    ...items.map(({ heading, lines }) => [heading && `*** ${heading} ***`, ...lines].filter(Boolean).join("\r\n")),
    "Please let me know that the rides are set.", ["Thank you", rider].filter(Boolean).join("\r\n"),
  ].join("\r\n\r\n");
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Opens Messages with where and when a visit is, for whoever is driving. The person picks who gets it and taps Send. */
export const addressText = (v) => `sms:?&body=${encodeURIComponent([
  `${v.patient ? `${v.patient}'s a` : "A"}ppointment: ${toDate(v.date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} at ${niceTime(v.time)}`,
  v.doctorName, v.practice, streetOf(v),
].filter(Boolean).join("\n"))}`;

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
  const stamp = (v) => [v.date, v.time, v.address, ...(v.patient ? [v.patient] : []), ...(v.reason ? [`for ${v.reason}`] : []), ...(v.special || v.alternate ? ["special"] : []), ...(v.special && !v.alternate && hasRide(v) ? ["ride"] : [])].join("|");
  return {
    /** arrived: false when this person says that it is not there. */
    sent: (v, arrived = true) => write({ ...read(), [v.id]: { ...(!arrived && { waiting: true }), stamp: stamp(v), title: v.doctorName, date: v.date, time: v.time, address: v.address, patient: v.patient || "", reason: v.reason || "" } }),
    confirm(id) { const all = read(); if (all[id]) { delete all[id].waiting; write(all); } },
    forget(id) { const all = read(); delete all[id]; write(all); },
    /** "none", "current", "old" when the visit changed after it was sent, or "undone" when this person says it is not there. */
    state(v) { const e = read()[v.id]; return !e ? "none" : e.stamp !== stamp(v) ? "old" : e.waiting ? "undone" : "current"; },
    /** What changed since it was sent, in words. */
    changed(v) {
      const e = read()[v.id] || {};
      return [e.date !== v.date && "day", e.time !== v.time && "time"].filter(Boolean).join(" and ") || (e.address !== v.address ? "office" : (e.patient ?? (v.patient || "")) === (v.patient || "") ? ((e.reason || "") === (v.reason || "") ? "bus ride" : "reason") : "name");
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
