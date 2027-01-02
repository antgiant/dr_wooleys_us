/**
 * Bus schedules that facilities keep up to date themselves, in one public file. A phone always asks for the whole file, so nothing
 * shows which place someone lives at. A family's own version of a schedule is never replaced: they are asked first.
 *
 * A facility is a schedule (see schedule.js) with a few more details:
 *   updated: "YYYY-MM-DD", the day it last changed; pending: true while a change waits to be confirmed;
 *   note: a short message; rules: one ride rule on each line; offices: [{ name, specialty, address, phone }] the bus often goes to.
 */
const KEPT = "dr.facilities";
/** The day of the schedules people could have changed before facilities published their own. */
export const FIRST = "2027-01-01";

const text = (x, max) => typeof x === "string" && x.length <= max;
const day = (x) => /^\d{4}-\d\d-\d\d$/.test(x);
const time = (x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const whole = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
const ride = (r) => Array.isArray(r?.days) && r.days.length > 0 && r.days.every((d) => whole(d, 6)) && time(r.first) && time(r.last) && r.first <= r.last
  && Array.isArray(r.areas) && r.areas.length > 0 && r.areas.every((a) => a && text(a, 60));
const version = (v) => day(v?.from) && (v.until === undefined || (day(v.until) && v.until >= v.from)) && Array.isArray(v.rides) && v.rides.every(ride);
export const isFacility = (f) => /^[a-z0-9-]{3,60}$/.test(f?.id) && f.id !== "none" && !!f.name && text(f.name, 80) && whole(f.notice, 336) && whole(f.wait, 240) && day(f.updated)
  && Array.isArray(f.versions) && f.versions.length > 0 && f.versions.every(version) && f.versions.every((v, i) => !i || f.versions[i - 1].from < v.from) && !f.versions[0].until
  && text(f.note ?? "", 300) && text(f.rules ?? "", 1500)
  && (f.offices === undefined || (Array.isArray(f.offices) && f.offices.length <= 300 && f.offices.every((o) => o?.name && text(o.name, 120) && text(o.specialty ?? "", 80) && text(o.address ?? "", 200) && text(o.phone ?? "", 30))));

/** The facilities in the file. One with a mistake in it is left out, so that the others still work. */
export const readFacilities = (data) => (Array.isArray(data?.facilities) ? data.facilities : []).filter(isFacility).map((f) => ({ ...f, kind: "schedule" }));

export function createFacilities(storage, url, fetchFn = (...a) => fetch(...a)) {
  const read = () => { try { return readFacilities(JSON.parse(storage.getItem(KEPT))); } catch { return []; } };
  let list = read();
  return {
    all: () => list,
    find: (id) => list.find((f) => f.id === id),
    /** Gets the newest file. Resolves to true when something changed. */
    async refresh() {
      try {
        const res = await fetchFn(url, { cache: "no-cache" });
        if (!res.ok) return false;
        const next = readFacilities(await res.json());
        if (!next.length || JSON.stringify(next) === JSON.stringify(list)) return false;
        list = next;
        storage.setItem(KEPT, JSON.stringify({ facilities: next }));
        return true;
      } catch { return false; } // no connection: the last copy still works
    },
  };
}
/** True when a facility published something newer than what a family's own version was made from. */
export const hasNewer = (mine, published) => !!published && !!mine?.updatedAt && published.updated > (mine.base || FIRST);
