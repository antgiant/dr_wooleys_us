/**
 * Tells two people when they are about to edit the same thing.
 *
 * While someone has a doctor, visit or bus schedule open for editing, their phone keeps a small file in the shared
 * folder that says so (editing-<device>.json) and touches it now and then. Opening the same thing on the other phone
 * reads those files first. A file nobody has touched for a while is ignored, so a phone that was closed in the middle
 * of an edit does not block the other one for good.
 *
 * Phones' clocks can disagree, so every comparison uses the times OneDrive puts on the files.
 *
 * Someone who asked to be told leaves a second file (waiting-<device>.json) with their name and mobile number. Whoever
 * finishes editing sees it, and can text them even if their app is closed.
 *
 * This is a courtesy between people, not a guarantee. With no connection both can still edit, and the newest change wins.
 */
export const STALE_MS = 150e3;
export const TOUCH_MS = 45e3;
export const WAIT_MS = 12 * 3600e3; // after this long, nobody is still waiting for a text
const isEditFile = (name) => /^editing-[a-z0-9]+\.json$/.test(name);
const isWaitFile = (name) => /^waiting-[a-z0-9]+\.json$/.test(name);

/**
 * files(id): the shared folder that something is in ({ list, read, write }), or null when it is not shared.
 * sameFiles(a, b): whether two things are in the same folder.
 * sync(): brings the shared records up to date in both directions.
 */
export function createEdits({ files, sync, deviceId, name, sameFiles = () => true, clock = () => Date.now() }) {
  const mine = `editing-${deviceId()}.json`;
  const myWait = `waiting-${deviceId()}.json`;
  let waited = ""; // what this phone last left word about
  let held = null; // { id, since, touched }

  /** Writes this phone's file and returns OneDrive's time for it. */
  const put = async (f, data) => (await f.write(mine, JSON.stringify(data)))?.modified ?? 0;

  /** Who else is editing `id`, given OneDrive's current time. */
  async function other(f, id, now) {
    for (const file of await f.list()) {
      if (!isEditFile(file.name) || file.name === mine || now - file.modified > STALE_MS) continue;
      let e;
      try { e = JSON.parse(await f.read(file)); } catch (err) { if (err.auth) throw err; continue; }
      if (e?.id === id) return { name: e.name || "", since: e.since || file.modified, file: file.name };
    }
    return null;
  }

  /** Who asked to be told when `id` is free: [{ name, phone }]. `now` is OneDrive's current time. */
  async function waitingFor(f, id, now) {
    const found = [];
    for (const file of await f.list()) {
      if (!isWaitFile(file.name) || file.name === myWait || now - file.modified > WAIT_MS) continue;
      let w;
      try { w = JSON.parse(await f.read(file)); } catch (err) { if (err.auth) throw err; continue; }
      if (w?.id === id) found.push({ name: String(w.name || ""), phone: String(w.phone || "").replace(/[^\d+]/g, "") });
    }
    return found;
  }

  async function claim(id) {
    const f = files(id);
    const since = await put(f, { id, name: name() });
    const o = await other(f, id, since);
    // If both opened it at the same moment, the file written first keeps it.
    if (o && (o.since < since || (o.since === since && o.file < mine))) {
      await put(f, { id: "" });
      return { ok: false, by: o.name };
    }
    held = { id, since, touched: clock() };
    return { ok: true };
  }

  return {
    holding: () => held?.id || "",
    /** Asks to edit. { ok: true }, or { ok: false, by: name } when the other person is editing it. */
    async start(id) {
      if (!files(id)) return { ok: true };
      try {
        const r = await claim(id);
        if (r.ok) await sync(); // start from the newest version
        return r;
      } catch { return { ok: true }; } // no connection: editing still has to work
    },
    /** Says this phone is still editing. Resolves to false if the other person took over while it was asleep. */
    async touch() {
      if (!held || !files(held.id)) return true;
      try {
        const now = held;
        if (clock() - now.touched > STALE_MS) {
          held = null;
          return (await claim(now.id)).ok;
        }
        await put(files(now.id), { id: now.id, since: now.since, name: name() });
        now.touched = clock();
      } catch { /* try again next time */ }
      return true;
    },
    /** Sends the changes first, so that whoever is waiting gets them. Resolves to the people who asked to be told. */
    async stop() {
      if (!held) return [];
      const { id } = held;
      held = null;
      try {
        await sync();
        const f = files(id);
        if (held || !f) return [];
        return await waitingFor(f, id, await put(f, { id: "" }));
      } catch { return []; } // the file goes stale by itself
    },
    /** Leaves word that this person wants to know when `id` is free. An empty `id` takes it back. */
    async wait(id, phone = "") {
      const at = id || waited;
      waited = id;
      try { await files(at)?.write(myWait, JSON.stringify(id ? { id, name: name(), phone } : { id: "" })); } catch { /* the app still tells them while it is open */ }
    },
    /** True once nobody else is editing `id`; brings in their changes. */
    async isFree(id) {
      try {
        const f = files(id);
        if (!f) return true;
        const now = await put(f, held && files(held.id) && sameFiles(held.id, id) ? { id: held.id, since: held.since, name: name() } : { id: "" });
        if (await other(f, id, now)) return false;
        await sync();
        return true;
      } catch { return false; }
    },
  };
}
