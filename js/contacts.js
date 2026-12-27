/**
 * Reads doctors from a contacts file (vCard), as the Contacts app on an iPhone shares it. People keep a doctor's
 * specialty, fax number or extension wherever there is room, so this looks for the specialty in every field and leaves
 * numbers out of the practice name. The notes themselves can be private: they are only looked at here, never kept.
 */
import { samePhone } from "./phone.js";
const SPECIALTIES = [
  [/hand surg/, "Hand Surgeon"], [/neurosurg|neurological surg/, "Neurosurgeon"], [/cardio/, "Cardiologist"], [/neurolog/, "Neurologist"],
  [/podiat/, "Podiatrist"], [/dentist|dental/, "Dentist"], [/gastro|\bgi\b/, "Gastroenterologist"], [/hemo?atolog|hemolog/, "Hematologist"], [/oncolog/, "Oncologist"],
  [/endocrin/, "Endocrinologist"], [/audiolog/, "Audiologist"], [/dermatolog|\bskin\b/, "Skin Doctor"], [/ophthalm|optomet|\beyes?\b/, "Eye Doctor"],
  [/\bent\b|ear, nose/, "Ear, Nose and Throat"], [/urolog/, "Urologist"], [/pulmon|\blungs?\b/, "Lung Doctor"], [/nephrolog|\bkidney/, "Kidney Doctor"],
  [/rheumat/, "Rheumatologist"], [/\bpain\b/, "Pain Doctor"], [/physical therap/, "Physical Therapy"], [/imaging|radiolog|x-?ray/, "Imaging"],
  [/ortho/, "Orthopedist"], [/\bpcp\b|primary care|family (medicine|practice)|internal medicine/, "Primary Care"],
];
const specialtyIn = (text) => SPECIALTIES.find(([words]) => words.test(text.toLowerCase()))?.[1] || "";
const NOT_CURRENT = /not current|not providing|no longer|\bformer|not good|retired/i;

const plain = (s) => s.replace(/\\n/gi, "\n").replace(/\\([\\,;:])/g, "$1");
const tidy = (s) => s.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
/** Splits at semicolons that are not part of the text. */
const parts = (s) => s.split(/(?<!\\);/).map((p) => tidy(plain(p)));

/** What is left of a company name without fax numbers, extensions, suites and a bare specialty. */
function practiceIn(org) {
  const name = org.replace(/\b(fax|ext\.?|phone|tel)\b.*$/i, "").replace(/\b(suite|ste)\b.*$/i, "").replace(/(\bx ?\d+\b.*)$/i, "").replace(/[\s,-]+$/, "").trim();
  const onlySpecialty = /^\S+$/.test(name) && specialtyIn(name);
  return onlySpecialty || /^(neurological surgery|physician|doctor|x-?ray|eye doctor|primary care)$/i.test(name) ? "" : name;
}

function officeIn(value, areaOf) {
  const [box, extra, street, city, state, zip] = [...parts(value), "", "", "", "", "", ""];
  const address = [box, extra, street, [city, [state, zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join("\n").replace(/\s*\n?United States$/i, "");
  return address && { address, area: areaOf(city || address) || "none" };
}

/** [{ name, practice, specialty, offices: [{ address, area, phone }], current }]. areaOf(city): its area on the bus schedule, or "". */
export function doctorsIn(text, areaOf = () => "") {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const found = [];
  let card = null;
  for (const line of lines) {
    const at = line.search(/(?<!\\):/);
    if (at < 0) continue;
    const [key, ...params] = line.slice(0, at).toUpperCase().split(";");
    const field = key.replace(/^ITEM\d+\./, "");
    const value = line.slice(at + 1);
    if (field === "BEGIN") card = { tel: [], adr: [], org: "", title: "", note: "", name: "" };
    else if (!card) continue;
    else if (field === "FN") card.name = tidy(plain(value));
    else if (field === "ORG") card.org = parts(value).filter(Boolean).join(", ");
    else if (field === "TITLE") card.title = tidy(plain(value));
    else if (field === "NOTE") card.note = plain(value);
    else if (field === "TEL" && value.trim() && !params.some((p) => p.includes("FAX"))) card.tel.push({ phone: value.trim(), first: params.some((p) => p.includes("PREF")) });
    else if (field === "ADR") card.adr.push(value);
    else if (field === "END") { found.push(card); card = null; }
  }
  return found.map((c) => {
    const phone = (c.tel.find((t) => t.first) || c.tel[0])?.phone || "";
    const phone2 = c.tel.find((t) => t.phone.replace(/\D/g, "").slice(-10) !== phone.replace(/\D/g, "").slice(-10))?.phone;
    const phones = { phone, ...(phone2 && { phone2 }) };
    const offices = c.adr.map((a) => officeIn(a, areaOf)).filter(Boolean).map((o) => ({ ...o, ...phones }));
    // The same place is often there twice, once without its suite.
    const places = offices.filter((o, i) => !offices.some((x, j) => j !== i && x.address.startsWith(o.address.split("\n")[0]) && (x.address.length > o.address.length || (x.address === o.address && j < i))));
    const practice = practiceIn(c.org);
    return {
      name: c.name === practice ? "" : c.name, practice: practice || (c.name ? "" : c.org),
      specialty: c.title || specialtyIn(c.org) || specialtyIn(c.note) || specialtyIn(c.name),
      offices: places.length ? places : [{ address: "", area: "none", ...phones }], current: !NOT_CURRENT.test(c.note),
    };
  }).filter((d) => d.name || d.practice);
}

const nameKey = (d) => (d.name || d.practice || "").toLowerCase().replace(/\bdr\b|[^a-z]/g, "");
export const sameDoctor = (a, b) => nameKey(a) === nameKey(b);

/**
 * A prepared list: doctors, corrections and visits in one file, to add to what is already in the app.
 * { app, additions: { doctors: [{ id, name, practice, specialty, offices, current }],
 *   fixes: [{ doctor, office, field, from, to, ask }], offices: [{ doctor, id, address, area, phone }],
 *   removals: [{ doctor, into, why, ask }]: with `into`, another doctor's name, the visits move there first. Without it, a
 *   removal is only offered for a doctor without a coming visit,
 *   visits: [{ id, doctor, area, date, time, who, alternate }] } }, where `doctor` is a name.
 * A fix with `office`, an address, is for that office. One with `ask` differs from what someone typed, so it starts unchecked.
 * Returns null for any other file.
 */
export function additionsIn(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (data?.app !== "doctor-visits" || !data.additions) return null;
  const { doctors = [], fixes = [], offices = [], removals = [], visits = [], pharmacies = [], lists = [] } = data.additions;
  return { doctors, fixes, offices, removals, visits, pharmacies, lists };
}
/** The corrections that still apply. One is left alone when someone has changed that detail since. */
export const fixesFor = (fixes, doctors) => fixes.flatMap((fix) => {
  const doctor = doctors.find((d) => sameDoctor(d, { name: fix.doctor }));
  const has = fix.office ? doctor?.offices.find((o) => samePlace(o.address, fix.office)) : doctor;
  const same = /^phone/.test(fix.field) ? samePhone : (a, b) => a === b;
  return has && same(has[fix.field] || "", fix.from) ? [{ ...fix, doctor, ...(fix.office && { officeId: has.id }) }] : [];
});
/** A doctor with one correction made. */
export const fixed = (doctor, { officeId, field, to }) => (officeId
  ? { ...doctor, offices: doctor.offices.map((o) => (o.id === officeId ? { ...o, [field]: to } : o)) } : { ...doctor, [field]: to });
/** Two addresses are one place when the street number and ZIP code match, however the rest was typed. */
const samePlace = (a, b) => {
  const key = (s) => [s.match(/^\s*(\d+)/m)?.[1], s.match(/\b(\d{5})(-\d{4})?\s*$/)?.[1]];
  const [[street, zip], [otherStreet, otherZip]] = [key(a), key(b)];
  return a === b || (!!street && street === otherStreet && (!zip || !otherZip || zip === otherZip));
};
/** The offices that a doctor already in the list doesn't have yet. */
export const newOffices = (offices, doctors) => offices.flatMap(({ doctor: name, ...office }) => {
  const doctor = doctors.find((d) => sameDoctor(d, { name }));
  return doctor && !doctor.offices.some((o) => samePlace(o.address, office.address)) ? [{ doctor, office }] : [];
});
/** The visits that are not there yet. Two visits to one doctor on one day are taken to be the same visit. */
export const newVisits = (wanted, visits) => wanted.filter((w) => !visits.some((v) => v.id === w.id || (v.date === w.date && sameDoctor({ name: v.doctorName }, { name: w.doctor }))));
