/**
 * The medical transportation schedule and the rules for using it.
 * Source: "Scheduled Transportation", effective 7/30/2026.
 * When a new schedule comes out, change EFFECTIVE and RIDES here. Nothing else needs to change.
 */
export const EFFECTIVE = "2026-07-30";

/** day: 0 = Sunday ... 6 = Saturday. first/last: earliest and latest appointment time. */
export const RIDES = [
  { day: 1, first: "09:00", last: "15:00", areas: ["Longwood", "Altamonte Springs"] },
  { day: 1, first: "09:00", last: "14:30", areas: ["Sanford", "Lake Mary", "Winter Springs", "Tuskawilla / Red Bug"] },
  { day: 1, first: "09:00", last: "14:00", areas: ["Oviedo"] },
  { day: 3, first: "09:00", last: "15:00", areas: ["Longwood", "Altamonte Springs"] },
  { day: 3, first: "09:00", last: "14:30", areas: ["Winter Park", "Maitland", "Lake Mary", "Orlando"] },
  { day: 4, first: "09:00", last: "15:00", areas: ["Longwood", "Altamonte Springs"] },
  { day: 4, first: "09:00", last: "14:30", areas: ["Winter Park", "Maitland", "Apopka", "Orlando"] },
];

export const NOTICE_HOURS = 24; // doctor rides need 24 hours' notice
export const WAIT_MINUTES = 60; // be downstairs at least an hour before the appointment
export const STEP_MINUTES = 15;
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const AREAS = [...new Set(RIDES.flatMap((r) => r.areas))].sort();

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

export const ridesFor = (area) => RIDES.filter((r) => r.areas.includes(area));

/** Appointment times ("HH:MM") the bus can make on a day, leaving out anything inside the notice period. */
export function timesOn(ymd, area, now = new Date()) {
  const weekday = toDate(ymd).getDay();
  const earliest = now.getTime() + NOTICE_HOURS * 3600e3;
  const out = new Set();
  for (const r of ridesFor(area)) {
    if (r.day !== weekday) continue;
    for (let m = toMin(r.first); m <= toMin(r.last); m += STEP_MINUTES) {
      const t = minToTime(m);
      if (toDate(ymd, t).getTime() >= earliest) out.add(t);
    }
  }
  return [...out].sort();
}

/** First day on or after `now` with a time available. */
export function firstRideDay(area, now = new Date()) {
  for (let i = 0; i < 21; i++) {
    const ymd = toYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 12));
    if (timesOn(ymd, area, now).length) return ymd;
  }
  return null;
}

export function readyBy(ymd, time) {
  return new Date(toDate(ymd, time).getTime() - WAIT_MINUTES * 60e3);
}

/**
 * The area named in an address. The city comes after the street, so the last name mentioned wins
 * ("100 Lake Mary Blvd, Sanford" is Sanford).
 */
export function areaFromAddress(address) {
  const text = address.toLowerCase();
  let best = "";
  let at = -1;
  for (const area of AREAS) {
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
