/**
 * Everything the app knows, kept on this device in localStorage.
 *
 * It is one flat map of records: doctors, visits, pharmacies, medicines, bus schedules and settings. Each carries the time it last changed, so
 * copies from two devices merge record by record and the newest change wins. A deleted record stays as an
 * empty marker so that an older copy cannot bring it back.
 */
import { officesInOrder } from "./distance.js";
import { DEFAULT_SCHEDULE, NO_BUS, toYmd, withNewYear } from "./schedule.js";

export const KEY = "dr.records";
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

/** One part of a name or email, as it can be used in a record's id. */
export const slug = (text) => (text || "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
export const samePerson = (a, b) => slug(a) === slug(b);

/**
 * One list. key: where it is kept on this device. facilities(): the schedules that facilities publish. canWrite(): false for
 * a list that was shared for looking only.
 */
export function createStore(storage, { key: KEY_HERE = KEY, facilities = () => [], canWrite = () => true } = {}) {
  let records = {};
  const listeners = new Set();
  const read = () => {
    try { return mergeRecords({}, JSON.parse(storage.getItem(KEY_HERE) || "{}")); } catch { return {}; }
  };
  records = read();

  const save = (local) => {
    storage.setItem(KEY_HERE, JSON.stringify(records)); // throws when storage is blocked or full; callers show it
    listeners.forEach((fn) => fn(local));
  };
  /** Each setting is a record of its own, so that two phones changing different ones both count. Older copies kept them all in one. */
  const settings = () => ({ rider: "", visitMinutes: 60, ...records.settings, ...Object.fromEntries(list("setting").map((r) => [r.name, r.value])) });
  /** The distances are from the built-in schedule's place, so with another place in use the offices stay as they were added. */
  const sorted = (d) => (d.offices?.length > 2 && (settings().scheduleId || DEFAULT_SCHEDULE.id) === DEFAULT_SCHEDULE.id ? { ...d, offices: officesInOrder(d.offices) } : d);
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
    settings,
    saveSettings(change) {
      const now = settings();
      for (const [name, value] of Object.entries(change)) if (now[name] !== value) this.put({ id: `set-${name}`, kind: "setting", name, value });
    },
    people: () => list("person"),
    /** The schedules this list uses or changed. The built-in one is there unless the list was started with another choice. */
    schedules() {
      const mine = list("schedule").map(withNewYear);
      const used = new Set([settings().scheduleId ?? DEFAULT_SCHEDULE.id, ...list("person").map((p) => p.facilityId)]);
      const published = facilities();
      const others = [...(published.some((s) => s.id === DEFAULT_SCHEDULE.id) ? [] : [DEFAULT_SCHEDULE]), ...published];
      return [...mine, ...others.filter((s) => used.has(s.id) && !mine.some((m) => m.id === s.id))].sort((a, b) => a.name.localeCompare(b.name));
    },
    /** The schedule in use, for one person if they have their own. */
    schedule(who) {
      const own = who && list("person").find((p) => samePerson(p.name, who))?.facilityId;
      const id = own || settings().scheduleId || DEFAULT_SCHEDULE.id;
      return id === NO_BUS.id ? NO_BUS : this.schedules().find((s) => s.id === id) || this.schedules().find((s) => s.id === DEFAULT_SCHEDULE.id) || NO_BUS;
    },
    /** The front desk at a schedule's place: { phone, email }. Older copies of the app kept one number, for the built-in schedule. */
    frontDesk(scheduleId) {
      const desk = records[`desk-${scheduleId}`] || (scheduleId === DEFAULT_SCHEDULE.id && { phone: records.settings?.frontDesk }) || {};
      return { phone: desk.phone || "", email: desk.email || "", ...(desk.rider && { rider: desk.rider }) };
    },
    put(record) {
      if (!canWrite()) throw readOnly();
      const updatedAt = Math.max(Date.now(), (records[record.id]?.updatedAt || 0) + 1);
      const before = records;
      records = { ...records, [record.id]: { ...record, updatedAt } };
      try { save(true); } catch (e) { records = before; throw e; }
      return records[record.id];
    },
    /** movedTo: the list it is in now, so that nobody takes it for cancelled. */
    remove(id, movedTo) {
      const r = records[id];
      if (r) this.put({ id, kind: r.kind, deleted: true, ...(movedTo && { movedTo }) });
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

const readOnly = () => Object.assign(new Error("You can look at this list but not change it."), { readOnly: true });

/** Raise this when an older copy of the app could no longer make sense of a list. It then stops instead of harming it. */
export const FORMAT = 2;
export const exportText = (store) => JSON.stringify({ app: "doctor-visits", version: FORMAT, records: store.all() }, null, 2);

export function parseExport(text) {
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (data?.app !== "doctor-visits" || typeof data.records !== "object" || !data.records) {
    throw new Error("That file is not a Doctor Visits copy.");
  }
  if (data.version > FORMAT) throw Object.assign(new Error("This list needs a newer version of the app. Close the app and open it again."), { newer: true });
  return data.records;
}
