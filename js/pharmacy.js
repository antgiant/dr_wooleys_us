/**
 * Medicines and when each can be refilled. Pharmacies don't let an app like this one read anyone's prescriptions, so
 * the dates come from what is typed in: the day it was last filled and how many days it lasts, or the pharmacy's own date.
 */
import { toDate, toYmd } from "./schedule.js";

/** How long before a medicine runs out it counts as time to refill, when the pharmacy's own date isn't known. */
export const EARLY_DAYS = 7;
export const STATUSES = { "": "Not ordered yet", ordered: "Ordered", shipped: "Shipped", ready: "Ready to pick up" };

/** Contact details filled in when one of these names is picked. From each company's own site, December 2026. */
export const KNOWN = [
  { name: "CenterWell Pharmacy", phone: "800-379-0092", hours: "Monday to Friday: 8:00 AM to 11:00 PM\nSaturday: 8:00 AM to 6:30 PM", website: "https://account.centerwellpharmacy.com/" },
  { name: "CVS Caremark Mail Order", phone: "800-552-8159", hours: "Every day: Open 24 hours", website: "https://www.caremark.com/" }, // some plans have their own number
  { name: "Walmart Pharmacy", phone: "", website: "https://www.walmart.com/pharmacy" }, // each store has its own phone
];

const addDays = (ymd, n) => { const d = toDate(ymd); d.setDate(d.getDate() + n); return toYmd(d); };
/** The day the last fill is used up, or "" when it isn't known. */
export const runsOut = (m) => (m.filled && m.days ? addDays(m.filled, m.days) : "");
/** The first day it can be refilled: the pharmacy's date when there is one. */
export const refillFrom = (m) => m.refill || (runsOut(m) && addDays(runsOut(m), -EARLY_DAYS));
export const refillDue = (m, today = toYmd(new Date())) => !m.status && !!refillFrom(m) && refillFrom(m) <= today;

/** A medicine once its refill is in hand: a new supply starts, and what was known about the last one no longer applies. */
export const gotRefill = (m, today = toYmd(new Date())) => ({
  ...m, filled: today, status: "", expected: "", refill: "", ...(Number.isInteger(m.refills) && { refills: Math.max(0, m.refills - 1) }),
});

/** What is ready comes first, then by the next date: when it ships or arrives, or else when it can be refilled. Those without one are last. */
const rank = (m) => (m.status === "ready" ? "0" : (m.status ? m.expected : refillFrom(m)) || "9");
export const medicinesInOrder = (list) => [...list].sort((a, b) => rank(a).localeCompare(rank(b)) || a.name.localeCompare(b.name));
/** [{ person, medicines }], by name. */
export function byPerson(list) {
  const groups = new Map();
  for (const m of medicinesInOrder(list)) {
    const key = m.person.trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, { person: m.person.trim(), medicines: [] });
    groups.get(key).medicines.push(m);
  }
  return [...groups.values()].sort((a, b) => a.person.localeCompare(b.person));
}

const same = (a, b) => [a, b].map((x) => (x || "").trim().replace(/\s+/g, " ").toLowerCase()).reduce((x, y) => x === y);
/**
 * What a pharmacy's own list changes here. Each list is everything one person has at one pharmacy:
 * { pharmacy, person, medicines: [{ name, ... }] }. Only the details it gives are compared, so the rest stays as typed.
 * Returns { adds: [{ pharmacy, medicine }], updates: [{ medicine, next }], gone: [medicine] }.
 */
export function listChanges(lists, medicines, pharmacies) {
  const out = { adds: [], updates: [], gone: [] };
  for (const { pharmacy, person, medicines: listed } of lists) {
    const place = pharmacies.find((p) => same(p.name, pharmacy));
    const mine = medicines.filter((m) => place && m.pharmacyId === place.id && same(m.person, person));
    for (const item of listed) {
      const medicine = mine.find((m) => same(m.name, item.name));
      if (!medicine) out.adds.push({ pharmacy, medicine: { ...item, person } });
      else {
        const next = Object.fromEntries(Object.entries(item).filter(([k, v]) => k !== "name" && (medicine[k] ?? "") !== (v ?? "")));
        if (Object.keys(next).length) out.updates.push({ medicine, next });
      }
    }
    out.gone.push(...mine.filter((m) => !listed.some((item) => same(item.name, m.name))));
  }
  return out;
}
/** The name already used here for someone a pharmacy lists by first name, when only one person fits. Otherwise the name as listed. */
export function personHere(listed, known) {
  const first = (x) => x.trim().split(/\s+/)[0].toLowerCase();
  const fits = [...new Map(known.filter((x) => first(x || "") === first(listed)).reverse().map((x) => [x.trim().toLowerCase(), x.trim()])).values()];
  return fits.length === 1 ? fits[0] : listed;
}
/** The pharmacies in a file that aren't here yet. */
export const newPharmacies = (wanted, pharmacies) => wanted.filter((w) => !pharmacies.some((p) => same(p.name, w.name)));

const minutes = (time) => {
  const [, h, m = "0", half] = time.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i) || [];
  return h ? (Number(h) % 12 + (/p/i.test(half) ? 12 : 0)) * 60 + Number(m) : NaN;
};
/**
 * Hours as typed, one line for each set of days, made into [{ days, times: [line, ...] }]. A line "Closed for lunch: 1:30 PM
 * to 2:00 PM" goes inside every day's own hours, so that nobody reads their day and misses it further down.
 */
export function openHours(text) {
  const lines = (text || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.match(/^([^\d:]+):\s*(.+)$/)?.slice(1) || ["", l]);
  const isLunch = ([days]) => /\blunch\b/i.test(days);
  const lunch = lines.find(isLunch)?.[1];
  const days = lines.filter((l) => !isLunch(l));
  if (!lunch || !days.length) return lines.map(([d, times]) => ({ days: d, times: times.split(/\s*,\s*/) }));
  const [from, until] = lunch.split(/\s+to\s+/i);
  return days.map(([d, times]) => {
    const [opens, closes, more] = times.split(/\s+to\s+/i);
    const inside = !more && minutes(opens) < minutes(from) && minutes(until || "") < minutes(closes || "");
    if (inside) return { days: d, times: [`${opens} to ${from}`, "Closed for lunch", `${until} to ${closes}`] };
    const apart = minutes(closes || "") <= minutes(from) || minutes(opens) >= minutes(until || ""); // not open at lunch anyway
    return { days: d, times: [...times.split(/\s*,\s*/), ...(apart || /closed/i.test(times) ? [] : [`Closed for lunch ${lunch}`])] };
  });
}

/** Details in a file that a pharmacy already here has left empty: [{ pharmacy, next }]. Nothing typed is replaced. `who` is a list like ["Mom", "Dad"], to turn into their names. */
export const pharmacyFills = (wanted, pharmacies) => wanted.flatMap((w) => {
  const pharmacy = pharmacies.find((p) => same(p.name, w.name));
  const next = Object.fromEntries(["address", "phone", "hours", "website"].filter((k) => pharmacy && w[k] && !pharmacy[k]).map((k) => [k, w[k]]));
  if (pharmacy && w.who && !pharmacy.people) next.who = w.who;
  return Object.keys(next).length ? [{ pharmacy, next }] : [];
});

/** A web address as typed, made into one that opens. "" when it isn't one. */
export function webAddress(text) {
  const typed = text.trim();
  if (!typed) return "";
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`);
    return /^https?:$/.test(url.protocol) && /\w\.\w/.test(url.hostname) ? url.href : "";
  } catch { return ""; }
}
