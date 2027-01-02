/**
 * Bus schedules for medical appointments and the rules for using them.
 *
 * A schedule belongs to one place and is a record people edit in the app:
 *   { id, kind: "schedule", name, notice: hours, wait: minutes, versions: [{ from: "YYYY-MM-DD", rides: [...] }] }
 * versions are in date order. A new version takes over on its `from` date, so hours can be entered ahead of time. One with
 * an `until` date is special hours: after that day the hours before it come back. It may have no rides, for a closed week.
 * A ride is { days: [0-6], first: "HH:MM", last: "HH:MM", areas: [names] }: the earliest and latest appointment times.
 */

/**
 * From January 1, 2027 the last appointment is earlier. The place has said 2:00 and 2:30, but not which towns get which,
 * so until it does nobody is offered a time after 2:00.
 */
const NEW_YEAR = { from: "2027-01-01", last: "14:00" };
const NEW_YEAR_ADDED = Date.UTC(2026, 11, 24, 17, 30); // a schedule edited after this already has the new hours, or had them taken out
const addNewYear = (s) => {
  const now = s.versions.findLast((v) => !v.until);
  if (!now || now.from >= NEW_YEAR.from) return s;
  const next = { from: NEW_YEAR.from, rides: now.rides.map((r) => ({ ...r, last: r.last > NEW_YEAR.last ? NEW_YEAR.last : r.last })) };
  return { ...s, versions: [...s.versions, next].sort((a, b) => a.from.localeCompare(b.from)) };
};
/** A copy of the built-in schedule that someone edited before the new hours were known gets them too. */
export const withNewYear = (s) => (s.id === DEFAULT_SCHEDULE.id && s.updatedAt < NEW_YEAR_ADDED ? addNewYear(s) : s);

/** What the app starts with, until someone edits it in Settings. */
export const DEFAULT_SCHEDULE = addNewYear({
  id: "schedule-default",
  kind: "schedule",
  name: "Cascade Heights",
  notice: 24, // hours of notice a doctor ride needs
  wait: 60, // minutes to be waiting before the appointment
  versions: [{
    from: "2026-07-30",
    rides: [
      { days: [1], first: "09:00", last: "15:00", areas: ["Longwood", "Altamonte Springs"] },
      { days: [1], first: "09:00", last: "14:30", areas: ["Sanford", "Lake Mary", "Winter Springs", "Tuskawilla / Red Bug"] },
      { days: [1], first: "09:00", last: "14:00", areas: ["Oviedo"] },
      { days: [3], first: "09:00", last: "15:00", areas: ["Longwood", "Altamonte Springs"] },
      { days: [3], first: "09:00", last: "14:30", areas: ["Winter Park", "Maitland", "Lake Mary", "Orlando"] },
      { days: [4], first: "09:00", last: "15:00", areas: ["Longwood", "Altamonte Springs"] },
      { days: [4], first: "09:00", last: "14:30", areas: ["Winter Park", "Maitland", "Apopka", "Orlando"] },
    ],
  }],
});

/** For someone whose home has no bus: every day and time is theirs to choose, and there is no front desk to tell. */
export const NO_BUS = { id: "none", kind: "schedule", name: "No Bus", notice: 0, wait: 0, versions: [{ from: "2000-01-01", rides: [] }] };

export const STEP_MINUTES = 15;
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const two = (n) => String(n).padStart(2, "0");
export const minToTime = (m) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;

/** Dates are "YYYY-MM-DD" and times "HH:MM", always local time on the device. */
export const toDate = (ymd, time = "12:00") => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)));
};
export const toYmd = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export const toTime = (date) => `${two(date.getHours())}:${two(date.getMinutes())}`;

/** The version in force on a day. Days before the first version use the first one. */
export const versionOn = (bus, ymd) => bus.versions.findLast((v) => v.from <= ymd && (!v.until || v.until >= ymd)) || bus.versions[0];
export const areasOf = (bus) => [...new Set(bus.versions.flatMap((v) => v.rides.flatMap((r) => r.areas)))].sort();
export const ridesFor = (version, area) => version.rides.filter((r) => r.areas.includes(area));

/** Appointment times ("HH:MM") the bus can make on a day, leaving out anything inside the notice period. */
export function timesOn(bus, ymd, area, now = new Date()) {
  const weekday = toDate(ymd).getDay();
  const earliest = now.getTime() + bus.notice * 3600e3;
  const out = new Set();
  for (const r of ridesFor(versionOn(bus, ymd), area)) {
    if (!r.days.includes(weekday)) continue;
    for (let m = toMin(r.first); m <= toMin(r.last); m += STEP_MINUTES) {
      const t = minToTime(m);
      if (toDate(ymd, t).getTime() >= earliest) out.add(t);
    }
  }
  return [...out].sort();
}

/** True if a day and time is within the bus hours for an area, whatever the notice. */
export const fitsBus = (bus, ymd, time, area) =>
  ridesFor(versionOn(bus, ymd), area).some((r) => r.days.includes(toDate(ymd).getDay()) && r.first <= time && time <= r.last);

/** First day in the next two months with a time available. */
export function firstRideDay(bus, area, now = new Date()) {
  for (let i = 0; i < 62; i++) {
    const ymd = toYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 12));
    if (timesOn(bus, ymd, area, now).length) return ymd;
  }
  return null;
}

export function readyBy(bus, ymd, time) {
  return new Date(toDate(ymd, time).getTime() - bus.wait * 60e3);
}

/**
 * The area named in an address. The city comes after the street, so the last name mentioned wins
 * ("100 Lake Mary Blvd, Sanford" is Sanford).
 */
export function areaFromAddress(areas, address) {
  const text = address.toLowerCase();
  let best = "";
  let at = -1;
  for (const area of areas) {
    for (const part of area.toLowerCase().split(" / ")) {
      const i = text.lastIndexOf(part);
      if (i > at) { at = i; best = area; }
    }
  }
  return best;
}

/** Holidays when the bus or the office may be closed. The printed schedule does not say, so the app only warns. */
export function holidayOn(ymd) {
  const d = toDate(ymd);
  const m = d.getMonth() + 1, day = d.getDate(), wd = d.getDay();
  const nth = Math.ceil(day / 7);
  if (m === 1 && day === 1) return "New Year's Day";
  if (m === 1 && wd === 1 && nth === 3) return "Martin Luther King Jr. Day";
  if (m === 5 && wd === 1 && day > 24) return "Memorial Day";
  if (m === 7 && day === 4) return "Independence Day";
  if (m === 9 && wd === 1 && nth === 1) return "Labor Day";
  if (m === 11 && wd === 4 && nth === 4) return "Thanksgiving";
  if (m === 12 && day === 24) return "Christmas Eve";
  if (m === 12 && day === 25) return "Christmas Day";
  if (m === 12 && day === 31) return "New Year's Eve";
  return "";
}
