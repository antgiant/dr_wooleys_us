/**
 * All the lists on this device, shown as one.
 *
 * The first list is the family's own. Each other one holds a single person whose visits are shared with other people, and is a
 * OneDrive folder of its own: who may open that folder decides who can see that person, not this app. Everything about a person
 * stays in their list. Doctors, pharmacies and bus schedules are copied to each list that needs them.
 */
import { KEY, FORMAT, createStore, inOrder, newId, parseExport, samePerson, slug } from "./store.js";
import { lastDeskDay } from "./calendar.js";
import { NO_BUS } from "./schedule.js";

const LISTS = "dr.lists"; // the other lists: [{ id, name, folder, role }]
const FOLDER = "dr.folder"; // the first list's folder: { driveId, itemId, url, mine, role }
export const LOCAL = "dr.local"; // set when someone chose to use the app without signing in
const COPIED = ["doctor", "pharmacy", "schedule", "desk"]; // kinds that are not about one person

export const sameFolder = (a, b) => !!a && !!b && a.itemId.toLowerCase() === b.itemId.toLowerCase();
/** The same folder has the same id on every phone. */
export const listIdOf = (folder) => folder.itemId.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Records that show a list is really being used, unlike a setting or a copy of a schedule. */
const isOwn = (r) => !r.deleted && !["settings", "setting", "schedule", "desk", "member", "list"].includes(r.kind);
const contentOf = ({ updatedAt, ...r }) => JSON.stringify(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1)));

export function createLists(storage, { facilities = () => [] } = {}) {
  const read = (key, none) => { try { return JSON.parse(storage.getItem(key)) ?? none; } catch { return none; } };
  const listeners = new Set();
  const open = new Map();
  let others = read(LISTS, []);
  const mainFolder = () => read(FOLDER, null);
  const roleOf = (id) => (id ? others.find((l) => l.id === id)?.role : mainFolder()?.role) || "write";
  const openList = (id) => {
    if (!open.has(id)) {
      const s = createStore(storage, { key: id ? `${KEY}.${id}` : KEY, facilities, canWrite: () => roleOf(id) !== "read" });
      s.onChange((local) => listeners.forEach((fn) => fn(local, id)));
      open.set(id, s);
    }
    return open.get(id);
  };
  openList("");
  const ids = () => ["", ...others.map((l) => l.id)];
  const stores = () => ids().map(openList);
  const main = () => openList("");
  const canWrite = (id) => roleOf(id) !== "read";
  const mainInUse = () => !!mainFolder() || !!storage.getItem(LOCAL) || Object.values(main().all()).some(isOwn);
  /** Where something without a person goes to be looked up: the family's list, unless this phone only has other people's. */
  const near = (who) => listFor(who) || (mainInUse() || !others.length ? "" : others[0].id);
  const holding = (id) => ids().filter((l) => openList(l).get(id));
  const saveOthers = (next) => { storage.setItem(LISTS, JSON.stringify(next)); others = next; };
  /** One of each, the first list's own version first. */
  const together = (kind, order) => {
    const found = new Map();
    for (const s of kind === "schedules" ? ids().filter((l) => l || !near("")).map(openList) : stores()) for (const r of s[kind]()) if (!found.has(r.id)) found.set(r.id, r);
    return order ? [...found.values()].sort(order) : [...found.values()];
  };
  /** The list a person is in. Someone with a list of their own is always there. */
  const listFor = (who) => {
    if (!who) return "";
    const named = ids().filter((l) => openList(l).people().some((p) => samePerson(p.name, who)));
    if (named.length) return named.at(-1);
    return ids().find((l) => openList(l).visits().some((v) => samePerson(v.patient, who))) || "";
  };
  const raw = (l, id) => openList(l).all()[id];
  const copyTo = (l, id) => {
    if (!id || openList(l).get(id)) return;
    const from = holding(id)[0];
    if (from === undefined) return;
    const { updatedAt, ...r } = raw(from, id);
    openList(l).put(r);
  };
  const needs = (l, r) => { copyTo(l, r.doctorId); copyTo(l, r.pharmacyId); };
  const copyFacility = (l, scheduleId) => { copyTo(l, scheduleId); copyTo(l, `desk-${scheduleId}`); };

  /** Saves something about a person in that person's list, moving it there if it was in another one. */
  function putPersonal(record, who) {
    const now = holding(record.id)[0];
    const to = who ? listFor(who) : now ?? "";
    if (now !== undefined && now !== to && !canWrite(now)) return openList(now).put(record); // says that it can't be changed
    const saved = openList(to).put(record);
    needs(to, record);
    if (now !== undefined && now !== to) moveAway(record.id, now, to);
    return saved;
  }
  function moveAway(id, from, to) {
    const steps = raw(from, `steps-${id}`);
    if (steps && !steps.deleted) { const { updatedAt, ...r } = steps; openList(to).put({ ...r, toldAt: r.toldAt ?? updatedAt }); openList(from).remove(steps.id, to || "main"); }
    openList(from).remove(id, to || "main");
  }
  /** Something several lists can have. A copy follows a change unless the people of that list had made it different. */
  function putCopied(record) {
    const has = holding(record.id);
    const first = has.find(canWrite) ?? (has.length ? has[0] : ids().find(canWrite) ?? "");
    const before = raw(first, record.id);
    const same = before ? has.filter((l) => l !== first && canWrite(l) && contentOf(raw(l, record.id)) === contentOf(before)) : [];
    const saved = openList(first).put(record);
    const { updatedAt, ...r } = saved;
    for (const l of same) openList(l).put(r);
    if (record.kind === "desk" || record.kind === "schedule") {
      const scheduleId = record.kind === "desk" ? record.id.slice("desk-".length) : record.id;
      for (const l of ids()) if (l !== first && canWrite(l) && !has.includes(l) && openList(l).schedules().some((s) => s.id === scheduleId) && openList(l).schedule(others.find((o) => o.id === l)?.name).id === scheduleId) openList(l).put(r);
    }
    return saved;
  }

  const api = {
    doctors: () => together("doctors", inOrder),
    visits: () => together("visits", (a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
    pharmacies: () => together("pharmacies", (a, b) => a.name.localeCompare(b.name)),
    medicines: () => together("medicines"),
    schedules: () => together("schedules", (a, b) => a.name.localeCompare(b.name)),
    get(id) { for (const s of stores()) { const r = s.get(id); if (r) return r; } return undefined; },
    /** A person's bus schedule, or the family's. */
    schedule: (who) => openList(near(who)).schedule(who),
    settings: (who) => openList(near(who)).settings(),
    saveSettings: (change, who) => { if (canWrite(near(who))) openList(near(who)).saveSettings(change); },
    frontDesk(scheduleId, who) {
      for (const l of [listFor(who), ...ids()]) { const desk = openList(l).frontDesk(scheduleId); if (desk.phone || desk.email) return desk; }
      return { phone: "", email: "" };
    },
    put(record) {
      if (record.kind === "visit") return putPersonal(record, record.patient);
      if (record.kind === "medicine") return putPersonal(record, record.person);
      if (record.kind === "steps") {
        const visit = record.id.slice("steps-".length);
        const at = holding(visit)[0] ?? holding(record.id)[0] ?? ids().find((l) => raw(l, visit) && !raw(l, visit).movedTo) ?? "";
        return openList(at).put(record);
      }
      if (record.kind === "person") return openList(listFor(record.name)).put(record);
      if (COPIED.includes(record.kind)) return putCopied(record);
      return main().put(record);
    },
    /** Takes something off every list that this person may change. */
    remove(id) { for (const l of holding(id)) if (canWrite(l)) openList(l).remove(id); },
    /** Everything, for looking through. The same id in two lists shows the one that is still there. */
    all() {
      const out = {};
      for (const s of stores()) for (const [id, r] of Object.entries(s.all())) if (!out[id] || (out[id].deleted && !r.deleted)) out[id] = r;
      return out;
    },
    /** True when a visit is in another list now, maybe one this phone doesn't have. */
    moved: (id) => ids().some((l) => raw(l, id)?.movedTo),
    merge: (records) => main().merge(records),
    reload() { others = read(LISTS, []); stores().forEach((s) => s.reload()); },
    onChange(fn) { listeners.add(fn); },
    deviceId: () => main().deviceId(),
    isEmpty: () => stores().every((s) => !Object.values(s.all()).some(isOwn)),

    // ---- People ----
    /** Everyone with visits or added by hand: [{ name, list, shared, canEdit }]. */
    people() {
      const found = new Map();
      for (const l of ids().reverse()) {
        const s = openList(l);
        for (const name of [...s.people().map((p) => p.name), ...s.visits().map((v) => v.patient), ...s.medicines().map((m) => m.person)]) {
          if (slug(name) && !found.has(slug(name))) found.set(slug(name), { name: name.trim(), list: listFor(name), shared: !!listFor(name), canEdit: canWrite(listFor(name)) });
        }
      }
      return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    person: (who) => api.people().find((p) => samePerson(p.name, who)),
    savePerson(name, change = {}) {
      const s = openList(listFor(name));
      const now = s.people().find((p) => samePerson(p.name, name));
      const saved = s.put({ id: `person-${slug(name)}`, kind: "person", name: name.trim(), ...now, ...change });
      if (change.facilityId && change.facilityId !== NO_BUS.id) copyFacility(listFor(name), change.facilityId);
      return saved;
    },
    /** A new name for someone, everywhere it is used. */
    renamePerson(from, to) {
      const l = listFor(from), s = openList(l);
      const now = s.people().find((p) => samePerson(p.name, from));
      if (now && slug(from) !== slug(to)) s.remove(now.id);
      if (now) s.put({ ...now, id: `person-${slug(to)}`, name: to.trim() });
      for (const v of s.visits()) if (samePerson(v.patient, from)) s.put({ ...raw(l, v.id), patient: to.trim() });
      for (const m of s.medicines()) if (samePerson(m.person, from)) s.put({ ...raw(l, m.id), person: to.trim() });
      if (l) saveOthers(others.map((o) => (o.id === l ? { ...o, name: to.trim() } : o)));
    },

    // ---- Lists ----
    listFor,
    listOf: (id) => holding(id)[0] ?? "",
    /** False for something in a list that was shared for looking only. */
    canEdit: (id) => { const has = holding(id); return !has.length || has.some(canWrite); },
    /** False for someone who only looks at other people's lists. */
    canAdd: () => ids().some((l) => canWrite(l) && (l || mainInUse())),
    mainInUse: () => mainInUse(),
    /** Every list: [{ id, name, folder, role }]. The first one's id is "". */
    lists: () => [{ id: "", name: "", folder: mainFolder(), role: roleOf("") }, ...others],
    open: openList,
    setFolder(id, folder) {
      if (id) return saveOthers(others.map((l) => (l.id === id ? { ...l, folder, role: folder?.role || l.role } : l)));
      if (folder) storage.setItem(FOLDER, JSON.stringify(folder)); else storage.removeItem(FOLDER);
      return undefined;
    },
    setRole(id, role) {
      if (id) saveOthers(others.map((l) => (l.id === id ? { ...l, role } : l)));
      else api.setFolder("", { ...mainFolder(), role });
    },
    addList({ folder, name = "", role = "write" }) {
      const id = listIdOf(folder);
      saveOthers(others.some((l) => l.id === id) ? others.map((l) => (l.id === id ? { ...l, folder, role, name: name || l.name } : l)) : [...others, { id, name, folder, role }]);
      return id;
    },
    /** Takes a list off this device. Everyone else keeps it. */
    dropList(id) {
      if (!id) { storage.removeItem(FOLDER); storage.removeItem(KEY); openList("").reload(); } else {
        saveOthers(others.filter((l) => l.id !== id));
        open.delete(id);
        storage.removeItem(`${KEY}.${id}`);
      }
      listeners.forEach((fn) => fn(false, id));
    },
    /** Moves someone, with all their visits and medicines, to a list of their own. */
    movePerson(name, to) {
      const from = listFor(name), s = openList(from);
      if (from === to) return;
      const facility = s.schedule(name).id;
      storage.setItem("dr.backup", JSON.stringify(s.all())); // as it was before, in case something goes wrong
      const t = openList(to);
      const person = s.people().find((p) => samePerson(p.name, name));
      const mine = { visits: s.visits().filter((v) => samePerson(v.patient, name)), medicines: s.medicines().filter((m) => samePerson(m.person, name)) };
      t.put({ id: `person-${slug(name)}`, kind: "person", name: name.trim(), facilityId: facility });
      t.saveSettings({ scheduleId: facility, visitMinutes: s.settings().visitMinutes, patient: name.trim() });
      if (facility !== NO_BUS.id) copyFacility(to, facility);
      for (const r of [...mine.visits, ...mine.medicines]) {
        const { updatedAt, ...rest } = raw(from, r.id);
        t.put({ ...rest, ...(rest.kind === "visit" && { far: !!rest.far || rest.date > lastDeskDay(new Date(updatedAt)) }) });
        needs(to, rest);
        moveAway(r.id, from, to);
      }
      // A pharmacy says who uses it, and that is nobody else's business.
      for (const p of t.pharmacies()) if (p.people) t.put({ ...p, people: name.trim() });
      if (person) s.remove(person.id, to);
    },
    /** What this device holds, in one file. */
    exportAll: () => JSON.stringify({ app: "doctor-visits", version: FORMAT, records: main().all(), lists: others.map((l) => ({ id: l.id, name: l.name, records: openList(l.id).all() })) }, null, 2),
    /** Takes such a file back in, each part to its own list. Parts for a list that is not on this device are left out; resolves to their names. */
    importAll(text) {
      const records = parseExport(text);
      const left = [];
      if (canWrite("")) main().merge(records);
      for (const part of JSON.parse(text).lists || []) {
        if (others.some((l) => l.id === part.id)) { if (canWrite(part.id)) openList(part.id).merge(part.records); } else left.push(String(part.name || "someone"));
      }
      return left;
    },
    newId,
  };
  return api;
}
