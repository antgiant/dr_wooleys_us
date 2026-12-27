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
  { name: "CenterWell Pharmacy", phone: "800-379-0092", website: "https://account.centerwellpharmacy.com/" },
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

/** A web address as typed, made into one that opens. "" when it isn't one. */
export function webAddress(text) {
  const typed = text.trim();
  if (!typed) return "";
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`);
    return /^https?:$/.test(url.protocol) && /\w\.\w/.test(url.hostname) ? url.href : "";
  } catch { return ""; }
}
