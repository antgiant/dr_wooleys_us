/**
 * Makes the provider list in data/providers from the federal registry's monthly file (NPPES), which is public.
 *
 *   node tools/providers/build.mjs <folder with the unzipped .csv files> <output folder> [state]
 *
 * One small file for each part of the state (the first three digits of the ZIP code), so a phone only fetches what is near.
 * Each provider is one line and lines are in order of their number, so that a month's changes stay small in the repository.
 * A line: [number, name, practice, [specialties], street, town, zip, phone, kind]. kind: 0 a person, 1 a place, 2 one of a person's other offices.
 */
import { createReadStream, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const SPECIALTIES = JSON.parse(readFileSync(new URL("./specialties.json", import.meta.url)));
/** The plain name for a taxonomy code: the closest entry, from the whole code down to its first four characters. Undefined for kinds nobody books. */
export function specialtyOf(code) {
  for (let n = code.length; n >= 4; n--) { const found = SPECIALTIES[code.slice(0, n)]; if (found) return found; }
  return undefined;
}

/** Splits one line of the file. Every value is in quotes and none has a line break in it. */
export function csv(line) {
  const out = [];
  let value = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c !== '"') value += c; else if (line[i + 1] === '"') { value += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ",") { out.push(value); value = ""; } else value += c;
  }
  out.push(value);
  return out;
}

const KEEP = /^(?:LLC|PLLC|PA|PC|PL|LLP|LP|MD|DO|DPM|DDS|DMD|OD|DC|NP|ARNP|APRN|AU|ENT|USA|US|FL|UF|USF|VA|II|III|IV|N|S|E|W|NE|NW|SE|SW|SR|CR|HCA|ER|MRI|CVS|PO)$/;
const LOW = /^(?:of|and|the|for|at|in|on|by)$/;
/** The registry is mostly in capitals. */
export const nice = (text) => text.trim().replace(/\s+/g, " ").split(" ").map((w, i) => {
  const bare = w.replace(/[^A-Za-z]/g, "");
  if (KEEP.test(bare.toUpperCase())) return w.toUpperCase();
  const low = w.toLowerCase();
  if (i && LOW.test(low)) return low;
  return low.replace(/(^|[-'/.(&])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/^Mc([a-z])/, (_, b) => `Mc${b.toUpperCase()}`).replace(/'S\b/, "'s");
}).join(" ");
const degree = (text) => { const c = text.replace(/\./g, "").trim().split(/[\s,;/]+/)[0]?.toUpperCase() || ""; return /^[A-Z]{2,6}(?:-[A-Z]{1,2})?$/.test(c) ? c : ""; };
const phoneOf = (text) => { const d = text.replace(/\D/g, ""); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : ""; };

/** Finds columns by name, whatever spaces and dashes the file has this month. */
const columns = (header) => { const at = new Map(csv(header).map((name, i) => [name.toLowerCase().replace(/[^a-z0-9]/g, ""), i])); return (name) => { const i = at.get(name.toLowerCase().replace(/[^a-z0-9]/g, "")); if (i === undefined) throw new Error(`No column "${name}"`); return i; }; };
async function* rows(file) {
  let col = null;
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) { if (!col) { col = columns(line); continue; } yield [csv(line), col]; }
}

/** One person or place from the main file as { npi, name, practice, specialties, offices, kind }, or null for one to leave out. */
export function readProvider(r, col, state) {
  const get = (name) => r[col(name)]?.trim() || "";
  const type = get("Entity Type Code");
  if (!type || (get("NPI Deactivation Date") && !get("NPI Reactivation Date"))) return null;
  const codes = [];
  for (let i = 1; i <= 15; i++) { const code = get(`Healthcare Provider Taxonomy Code_${i}`); if (code) codes[get(`Healthcare Provider Primary Taxonomy Switch_${i}`) === "Y" ? "unshift" : "push"](code); }
  const specialties = [...new Set(codes.map(specialtyOf).filter(Boolean))];
  // What someone mainly does decides: a pharmacy technician who is also a counselor is left out.
  if (!specialties.length || (type === "1" && !specialtyOf(codes[0]))) return null;
  let name, practice = "";
  if (type === "1") {
    const suffix = get("Provider Name Suffix Text");
    name = [get("Provider First Name"), get("Provider Middle Name").slice(0, 1), get("Provider Last Name (Legal Name)"), suffix].filter(Boolean).map(nice).join(" ");
    const d = degree(get("Provider Credential Text"));
    if (d) name += `, ${d}`;
  } else {
    const other = get("Provider Other Organization Name"); // what it goes by, when that was given
    name = nice((/^<.*>$/.test(other) ? "" : other) || get("Provider Organization Name (Legal Business Name)"));
    if (/^<.*>$/.test(name)) return null;
  }
  if (!name) return null;
  const p = "Provider Business Practice Location Address";
  const office = get(`${p} State Name`).toUpperCase() === state ? officeOf(get("Provider First Line Business Practice Location Address"), get("Provider Second Line Business Practice Location Address"), get(`${p} City Name`), get(`${p} Postal Code`), get(`${p} Telephone Number`)) : null;
  return { npi: get("NPI"), name, practice, specialties, office, kind: type === "1" ? 0 : 1 };
}
const officeOf = (one, two, city, zip, phone) => ({ street: [one, two].filter(Boolean).map(nice).join(", "), city: nice(city), zip: zip.slice(0, 5), phone: phoneOf(phone) });

async function build(from, to, state) {
  const files = readdirSync(from);
  const named = (re) => join(from, files.find((f) => re.test(f) && !/header/i.test(f)) || (() => { throw new Error(`No file like ${re}`); })());
  const more = new Map(); // the other offices, by number
  for await (const [r, col] of rows(named(/^pl_pfile.*\.csv$/i))) {
    const get = (part) => r[col(`Provider Secondary Practice Location Address ${part}`)]?.trim() || "";
    if (get("State Name").toUpperCase() !== state) continue;
    const npi = r[col("NPI")];
    more.set(npi, [...(more.get(npi) || []), officeOf(get("Address Line 1"), get("Address Line 2"), get("City Name"), get("Postal Code"), get("Telephone Number"))]);
  }
  const areas = new Map();
  let people = 0;
  for await (const [r, col] of rows(named(/^npidata_pfile.*\.csv$/i))) {
    const p = readProvider(r, col, state);
    if (!p) continue;
    const seen = new Set();
    const offices = [p.office, ...(more.get(p.npi) || [])].filter((o) => o && /^\d{5}$/.test(o.zip) && o.street).filter((o) => { const k = `${o.street}|${o.zip}`.toLowerCase(); return !seen.has(k) && seen.add(k); });
    if (offices.length) people++;
    offices.slice(0, 12).forEach((o) => {
      const area = o.zip.slice(0, 3);
      if (!areas.has(area)) areas.set(area, []);
      areas.get(area).push([p.npi, p.name, p.practice, p.specialties, o.street, o.city, o.zip, o.phone, p.kind === 1 ? 1 : o === p.office ? 0 : 2]);
    });
  }
  const month = new Date().toISOString().slice(0, 7);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const index = { state, month, providers: people, areas: {} };
  for (const [area, list] of [...areas].sort()) {
    if (list.length < 25) continue; // a mistyped ZIP code, not a part of the state
    const text = `[\n${list.sort((a, b) => a[0].localeCompare(b[0]) || a[6].localeCompare(b[6]) || a[4].localeCompare(b[4])).map((x) => JSON.stringify(x)).join(",\n")}\n]\n`;
    writeFileSync(join(to, `${area}.json`), text);
    index.areas[area] = list.length;
  }
  if (people < 50000) throw new Error(`Only ${people} providers: the file must have changed.`);
  writeFileSync(join(to, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
  console.log(JSON.stringify(index));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await build(process.argv[2], process.argv[3], process.argv[4] || "FL");
