/**
 * Finds doctors and other providers near a ZIP code in the federal registry's public list, which this site keeps a copy of.
 * The search runs on the phone: it gets the files for that part of the state and looks through them itself, so what someone
 * searches for is never sent anywhere.
 */
import { phoneText } from "./phone.js";

const BASE = "data/providers/";
const kept = new Map(); // files already here, for as long as the app is open
async function get(url, fetchFn) {
  if (!kept.has(url)) kept.set(url, fetchFn(url).then((r) => { if (!r.ok) throw new Error(`The list could not be opened (${r.status}).`); return r.json(); }).catch((e) => { kept.delete(url); throw e; }));
  return kept.get(url);
}
const net = (...a) => fetch(...a);
export const forget = () => kept.clear();

export function milesBetween([a, b], [c, d]) {
  const rad = Math.PI / 180;
  const x = Math.sin(((c - a) * rad) / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(((d - b) * rad) / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(x));
}
/** ZIP codes within some miles of one, each with its distance. Null when the ZIP code is not in the state. */
export function zipsNear(zips, zip, miles) {
  const at = zips[zip];
  return at ? new Map(Object.entries(zips).map(([z, p]) => [z, milesBetween(at, p)]).filter(([, m]) => m <= miles)) : null;
}

const fromLine = ([npi, name, practice, specialties, street, town, zip, phone, kind]) => ({ npi, name, practice, specialties, street, town, zip, phone, isPlace: kind === 1, isOther: kind === 2 });
export const addressOf = (o) => `${o.street}\n${o.town}, FL ${o.zip}`;

/** The plain names of every kind of provider, A to Z. */
export const specialties = async (fetchFn = net) => [...new Set(Object.values(await get("tools/providers/specialties.json", fetchFn)))].filter((x) => typeof x === "string").sort();
/** When the list was made, as "YYYY-MM". */
export const month = async (fetchFn = net) => (await get(`${BASE}index.json`, fetchFn)).month;

/**
 * Providers near a ZIP code, nearest first: [{ npi, name, practice, specialties, isPlace, miles, offices: [{ street, town, zip, phone, miles }] }].
 * specialty: one of the names above, or "". words: parts of a name.
 */
export async function findProviders({ zip, miles, specialty = "", words = "" }, fetchFn = net) {
  const [index, zips] = await Promise.all([get(`${BASE}index.json`, fetchFn), get("data/zips-fl.json", fetchFn)]);
  const near = zipsNear(zips, zip, miles);
  if (!near) throw new Error("Enter a Florida ZIP code.");
  const areas = [...new Set([...near.keys()].map((z) => z.slice(0, 3)))].filter((a) => index.areas[a]);
  const wanted = words.toLowerCase().replace(/\bdr\b\.?/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const found = new Map();
  for (const list of await Promise.all(areas.map((a) => get(`${BASE}${a}.json`, fetchFn)))) {
    for (const line of list) {
      const away = near.get(line[6]);
      if (away === undefined || (specialty && !line[3].includes(specialty))) continue;
      if (wanted.length) { const name = ` ${`${line[1]} ${line[2]}`.toLowerCase().replace(/[^a-z0-9]+/g, " ")}`; if (!wanted.every((w) => name.includes(` ${w}`))) continue; }
      const p = fromLine(line);
      if (!found.has(p.npi)) found.set(p.npi, { npi: p.npi, name: p.name, practice: p.practice, specialties: p.specialties, isPlace: p.isPlace, offices: [] });
      found.get(p.npi).offices.push({ street: p.street, town: p.town, zip: p.zip, phone: p.phone, miles: away });
    }
  }
  const out = [...found.values()];
  for (const p of out) { p.offices.sort((a, b) => a.miles - b.miles); p.miles = p.offices[0].miles; }
  return out.sort((a, b) => a.miles - b.miles || a.name.localeCompare(b.name));
}

const snapshot = (p, o, made) => ({ name: p.name, street: o.street, town: o.town, zip: o.zip, phone: o.phone, month: made });
/** A found provider as a doctor for the family's list. areaOf(address): its area on the bus schedule. known: specialties the family already uses. */
export function asDoctor(p, { areaOf, newId, known = [], made = "" }) {
  const specialty = p.specialties[0];
  return {
    id: newId(), kind: "doctor", npi: p.npi, registry: snapshot(p, p.offices[0], made),
    name: p.isPlace ? "" : p.name, practice: p.isPlace ? p.name : p.practice, others: "",
    specialty: known.find((k) => k.length > 4 && k.slice(0, 5).toLowerCase() === specialty.slice(0, 5).toLowerCase()) || specialty,
    offices: p.offices.slice(0, 6).map((o) => ({ id: newId(), address: addressOf(o), area: areaOf(addressOf(o)) || "none", phone: phoneText(o.phone), phone2: "" })),
  };
}
/**
 * What the registry says now about a doctor that came from it, if that is different from what it said before:
 * { now: the new snapshot, changes: [{ field: "name" | "phone" | "address", from, to }] }. Null when there is nothing new.
 * It only tells: the family's own details stay until they choose the new ones.
 */
export async function registryNews(doctor, fetchFn = net) {
  const was = doctor.registry;
  if (!doctor.npi || !was) return null;
  const made = await month(fetchFn);
  if (made === was.month) return null;
  const lines = (await get(`${BASE}${was.zip.slice(0, 3)}.json`, fetchFn)).filter((l) => l[0] === doctor.npi).map(fromLine);
  const p = lines.find((l) => l.street === was.street && l.zip === was.zip) || lines.find((l) => !l.isOther) || lines[0];
  if (!p) return null;
  const changes = [
    p.name !== was.name && { field: "name", from: was.name, to: p.name },
    p.phone && p.phone !== was.phone && { field: "phone", from: was.phone, to: phoneText(p.phone) },
    addressOf(p) !== addressOf(was) && { field: "address", from: addressOf(was), to: addressOf(p) },
  ].filter(Boolean);
  return changes.length ? { now: snapshot(p, p, made), changes } : null;
}
/** A doctor with those changes made. The office is the one that came from the registry, or else the usual one. */
export function withNews(doctor, { now, changes }, areaOf) {
  const next = { ...doctor, registry: now };
  const at = doctor.offices.find((o) => o.address.startsWith(doctor.registry.street)) || doctor.offices[0];
  for (const { field, to } of changes) {
    if (field === "name") next[doctor.name ? "name" : "practice"] = to;
    else next.offices = next.offices.map((o) => (o.id === at.id ? { ...o, [field]: to, ...(field === "address" && { area: areaOf(to) || "none" }) } : o));
  }
  return next;
}
