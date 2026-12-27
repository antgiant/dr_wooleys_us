/**
 * Everything the app knows, kept on this device in localStorage.
 *
 * It is one flat map of records: doctors, visits, pharmacies, medicines, bus schedules and settings. Each carries the time it last changed, so
 * copies from two devices merge record by record and the newest change wins. A deleted record stays as an
 * empty marker so that an older copy cannot bring it back.
 */
import { officesInOrder } from "./distance.js";
import { DEFAULT_SCHEDULE, toYmd, withNewYear } from "./schedule.js";

const KEY = "dr.records";
const DEVICE = "dr.device";

export const isRecord = (r) =>
  !!r && typeof r === "object" && typeof r.id === "string" && typeof r.kind === "string" && Number.isFinite(r.updatedAt);

export function mergeRecords(a, b) {
  const out = { ...a };
  for (const r of Object.values(b || {})) {
    if (!isRecord(r)) continue;
    const mine = out[r.id];
    if (!mine || r.updatedAt > mine.updatedAt || (r.updatedAt === mine.updatedAt && JSON.stringify(r) > JSON.stringify(mine))) {
      out[r.id] = r;
    }
  }
  return out;
}

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, "0")).join("");

const NURSE = "DNP|A?NP|FNP|AGNP|ARNP|APRN|CRNP|PMHNP|CNM|CNS|CRNA|PA|MSN|RN";
const DOCTOR = "MD|DO|DPM|DDS|DMD|OD|MBBS|DC|AuD|PhD|PsyD|PharmD";
const DEGREE = new RegExp(`^(?:${NURSE}|${DOCTOR}|FACS|FACC|Jr|Sr|II|III|IV)(?:-?(?:BC|C))?$`, "i");
const PARTICLES = /^(?:da|de|del|della|der|di|dos|du|la|le|st|van|von)$/i;
/**
 * The name to file a doctor under, as "sample ann b": the last name, then the rest. It is the last word, or
 * everything after the first name when that has a word like "de" in it. A place is filed under its own name.
 */
export function filedUnder({ name, practice }) {
  if (!name) return (practice || "").replace(/^the /i, "").toLowerCase();
  const words = name.split(",")[0].replace(/\./g, "").trim().split(/\s+/).filter((w, i) => !(i === 0 && /^(?:dr|doctor)$/i.test(w)));
  while (words.length > 1 && DEGREE.test(words.at(-1))) words.pop();
  let at = words.length - 1;
  if (words.slice(1).some((w) => PARTICLES.test(w))) at = words.findIndex((w, i) => i > 0 && w.length > 1);
  return [...words.slice(at), ...words.slice(0, at)].join(" ").toLowerCase();
}
/** 0 for a doctor, 1 for a nurse practitioner or physician assistant, 2 when the name doesn't say. A nurse's degree wins over "Dr." */
function rankOf(line) {
  const [name, ...rest] = line.replace(/\./g, "").split(",");
  // Before a comma a degree counts only in capitals, as "Do" can also be a last name.
  const has = (list) => new RegExp(`\\s(?:${list})(?:-?(?:BC|C))?(?=\\s|$)`).test(name) || new RegExp(`(?:^|\\s)(?:${list})(?:-?(?:BC|C))?(?=\\s|$)`, "i").test(rest.join(" "));
  return has(NURSE) ? 1 : has(DOCTOR) || /^\s*(?:dr|doctor)\s/i.test(name) ? 0 : 2;
}
/** "Dr" always gets its period, however it was typed. */
export const withPeriod = (name) => (name || "").replace(/^(\s*)dr\b\.?\s*(?=\S)/gim, "$1Dr. ");
/** Other providers, one on each line: doctors, then nurse practitioners and assistants, then the rest, each by last name. */
export const providersInOrder = (text) => (text || "").split("\n").map((line) => line.trim()).filter(Boolean)
  .sort((a, b) => rankOf(a) - rankOf(b) || filedUnder({ name: a }).localeCompare(filedUnder({ name: b }))).join("\n");

/** By specialty from A to Z, with those without one at the end, then by last name. */
export const inOrder = (a, b) => {
  const [x, y] = [a, b].map((d) => d.specialty.trim().toLowerCase());
  return !x - !y || x.localeCompare(y) || filedUnder(a).localeCompare(filedUnder(b));
};

/**
 * A visit keeps a copy of its doctor's details, for when the doctor is removed and as a record once it is past. Until then
 * it shows the doctor's present ones, so a correction appears everywhere. The address stays: it decides about the bus.
 */
export function upToDate(visit, doctor, today = toYmd(new Date())) {
  if (!doctor || doctor.deleted || visit.date < today) return visit;
  return {
    ...visit, doctorName: doctor.name || doctor.practice || "", practice: (doctor.name && doctor.practice) || "", specialty: doctor.specialty,
    phone: doctor.offices.find((o) => o.address === visit.address)?.phone ?? visit.phone,
  };
}

export function createStore(storage) {
  let records = {};
  const listeners = new Set();
  const read = () => {
    try { return mergeRecords({}, JSON.parse(storage.getItem(KEY) || "{}")); } catch { return {}; }
  };
  records = read();

  const save = (local) => {
    storage.setItem(KEY, JSON.stringify(records)); // throws when storage is blocked or full; callers show it
    listeners.forEach((fn) => fn(local));
  };
  /** The distances are from the built-in schedule's place, so with another place in use the offices stay as they were added. */
  const sorted = (d) => (d.offices?.length > 2 && (records.settings?.scheduleId || DEFAULT_SCHEDULE.id) === DEFAULT_SCHEDULE.id ? { ...d, offices: officesInOrder(d.offices) } : d);
  const shown = (r) => {
    if (r.kind === "doctor") return { ...sorted(r), name: withPeriod(r.name), ...(r.others && { others: withPeriod(r.others) }) };
    if (r.kind !== "visit") return r;
    const v = upToDate(r, records[r.doctorId]);
    return { ...v, doctorName: withPeriod(v.doctorName) };
  };
  const list = (kind) => Object.values(records).filter((r) => r.kind === kind && !r.deleted);

  return {
    doctors: () => list("doctor").map(shown).sort(inOrder),
    visits: () => list("visit").map(shown).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
    pharmacies: () => list("pharmacy").sort((a, b) => a.name.localeCompare(b.name)),
    medicines: () => list("medicine"),
    get: (id) => (records[id] && !records[id].deleted ? shown(records[id]) : undefined),
    settings: () => ({ rider: "", visitMinutes: 60, ...records.settings }),
    /** Every schedule, the built-in one included until an edited copy replaces it. */
    schedules() {
      const mine = list("schedule").map(withNewYear);
      return (mine.some((s) => s.id === DEFAULT_SCHEDULE.id) ? mine : [DEFAULT_SCHEDULE, ...mine]).sort((a, b) => a.name.localeCompare(b.name));
    },
    /** The schedule in use. */
    schedule() {
      const all = this.schedules();
      return all.find((s) => s.id === this.settings().scheduleId) || all.find((s) => s.id === DEFAULT_SCHEDULE.id);
    },
    /** The front desk at a schedule's place: { phone, email }. Older copies of the app kept one number, for the built-in schedule. */
    frontDesk(scheduleId) {
      const desk = records[`desk-${scheduleId}`] || (scheduleId === DEFAULT_SCHEDULE.id && { phone: records.settings?.frontDesk }) || {};
      return { phone: desk.phone || "", email: desk.email || "" };
    },
    put(record) {
      const updatedAt = Math.max(Date.now(), (records[record.id]?.updatedAt || 0) + 1);
      const before = records;
      records = { ...records, [record.id]: { ...record, updatedAt } };
      try { save(true); } catch (e) { records = before; throw e; }
      return records[record.id];
    },
    remove(id) {
      const r = records[id];
      if (r) this.put({ id, kind: r.kind, deleted: true });
    },
    all: () => records,
    /** Takes in another copy. Returns true if anything here changed. */
    merge(other) {
      const next = mergeRecords(records, other);
      if (JSON.stringify(next) === JSON.stringify(records)) return false;
      const before = records;
      records = next;
      try { save(false); } catch (e) { records = before; throw e; }
      return true;
    },
    reload() { records = read(); },
    onChange(fn) { listeners.add(fn); },
    deviceId() {
      let id = storage.getItem(DEVICE);
      if (!id) storage.setItem(DEVICE, (id = newId()));
      return id;
    },
  };
}

export const exportText = (store) => JSON.stringify({ app: "doctor-visits", version: 1, records: store.all() }, null, 2);

export function parseExport(text) {
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (data?.app !== "doctor-visits" || typeof data.records !== "object" || !data.records) {
    throw new Error("That file is not a Doctor Visits copy.");
  }
  return data.records;
}
