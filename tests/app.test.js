import test from "node:test";
import assert from "node:assert/strict";
process.env.TZ = "America/New_York";
const { DEFAULT_SCHEDULE: BUS, areaFromAddress, areasOf, firstRideDay, fitsBus, holidayOn, readyBy, timesOn, toTime, withNewYear } = await import("../js/schedule.js");
const { createStore, mergeRecords, exportText, parseExport } = await import("../js/store.js");
const { createCalendarLog, eventFor, icsFor, removeLink, setLink } = await import("../js/calendar.js");
const { findInvite, findLink, inviteTo, joinFolder, joinInvited, needsSignIn, signInProblem, oneDriveFiles, shareId, startFolder, syncOnce } = await import("../js/cloud.js");

const NOW = new Date(2026, 11, 23, 16, 0); // Wednesday
const ends = (ymd, area) => { const t = timesOn(BUS, ymd, area, new Date(2026, 10, 1)); return t.length ? [t[0], t.at(-1)] : null; };

test("each area gets exactly the printed days and hours", () => {
  // Mon Dec 7 ... Sun Dec 13, 2026
  const week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
  const all = (last) => ["09:00", last];
  const want = {
    "Longwood": { 0: "15:00", 2: "15:00", 3: "15:00" }, "Altamonte Springs": { 0: "15:00", 2: "15:00", 3: "15:00" },
    "Sanford": { 0: "14:30" }, "Winter Springs": { 0: "14:30" }, "Tuskawilla / Red Bug": { 0: "14:30" }, "Oviedo": { 0: "14:00" },
    "Lake Mary": { 0: "14:30", 2: "14:30" }, "Winter Park": { 2: "14:30", 3: "14:30" }, "Maitland": { 2: "14:30", 3: "14:30" },
    "Orlando": { 2: "14:30", 3: "14:30" }, "Apopka": { 3: "14:30" },
  };
  assert.deepEqual(Object.keys(want).sort(), areasOf(BUS));
  for (const [area, days] of Object.entries(want)) week.forEach((d, i) => assert.deepEqual(ends(d, area), days[i] ? all(days[i]) : null, `${area} ${d}`));
});

test("nothing after 2:00 is offered from January 1, 2027", () => {
  for (const area of areasOf(BUS)) for (const d of ["2027-01-04", "2027-01-06", "2027-01-07"]) assert.ok((ends(d, area)?.[1] ?? "14:00") === "14:00", `${area} ${d}`);
  assert.equal(ends("2026-12-30", "Longwood")[1], "15:00");
  assert.equal(ends("2026-12-30", "Orlando")[1], "14:30");
});
test("a schedule edited before the new hours were known gets them, and one edited since is left alone", () => {
  const old = { ...BUS, name: "Mine", versions: [BUS.versions[0], { from: "2027-02-01", until: "2027-02-05", rides: [] }] };
  const given = withNewYear({ ...old, updatedAt: Date.UTC(2026, 11, 24, 12) });
  assert.deepEqual(given.versions.map((v) => v.from), ["2026-07-30", "2027-01-01", "2027-02-01"]);
  assert.equal(withNewYear({ ...old, updatedAt: Date.UTC(2026, 11, 25) }).versions.length, 2);
  assert.equal(withNewYear({ ...old, id: "other", updatedAt: 1 }).versions.length, 2);
});

test("24 hours' notice is enforced to the minute", () => {
  const now = new Date(2027, 0, 5, 10, 5);
  assert.equal(timesOn(BUS, "2027-01-06", "Longwood", now)[0], "10:15");
  assert.equal(firstRideDay(BUS, "Longwood", new Date(2027, 0, 5, 15, 1)), "2027-01-07");
  assert.deepEqual(timesOn(BUS, "2026-12-21", "Longwood", NOW), []);
});

test("area comes from the city, not the street", () => {
  assert.equal(areaFromAddress(areasOf(BUS), "100 Lake Mary Blvd, Sanford, FL"), "Sanford");
  assert.equal(areaFromAddress(areasOf(BUS), "5 Red Bug Lake Rd"), "Tuskawilla / Red Bug");
  assert.equal(areaFromAddress(areasOf(BUS), "1 Main St, Tampa"), "");
});

test("ready time and holidays", () => {
  assert.equal(toTime(readyBy(BUS, "2027-01-04", "09:00")), "08:00");
  assert.equal(holidayOn("2027-11-25"), "Thanksgiving");
  assert.equal(holidayOn("2027-05-31"), "Memorial Day");
  assert.equal(holidayOn("2027-01-04"), "");
});

const visit = { id: "v1", date: "2027-03-15", time: "10:15", doctorName: "Dr. O'Neil & Sons", specialty: "Heart", address: "1 Main St\nLongwood, FL", phone: "407-555-0100" };
test("shortcut link carries the event, with the right offset after the clocks change", () => {
  const u = new URL(setLink("Schedule Doctor Visit", eventFor(visit, BUS)));
  assert.equal(u.searchParams.get("name"), "Schedule Doctor Visit");
  const p = JSON.parse(u.searchParams.get("text"));
  assert.equal(p.start, "2027-03-15T13:15:00.000Z");
  assert.equal(p.end, "2027-03-15T15:15:00.000Z");
  assert.equal(p.alert, "2027-03-15T12:15:00.000Z");
  assert.equal(p.title, "Out Front 9:15, Dr. O'Neil & Sons 10:15");
  assert.equal(eventFor({ ...visit, patient: "Pat" }, BUS).title, "Pat: Out Front 9:15, Dr. O'Neil & Sons 10:15");
  assert.equal(eventFor({ ...visit, patient: "Pat", reason: "Yearly checkup" }, BUS).title, "Pat: Yearly checkup, Out Front 9:15, Dr. O'Neil & Sons 10:15");
  const own = eventFor({ ...visit, patient: "Pat", special: true }, BUS);
  assert.deepEqual([own.title, own.start.toISOString(), own.alert.toISOString()], ["Pat: Dr. O'Neil & Sons 10:15", "2027-03-15T14:15:00.000Z", "2027-03-15T13:15:00.000Z"]);
  assert.doesNotMatch(own.notes, /bus|false/);
  const home = eventFor({ ...visit, patient: "Pat", address: "At Home" }, BUS);
  assert.deepEqual([home.title, home.start.toISOString()], ["Pat: At Home, Dr. O'Neil & Sons 10:15", "2027-03-15T14:15:00.000Z"]);
  assert.doesNotMatch(home.notes, /bus|false/);
  assert.equal(home.location, "At Home");
  const street = eventFor({ ...visit, address: "At Home\n1 Test St" }, BUS);
  assert.deepEqual([street.title, street.location], ["At Home, Dr. O'Neil & Sons 10:15", "1 Test St"]);
  assert.match(p.notes, /9:15 AM/);
  assert.equal(p.action, "set");
  assert.ok(p.notes.includes(p.code), "the shortcut finds the event by the code in its notes");
  assert.deepEqual(JSON.parse(new URL(removeLink("X", visit.id)).searchParams.get("text")), { action: "remove", code: p.code });
});
test("calendar file is well formed", () => {
  const ics = icsFor(visit, eventFor(visit, BUS));
  assert.match(ics, /DTSTART:20270315T131500Z/);
  assert.match(ics, /LOCATION:1 Main St\\nLongwood\\, FL/);
  assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
});

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
test("newest change wins and deletions stick", () => {
  const a = { x: { id: "x", kind: "doctor", updatedAt: 1, name: "old" } };
  const b = { x: { id: "x", kind: "doctor", updatedAt: 2, deleted: true } };
  assert.deepEqual(mergeRecords(a, b), mergeRecords(b, a));
  assert.equal(mergeRecords(a, b).x.deleted, true);
});
test("a failed save leaves the old data in place", () => {
  const m = memory(); const s = createStore(m);
  s.put({ id: "a", kind: "visit", date: "1", time: "1" });
  m.setItem = () => { throw new Error("full"); };
  assert.throws(() => s.put({ id: "b", kind: "visit", date: "1", time: "1" }));
  assert.equal(s.visits().length, 1);
});
test("export round trip, and other files are refused", () => {
  const s = createStore(memory()); s.put({ id: "a", kind: "doctor", specialty: "Eyes", name: "A", offices: [] });
  const t = createStore(memory()); t.merge(parseExport(exportText(s)));
  assert.equal(t.doctors()[0].name, "A");
  assert.throws(() => parseExport("{}"), /not a Doctor Visits/);
});

const { createEdits, STALE_MS } = await import("../js/edits.js");

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => body });
function fakeOneDrive() {
  const files = {};
  return async (url, init) => {
    if (/\/children/.test(url)) return reply({ value: Object.keys(files).map((name) => ({ name })) });
    const name = url.match(/items\/F:\/(.+):\/content/)[1];
    if (init.method === "PUT") { files[name] = init.body; return reply({}); }
    return reply(files[name]);
  };
}
const FOLDER = { driveId: "D", itemId: "F" };
test("two devices end up with the same records", async () => {
  const files = oneDriveFiles(fakeOneDrive(), async () => "token", FOLDER);
  const a = createStore(memory()), b = createStore(memory());
  a.put({ id: "a", kind: "doctor", specialty: "Eyes", name: "A", offices: [] });
  b.put({ id: "b", kind: "doctor", specialty: "Skin", name: "B", offices: [] });
  await syncOnce(a, files); await syncOnce(b, files); await syncOnce(a, files);
  assert.equal(a.doctors().length, 2);
  b.remove("a"); await syncOnce(b, files); await syncOnce(a, files);
  assert.deepEqual(a.all(), b.all());
  assert.equal(a.doctors().length, 1);
});
test("an expired sign-in is reported as one", async () => {
  await assert.rejects(syncOnce(createStore(memory()), oneDriveFiles(async () => reply({}, 401), async () => "t", FOLDER)), (e) => e.auth === true);
});
test("only connection problems avoid the sign-in prompt", () => {
  for (const c of ["invalid_grant", "interaction_required", "no_tokens_found"]) assert.equal(needsSignIn({ errorCode: c }), true, c);
  for (const c of ["no_network_connectivity", "post_request_failed", "network_error", "endpoints_resolution_error"]) assert.equal(needsSignIn({ errorCode: c }), false, c);
});
test("two people changing different things at once both keep their change", async () => {
  const files = oneDriveFiles(fakeOneDrive(), async () => "token", FOLDER);
  const first = createStore(memory()), second = createStore(memory());
  first.put({ id: "d", kind: "doctor", specialty: "Eyes", name: "A", offices: [] });
  await syncOnce(first, files); await syncOnce(second, files);
  first.put({ id: "v", kind: "visit", date: "2027-01-04", time: "10:00" });
  second.put({ ...second.get("d"), name: "A. New" });
  await Promise.all([syncOnce(first, files), syncOnce(second, files)]);
  await syncOnce(first, files); await syncOnce(second, files);
  assert.deepEqual(first.all(), second.all());
  assert.equal(first.get("d").name, "A. New");
  assert.equal(second.visits().length, 1);
});
test("a shared file is only fetched again once it has changed", async () => {
  const kept = {};
  let tag = 0, reads = 0;
  const files = {
    list: async () => Object.entries(kept).map(([name, f]) => ({ name, tag: f.tag })),
    read: async (f) => { reads++; return kept[f.name].text; },
    write: async (name, text) => (kept[name] = { text, tag: `t${++tag}` }),
  };
  const first = createStore(memory()), second = createStore(memory());
  const seen = new Map();
  first.put({ id: "a", kind: "doctor", specialty: "Eyes", name: "A", offices: [] });
  second.put({ id: "b", kind: "doctor", specialty: "Skin", name: "B", offices: [] });
  await syncOnce(second, files);
  await syncOnce(first, files, seen);
  assert.equal(reads, 1);
  await syncOnce(first, files, seen);
  assert.deepEqual([reads, tag], [1, 2]);
  second.put({ ...second.get("b"), name: "B. New" });
  await syncOnce(second, files);
  reads = 0;
  await syncOnce(first, files, seen);
  assert.deepEqual([reads, first.get("b").name], [1, "B. New"]);
  first.put({ ...first.get("a"), name: "A. New" });
  await syncOnce(first, files, seen);
  await syncOnce(second, files);
  assert.equal(second.get("a").name, "A. New");
});
test("starting a list reuses the folder, or makes it once", async () => {
  const item = { id: "F", parentReference: { driveId: "D" }, webUrl: "https://onedrive.live.com/x", folder: {} };
  let made = 0;
  const none = async (url, init) => (init.method === "POST" ? (made++, reply(item, 201)) : reply({}, 404));
  assert.deepEqual(await startFolder(none, "t"), { driveId: "D", itemId: "F", url: item.webUrl, mine: true, isNew: true });
  await startFolder(async (url, init) => { assert.notEqual(init.method, "POST"); return reply(item); }, "t");
  assert.equal(made, 1);
});
test("joining needs a folder link this account can open", async () => {
  const item = { id: "F", parentReference: { driveId: "D" }, folder: {} };
  assert.equal((await joinFolder(async () => reply(item), "t", "https://1drv.ms/f/a")).mine, false);
  await assert.rejects(joinFolder(async () => reply({}, 403), "t", "https://1drv.ms/f/a"), /could not be opened/);
  await assert.rejects(joinFolder(async () => reply({ ...item, folder: undefined }), "t", "https://1drv.ms/f/a"), /for a file/);
  assert.equal(findLink("Patty shared a folder: https://1drv.ms/f/c/abc?e=1 with you"), "https://1drv.ms/f/c/abc?e=1");
  assert.equal(findLink("https://example.com/1drv.ms/"), "");
  assert.match(shareId("https://1drv.ms/f/a?>~~"), /^u![\w-]+$/);
});
test("each phone knows which of its own calendar events are out of date", () => {
  const log = createCalendarLog(memory());
  const now = new Date(2027, 2, 1);
  assert.equal(log.state(visit), "none");
  log.sent(visit, false);
  assert.equal(log.state(visit), "undone", "marked by hand as not there");
  log.confirm(visit.id);
  assert.equal(log.state(visit), "current");
  log.sent(visit);
  assert.equal(log.state(visit), "current", "sent counts as added");
  assert.equal(log.state({ ...visit, time: "11:00" }), "old");
  assert.deepEqual(log.leftovers(() => true, now), []);
  assert.equal(log.leftovers(() => false, now)[0].id, visit.id);
  assert.deepEqual(log.leftovers(() => false, new Date(2027, 3, 1)), []);
  log.forget(visit.id);
  assert.deepEqual(log.leftovers(() => false, now), []);
});
test("new hours take over on their start date", () => {
  const bus = { ...BUS, versions: [...BUS.versions, { from: "2027-02-01", rides: [{ days: [2, 5], first: "10:00", last: "12:00", areas: ["Longwood", "Heathrow"] }] }] };
  const now = new Date(2027, 0, 1);
  assert.equal(timesOn(bus, "2027-01-27", "Longwood", now).at(-1), "14:00"); // Wednesday, old hours
  assert.deepEqual(timesOn(bus, "2027-02-03", "Longwood", now), []); // Wednesday, new hours
  assert.deepEqual([timesOn(bus, "2027-02-05", "Longwood", now)[0], timesOn(bus, "2027-02-05", "Longwood", now).at(-1)], ["10:00", "12:00"]);
  assert.ok(areasOf(bus).includes("Heathrow") && areasOf(bus).includes("Oviedo"));
});
test("the built-in schedule is used until edited, and another can be chosen", () => {
  const s = createStore(memory());
  assert.equal(s.schedule(), BUS);
  s.put({ ...BUS, name: "Edited", wait: 30 });
  assert.equal(s.schedules().length, 1);
  assert.equal(toTime(readyBy(s.schedule(), "2027-01-04", "09:00")), "08:30");
  s.put({ ...BUS, id: "other", name: "Other place" });
  s.put({ ...s.settings(), id: "settings", kind: "settings", scheduleId: "other" });
  assert.equal(s.schedule().name, "Other place");
  s.remove("other");
  assert.equal(s.schedule().name, "Edited");
});

/** A shared folder with OneDrive's clock, which runs an hour ahead of the phones here. */
function sharedFolder() {
  const files = new Map();
  const f = {
    now: 3600e3,
    list: async () => [...files].map(([name, x]) => ({ name, modified: x.modified })),
    read: async ({ name }) => files.get(name).text,
    write: async (name, text) => { f.now += 1; files.set(name, { text, modified: f.now }); return { modified: f.now }; },
  };
  return f;
}
const editor = (f, id, extra) => createEdits({ files: () => f, sync: async () => {}, deviceId: () => id, name: () => id.toUpperCase(), ...extra });

test("the second person to open something is told who has it, until they finish", async () => {
  const f = sharedFolder(), a = editor(f, "a"), b = editor(f, "b");
  assert.deepEqual(await a.start("doc"), { ok: true });
  assert.deepEqual(await b.start("doc"), { ok: false, by: "A" });
  assert.deepEqual(await b.start("other"), { ok: true });
  await b.stop();
  assert.equal(await b.isFree("doc"), false);
  await a.stop();
  assert.equal(await b.isFree("doc"), true);
  assert.deepEqual(await b.start("doc"), { ok: true });
});
test("opening it at the same moment lets exactly one in", async () => {
  for (let i = 0; i < 20; i++) {
    const f = sharedFolder();
    const slow = (x) => ({ ...f, list: async () => { const l = await f.list(); await new Promise((r) => setTimeout(r, x)); return l; }, write: f.write });
    const r = await Promise.all([editor(slow(i % 3), "a").start("doc"), editor(slow(i % 2), "b").start("doc")]);
    assert.equal(r.filter((x) => x.ok).length, 1);
  }
});
test("a phone that was closed stops blocking, and learns it lost its turn", async () => {
  let time = 0;
  const f = sharedFolder(), a = editor(f, "a", { clock: () => time }), b = editor(f, "b");
  await a.start("doc");
  f.now += STALE_MS - 10; time += STALE_MS - 10;
  assert.equal(await a.touch(), true);
  f.now += STALE_MS - 10;
  assert.equal((await b.start("doc")).ok, false, "touching keeps the turn");
  f.now += STALE_MS; time += 2 * STALE_MS;
  assert.equal((await b.start("doc")).ok, true);
  assert.equal(await a.touch(), false);
  assert.equal(a.holding(), "");
});
test("without a connection or a shared folder, editing still works", async () => {
  const down = { list: async () => { throw new Error("offline"); }, write: async () => { throw new Error("offline"); } };
  assert.deepEqual(await editor(down, "a").start("doc"), { ok: true });
  assert.deepEqual(await editor(null, "a").start("doc"), { ok: true });
});
test("special hours end by themselves, and can mean no rides", () => {
  const bus = { ...BUS, versions: [...BUS.versions, { from: "2027-01-11", until: "2027-01-15", rides: [] }] };
  const now = new Date(2027, 0, 1);
  assert.ok(timesOn(bus, "2027-01-07", "Longwood", now).length);
  assert.deepEqual(timesOn(bus, "2027-01-13", "Longwood", now), []);
  assert.ok(timesOn(bus, "2027-01-18", "Longwood", now).length);
});
test("whoever finishes learns who asked to be told, and how to text them", async () => {
  const f = sharedFolder(), a = editor(f, "a"), b = editor(f, "b");
  await a.start("doc");
  await b.wait("doc", "(407) 555-0100");
  assert.deepEqual(await a.stop(), [{ name: "B", phone: "4075550100" }]);
  await a.start("other");
  assert.deepEqual(await a.stop(), [], "only for what they asked about");
  await b.wait("");
  await a.start("doc");
  assert.deepEqual(await a.stop(), []);
});
test("the calendar step says what changed", () => {
  const log = createCalendarLog(memory());
  const v = { id: "v", doctorName: "Dr. A", date: "2027-01-04", time: "09:00", address: "1 A St" };
  log.sent(v);
  assert.equal(log.changed({ ...v, time: "10:00" }), "time");
  assert.equal(log.changed({ ...v, date: "2027-01-06", time: "10:00" }), "day and time");
  assert.equal(log.changed({ ...v, address: "2 B St" }), "office");
  assert.equal(log.state({ ...v, reason: "" }), log.state(v), "an empty reason changes nothing");
  assert.equal(log.state({ ...v, reason: "Checkup" }), "old");
  assert.equal(log.changed({ ...v, reason: "Checkup" }), "reason");
});

const { LABS, labsToAdd } = await import("../js/labs.js");
test("each schedule has its own front desk number", () => {
  const s = createStore(memory());
  s.put({ id: "settings", kind: "settings", frontDesk: "407-555-0100" }); // saved by an older copy of the app
  assert.equal(s.frontDesk(BUS.id).phone, "407-555-0100");
  assert.deepEqual(s.frontDesk("other"), { phone: "", email: "" });
  s.put({ id: "desk-other", kind: "desk", phone: "407-555-0199" });
  s.put({ id: `desk-${BUS.id}`, kind: "desk", phone: "" });
  assert.equal(s.frontDesk("other").phone, "407-555-0199");
  assert.equal(s.frontDesk(BUS.id).phone, "", "clearing it does not bring the old one back");
});
test("lab offices are offered once, and join a lab someone already typed in", () => {
  const { offices } = LABS[BUS.id];
  assert.ok(offices.every((o) => o.area === "none" || areasOf(BUS).includes(o.area)));
  assert.equal(labsToAdd("other", []), null);
  const added = labsToAdd(BUS.id, []);
  assert.equal(added.offices.length, 5);
  assert.equal(labsToAdd(BUS.id, [{ ...added, offices: added.offices.slice(1) }]), null);
  const typed = { id: "x", kind: "doctor", name: "Quest", specialty: "Blood work", offices: [{ id: "o", address: "Orienta", phone: "(407) 265-2712" }] };
  const joined = labsToAdd(BUS.id, [typed]);
  assert.equal(joined.id, "x");
  assert.equal(joined.specialty, "Blood work");
  assert.equal(joined.offices.length, 5);
  assert.equal(joined.offices[0].id, "o");
  assert.equal(labsToAdd(BUS.id, [{ ...typed, name: "", practice: "Quest Diagnostics" }]).id, "x");
});
test("the practice name goes into the calendar event when there is one", () => {
  const v = { id: "v", doctorName: "Dr. A", specialty: "Eyes", date: "2027-01-04", time: "09:00", address: "1 A St" };
  assert.match(eventFor({ ...v, practice: "Sample Eye Center" }, BUS).notes, /\nSample Eye Center\n/);
  assert.match(eventFor(v, BUS).notes, /^Be out front/);
});
test("the version number is the same everywhere", async () => {
  const { readFile } = await import("node:fs/promises");
  const { CONFIG } = await import("../js/config.js");
  assert.ok((await readFile(new URL("../get.html", import.meta.url), "utf8")).includes(`${encodeURIComponent(CONFIG.shortcutName)}.shortcut`));
  assert.match(await readFile(new URL("../sw.js", import.meta.url), "utf8"), new RegExp(`VERSION = ${CONFIG.version};`));
});

const { hasRide, rideEmail, rideKey } = await import("../js/calendar.js");
test("the front desk email lists every coming visit by date, with a heading on what changed", () => {
  const visit = (date, time, extra) => ({ doctorName: "Dr. A & B", specialty: "Eyes", patient: "Pat", date, time, address: "1 Test St\nLongwood, FL", phone: "407-555-0102", was: null, ...extra });
  const asTold = (v) => ({ ...v, was: { date: v.date, time: v.time, address: v.address, patient: v.patient, special: !!v.special } });
  const told = asTold(visit("2027-01-06", "09:00"));
  const moved = visit("2027-01-11", "10:15", { was: { ...told.was, date: "2027-01-07", time: "09:30" } });
  const special = visit("2027-01-12", "16:30", { patient: "Lee", special: true });
  const read = (...args) => { const u = new URL(rideEmail("desk@example.com", ...args)); return { to: u.pathname, subject: u.searchParams.get("subject"), body: u.searchParams.get("body").replaceAll("\r\n", "\n") }; };
  const m = read([told, visit("2027-01-14", "11:00", { patient: "Lee", practice: "Sample Eye Center" }), special, moved], [{ doctorName: "Dr. C", was: { date: "2027-01-13", time: "13:00", patient: "Pat" } }], "Pat Sample, Apt 1");
  assert.equal(m.to, "desk@example.com");
  assert.equal(m.subject, "Doctor rides for Pat Sample, Apt 1: NEW Jan 14 at 11:00 AM; CHANGED Jan 11 at 10:15 AM; TRANSPORTATION NEEDED Jan 12 at 4:30 PM; CANCELLED Jan 13 at 1:00 PM");
  assert.equal(m.body, `Hello,

These are all of our doctor visits in the next two months that need a ride, in order of date. The ones with no heading have not changed.

Wednesday, January 6, 2027 at 9:00 AM
Pat: Dr. A & B (Eyes)
1 Test St, Longwood, FL
Office phone: (407) 555-0102

*** CHANGED ***
Monday, January 11, 2027 at 10:15 AM (was Thursday, January 7, 2027 at 9:30 AM)
Pat: Dr. A & B (Eyes)
1 Test St, Longwood, FL
Office phone: (407) 555-0102

*** TRANSPORTATION NEEDED ***
Tuesday, January 12, 2027 at 4:30 PM
Lee: Dr. A & B (Eyes)
1 Test St, Longwood, FL
Office phone: (407) 555-0102
This couldn't be scheduled at a different time. Are you able to accommodate it?

*** CANCELLED ***
Wednesday, January 13, 2027 at 1:00 PM
Pat: Dr. C
No ride is needed.

*** NEW ***
Thursday, January 14, 2027 at 11:00 AM
Lee: Dr. A & B (Eyes)
Sample Eye Center
1 Test St, Longwood, FL
Office phone: (407) 555-0102

Please let me know that the rides are set.

Thank you
Pat Sample, Apt 1`);
  assert.match(read([{ ...told, address: "2 New St" }]).body, /CHANGED[^]*2 New St \(was 1 Test St, Longwood, FL\)/);
  const renamed = read([{ ...told, patient: "Lee" }]);
  assert.match(renamed.subject, /^Doctor rides$/, "a new name is nothing the front desk has to hear");
  assert.match(renamed.body, /Lee: Dr\. A/);
  assert.doesNotMatch(renamed.body, /CHANGED|was Pat/);
  assert.match(read([{ ...told, special: true }]).body, /TRANSPORTATION NEEDED[^]*regular ride for this visit is no longer needed/);
  assert.match(read([{ ...told, was: { ...told.was, special: true } }]).subject, /CHANGED/);
  const riding = asTold({ ...special, ride: rideKey(special) });
  assert.match(read([riding]).body, /Nothing has changed[^]*Special bus ride, already confirmed\./);
  assert.equal(eventFor(riding, BUS).title, "Lee: Out Front 3:30, Dr. A & B 4:30");
  assert.equal(hasRide({ ...riding, time: "15:00" }), false, "a ride is only good for the time it was agreed for");
  const same = read([told, asTold(special)]);
  assert.equal(same.subject, "Doctor rides");
  assert.match(same.body, /Nothing has changed[^]*outside the regular bus schedule/);
  assert.doesNotMatch(same.body, /\*\*\*|accommodate|undefined|null/);
});

const { additionsIn, doctorsIn, fixed, fixesFor, newOffices, newVisits, sameDoctor } = await import("../js/contacts.js");
test("doctors are read from a contacts file, wherever the details were typed", () => {
  const card = (...lines) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD"].join("\r\n");
  const areaOf = (city) => areaFromAddress(areasOf(BUS), city);
  const [heart, hand, past, clinic, bare] = doctorsIn([
    card("N:Sample;Dr Ann;;;", "FN:Dr Ann Sample", "ORG:Cardiologist - FAX 407-555-0109;", "TEL;type=CELL;type=pref:(407) 555-0101",
      "ADR;type=HOME;type=pref:;;1 Sanford Ave;Longwood;FL;32750;United States", "ADR;type=HOME:;;1 Sanford Ave\\nSuite 2;Longwood;FL;32750;United States", "NOTE:Lee likes the parking"),
    card("FN:Dr Bo Sample", "ORG:Sample Hand Surgery\\, Inc.;", "TEL;type=WORK;type=FAX;type=pref:407-555-0110", "TEL;type=WORK;type=VOICE:407-555-01", " 02", "item1.ADR:;;2 Test St;Tampa;FL;33601;United States"),
    card("FN:Dr Cy Sample", "TEL:407-555-0103", "NOTE:Eye dr (not current)"),
    card("FN:Sample Imaging", "ORG:Sample Imaging;"),
    card("TEL:407-555-0104"),
  ].join("\r\n"), areaOf);
  assert.deepEqual(heart, { name: "Dr Ann Sample", practice: "", specialty: "Cardiologist", offices: [{ address: "1 Sanford Ave\nSuite 2\nLongwood, FL 32750", area: "Longwood", phone: "(407) 555-0101" }], current: true });
  assert.deepEqual([hand.practice, hand.specialty, hand.offices[0].phone, hand.offices[0].area], ["Sample Hand Surgery, Inc.", "Hand Surgeon", "407-555-0102", "none"]);
  assert.deepEqual([past.specialty, past.current, past.offices[0].phone], ["Eye Doctor", false, "407-555-0103"]);
  assert.deepEqual([clinic.name, clinic.practice, clinic.specialty], ["", "Sample Imaging", "Imaging"]);
  assert.equal(bare, undefined);
  assert.deepEqual(doctorsIn("not a contacts file"), []);
  assert.ok(sameDoctor({ name: "Dr. Ann Sample" }, heart) && !sameDoctor(hand, heart));
});

test("a prepared list adds only what is missing and leaves later changes alone", () => {
  assert.equal(additionsIn("BEGIN:VCARD"), null);
  assert.equal(additionsIn(JSON.stringify({ app: "doctor-visits", records: {} })), null, "a copy is not a list to add");
  const list = additionsIn(JSON.stringify({ app: "doctor-visits", additions: { fixes: [{ doctor: "Dr Ann Sample", field: "practice", from: "Old", to: "New" }], visits: [{ id: "v1", doctor: "Dr Ann Sample", date: "2027-01-06", time: "10:00" }] } }));
  assert.deepEqual(list.doctors, []);
  const ann = { id: "a", name: "Dr. Ann Sample", practice: "Old" };
  assert.deepEqual(fixesFor(list.fixes, [ann]).map((f) => [f.doctor.id, f.to]), [["a", "New"]]);
  assert.deepEqual(fixesFor(list.fixes, [{ ...ann, practice: "Mine" }]), []);
  assert.equal(newVisits(list.visits, []).length, 1);
  assert.equal(newVisits(list.visits, [{ id: "x", doctorName: "Dr. Ann Sample", date: "2027-01-06", time: "09:30" }]).length, 0);
  assert.equal(newVisits(list.visits, [{ id: "x", doctorName: "Dr. Ann Sample", date: "2027-01-07", time: "10:00" }]).length, 1);
});

test("a failed sign-in shows Microsoft's reason", () => {
  assert.equal(signInProblem(new Error("That link is for a file.")), "That link is for a file.");
  const e = (errorCode, errorMessage) => Object.assign(new Error(`${errorCode}: ${errorMessage}`), { errorCode, errorMessage });
  assert.equal(signInProblem(e("access_denied", "AADSTS65004: User declined. Trace ID: 1 Timestamp: 2")), "Sign-in did not finish. Reason: AADSTS65004: User declined. (access_denied)");
  assert.match(signInProblem(e("invalid_client", "Error(s): 70002 - Timestamp: 2")), /Single-page application, not Web/);
  assert.match(signInProblem(e("invalid_request", "AADSTS9002326: Cross-origin")), /Single-page application, not Web/);
});

test("a visit fits the bus schedule by the hours for its own day and town", () => {
  assert.ok(fitsBus(BUS, "2026-12-28", "15:00", "Longwood")); // Monday
  assert.ok(fitsBus(BUS, "2026-12-28", "10:20", "Longwood"), "any minute within the hours");
  assert.ok(!fitsBus(BUS, "2027-01-04", "15:00", "Longwood"), "the hours are shorter from January 1");
  assert.ok(!fitsBus(BUS, "2026-12-29", "10:00", "Longwood"), "no bus on Tuesday");
  assert.ok(!fitsBus(BUS, "2026-12-28", "10:00", "none"));
});

test("doctors are in order of specialty, then last name", async () => {
  const { filedUnder, inOrder } = await import("../js/store.js");
  assert.equal(filedUnder({ name: "Dr. Ann B. Sample, MD" }), "sample ann b");
  assert.equal(filedUnder({ name: "Dr Test C. Sample de la Test" }), "sample de la test test c");
  assert.equal(filedUnder({ name: "Dr Sample" }), "sample");
  assert.equal(filedUnder({ name: "Pat Example APRN" }), "example pat");
  assert.equal(filedUnder({ name: "", practice: "The Test Clinic" }), "test clinic");
  const d = (specialty, name, practice = "") => ({ specialty, name, practice });
  const list = [d("", "Dr. Aa"), d("Heart", "Dr. Ann Young"), d("heart", "Zed Adams, APRN"), d("Heart", "", "Medium Clinic"), d("Eyes", "Dr. Zz")];
  assert.deepEqual(list.sort(inOrder).map((x) => x.name || x.practice), ["Dr. Zz", "Zed Adams, APRN", "Medium Clinic", "Dr. Ann Young", "Dr. Aa"]);
});

test("alternate transportation has no out front time, and the calendar notices only when that changes the event", async () => {
  const { noBus, outFront } = await import("../js/calendar.js");
  const v = { id: "o", date: "2027-01-05", time: "15:00", address: "1 Test St\nWinter Park, FL", doctorName: "Dr. Sample", specialty: "Ears" };
  const alternate = { ...v, alternate: true };
  assert.ok(noBus(alternate) && !noBus(v));
  assert.equal(outFront(alternate, BUS), null);
  assert.equal(eventFor(alternate, BUS).title, "Dr. Sample 3:00");
  const kept = {};
  const log = createCalendarLog({ getItem: (k) => kept[k] ?? null, setItem: (k, x) => { kept[k] = x; } });
  log.sent(v);
  assert.equal(log.state(alternate), "old");
  assert.equal(log.changed(alternate), "bus ride");
  log.sent({ ...v, special: true });
  assert.equal(log.state({ ...alternate, special: true }), "current");
});

test("a coming visit shows corrections to its doctor, and a past one stays as it was", async () => {
  const { upToDate } = await import("../js/store.js");
  const v = { id: "v", date: "2027-01-06", doctorName: "Dr. Smaple", practice: "", specialty: "Heart", address: "1 Test St", phone: "1" };
  const d = { name: "Dr. Sample", practice: "Test Group", specialty: "Heart and Lungs", offices: [{ address: "1 Test St", phone: "2" }] };
  const now = upToDate(v, d, "2027-01-06");
  assert.deepEqual([now.doctorName, now.practice, now.specialty, now.phone, now.address], ["Dr. Sample", "Test Group", "Heart and Lungs", "2", "1 Test St"]);
  assert.equal(upToDate(v, d, "2027-01-07"), v);
  assert.equal(upToDate(v, undefined, "2027-01-06"), v);
  assert.equal(upToDate({ ...v, address: "9 Old St" }, d, "2027-01-06").phone, "1");
});

test("an invitation reaches the shared folder, and is accepted through its link when it has to be", async () => {
  const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
  const folder = { driveId: "D!1", itemId: "I!1", url: "https://onedrive.live.com/x" };
  let sent;
  const end = await inviteTo(async (url, init) => { sent = [url, JSON.parse(init.body)]; return reply({ value: [{ link: { webUrl: "https://1drv.ms/f/z" } }] }); }, "t", folder, "a@example.com");
  assert.match(sent[0], /drives\/D!1\/items\/I!1\/invite$/);
  assert.deepEqual([sent[1].recipients, sent[1].roles, sent[1].requireSignIn], [[{ email: "a@example.com" }], ["write"], true]);
  const invite = findInvite(`Join our list. Sign in with a@example.com: https://site.example/${end}`);
  assert.deepEqual(invite, { d: "D!1", i: "I!1", u: ["https://1drv.ms/f/z", "https://onedrive.live.com/x"] });
  assert.equal(findInvite("#/join/nonsense"), null);
  const item = { id: "I!1", folder: {}, webUrl: "w", parentReference: { driveId: "D!1" } };
  assert.deepEqual(await joinInvited(async () => reply(item), "t", invite), { driveId: "D!1", itemId: "I!1", url: "w", mine: false });
  const asked = [];
  await joinInvited(async (url) => { asked.push(url); return url.includes("/shares/") ? reply(item) : reply({}, 403); }, "t", invite);
  assert.equal(asked.length, 2);
  await assert.rejects(joinInvited(async () => reply({}, 404), "t", invite), /email that was invited/);
  await assert.rejects(inviteTo(async () => reply({}, 400), "t", folder, "x"), /could not invite/);
});

test("a prepared list fills blanks and adds offices without replacing what someone typed", () => {
  const ann = { id: "a", name: "Dr. Ann Sample", offices: [{ id: "1", address: "1 Test St\nLongwood, FL 32750", phone: "407-555-0101" }, { id: "2", address: "5 Test Ave\nTampa, FL", phone: "" }] };
  const fix = (x) => fixesFor([{ doctor: "Dr Ann Sample", from: "", ...x }], [ann]);
  assert.equal(fix({ field: "practice", to: "Sample Heart" }).length, 1, "a practice that was never filled in");
  const [phone] = fix({ office: "5 Test Avenue\nTampa, FL 33601", field: "phone", to: "813-555-0102" });
  assert.deepEqual(fixed(ann, phone).offices.map((o) => o.phone), ["407-555-0101", "813-555-0102"]);
  assert.deepEqual(fix({ office: "1 Test St\nLongwood, FL 32750", field: "phone", to: "x" }), [], "someone typed a number");
  const add = (address) => newOffices([{ doctor: "Dr Ann Sample", id: "n", address, area: "none", phone: "" }], [ann]).length;
  assert.deepEqual([add("1 Test Street\nSuite 4\nLongwood, FL 32750"), add("1 Other Rd\nOrlando, FL 32801"), add("9 Test St\nLongwood, FL 32750")], [0, 1, 1]);
});

test("a second number is kept beside the main one, and faxes are left out", () => {
  const card = (...tel) => doctorsIn(["BEGIN:VCARD", "FN:Dr Ann Sample", ...tel, "ADR:;;1 Test St;Longwood;FL;32750;", "END:VCARD"].join("\r\n"))[0].offices[0];
  const two = card("TEL;type=FAX;type=pref:407-555-0109", "TEL;type=WORK;type=pref:407-555-0101", "TEL;type=CELL:+1 (407) 555-0102");
  assert.deepEqual([two.phone, two.phone2], ["407-555-0101", "+1 (407) 555-0102"]);
  assert.equal("phone2" in card("TEL:407-555-0101", "TEL:(407) 555-0101"), false, "one number written twice");
});

test("other providers are listed by degree, then by last name", async () => {
  const { filedUnder, providersInOrder } = await import("../js/store.js");
  assert.deepEqual(providersInOrder(" Zoe Alpha\nCy Sample, FNP-C\n\nBo Example, APRN\nAnn Tester, M.D.\nDr. Lee Sample\nDr. Kim Early, DNP, APRN\nPat Do\nSam Baker PA-C\nAnn Do, md").split("\n"),
    ["Ann Do, md", "Dr. Lee Sample", "Ann Tester, M.D.", "Sam Baker PA-C", "Dr. Kim Early, DNP, APRN", "Bo Example, APRN", "Cy Sample, FNP-C", "Zoe Alpha", "Pat Do"]);
  assert.equal(providersInOrder(undefined), "");
  assert.equal(filedUnder({ name: "Pat Sample FNP-BC" }), "sample pat");
});

test("the usual office is first and the others go by distance", async () => {
  const { milesTo, officesInOrder } = await import("../js/distance.js");
  const o = (id, address) => ({ id, address });
  const far = o("far", "1 Test St\nTampa, FL 33607");
  const list = [far, o("orlando", "2 Test St\nOrlando, FL 32804"), o("odd", "Ask at the desk"), o("mary1", "3 Test St\nLake Mary, FL 32746-1234"), o("town", "4 Orlando Ave\nMaitland, FL"), o("mary2", "5 Test St\nLake Mary, FL 32746")];
  assert.deepEqual(officesInOrder(list).map((x) => x.id), ["far", "town", "mary1", "mary2", "orlando", "odd"]);
  assert.equal(officesInOrder([o("home", "At Home"), ...list])[0].id, "home");
  assert.deepEqual([milesTo(far), milesTo(o("", ""))], [Infinity, Infinity]);
  const store = createStore({ data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } });
  store.put({ id: "d", kind: "doctor", name: "Dr. Ann Sample", specialty: "Heart", offices: list });
  assert.equal(store.get("d").offices[1].id, "town");
  assert.equal(store.doctors()[0].offices[1].id, "town");
  store.put({ id: "settings", kind: "settings", scheduleId: "another" });
  assert.equal(store.get("d").offices[1].id, "orlando", "the distances are not from another place");
});

test("an office outside the bus areas goes by its town", async () => {
  const { townOf } = await import("../js/calendar.js");
  for (const [address, town] of [["1 A Blvd\nSuite 060\nWinter Garden, FL 34787", "Winter Garden"], ["1 A St, St. Cloud, Florida", "St. Cloud"], ["1 A St\nOcoee FL 34761-1234", "Ocoee"], ["1 A St", ""], ["", ""]]) {
    assert.equal(townOf({ address }), town);
  }
});

test("Dr always has its period", async () => {
  const { withPeriod } = await import("../js/store.js");
  for (const [typed, want] of [["Dr Ann Sample", "Dr. Ann Sample"], ["Dr. Ann Sample", "Dr. Ann Sample"], ["dr ann", "Dr. ann"], ["Dr.Ann", "Dr. Ann"], ["Drew Sample", "Drew Sample"], ["Sample Center", "Sample Center"], ["Dr A\nB, APRN\nDr C", "Dr. A\nB, APRN\nDr. C"], ["", ""], [undefined, ""]]) {
    assert.equal(withPeriod(typed), want);
  }
  const store = createStore(memory());
  store.put({ id: "d", kind: "doctor", name: "Dr Ann Sample", specialty: "Eyes", offices: [{ id: "o", address: "1 A St" }] });
  store.put({ id: "v", kind: "visit", doctorId: "d", doctorName: "Dr Ann Sample", address: "1 A St", date: "2020-01-01", time: "10:00" });
  assert.deepEqual([store.doctors()[0].name, store.get("v").doctorName], ["Dr. Ann Sample", "Dr. Ann Sample"]);
});

test("a medicine's refill date comes from its last fill, or from the pharmacy when it gives one", async () => {
  const { byPerson, gotRefill, refillDue, refillFrom, runsOut, webAddress } = await import("../js/pharmacy.js");
  const m = { id: "m", name: "Sample", person: "Pat", filled: "2027-03-01", days: 30, refills: 1 };
  assert.equal(runsOut(m), "2027-03-31"); // the clocks change in between
  assert.equal(refillFrom(m), "2027-03-24");
  assert.equal(refillFrom({ ...m, refill: "2027-03-20" }), "2027-03-20");
  assert.equal(refillFrom({ ...m, days: null }), "");
  assert.deepEqual([refillDue(m, "2027-03-23"), refillDue(m, "2027-03-24"), refillDue({ ...m, status: "ordered" }, "2027-03-24")], [false, true, false]);
  const got = gotRefill({ ...m, status: "shipped", expected: "2027-03-28", refill: "2027-03-20" }, "2027-03-27");
  assert.deepEqual([got.filled, got.status, got.expected, got.refill, got.refills], ["2027-03-27", "", "", "", 0]);
  assert.equal(gotRefill({ ...m, refills: null }).refills, null);
  const groups = byPerson([m, { ...m, id: "b", person: "pat ", name: "Ready", status: "ready" }, { ...m, id: "c", person: "Al" }]);
  assert.deepEqual(groups.map((g) => [g.person, g.medicines.length]), [["Al", 1], ["pat", 2]]);
  const order = (list) => byPerson(list)[0].medicines.map((x) => x.id);
  assert.deepEqual(order([{ ...m, id: "none", filled: "" }, { ...m, id: "refill" }, { ...m, id: "ships", status: "ordered", expected: "2027-03-22" }, { ...m, id: "ready", status: "ready" }]), ["ready", "ships", "refill", "none"]);
  assert.equal(webAddress("cvs.com"), "https://cvs.com/");
  assert.deepEqual([webAddress("javascript:alert(1)"), webAddress("not one"), webAddress("")], ["", "", ""]);
});

test("a pharmacy's list adds, changes and drops only what is different", async () => {
  const { listChanges, newPharmacies, personHere } = await import("../js/pharmacy.js");
  const at = [{ id: "p", name: "Sample Pharmacy" }];
  const m = (id, more) => ({ id, name: id, person: "Pat", pharmacyId: "p", days: 30, refills: null, ...more });
  const mine = [m("Same"), m("Old", { status: "ordered" }), m("Gone"), m("Other", { person: "Al" }), m("Elsewhere", { pharmacyId: "q" })];
  const listed = [{ name: "same ", days: 30, refills: null }, { name: "Old", status: "shipped", expected: "2027-01-05" }, { name: "New", days: 90 }];
  const got = listChanges([{ pharmacy: "sample pharmacy", person: "Pat", medicines: listed }], mine, at);
  assert.deepEqual(got.adds.map((x) => [x.medicine.name, x.medicine.person]), [["New", "Pat"]]);
  assert.deepEqual(got.updates.map((x) => [x.medicine.id, x.next]), [["Old", { status: "shipped", expected: "2027-01-05" }]]);
  assert.deepEqual(got.gone.map((x) => x.id), ["Gone"]);
  assert.equal(newPharmacies([{ name: "SAMPLE pharmacy" }, { name: "Another" }], at).length, 1);
  assert.deepEqual([["Pat Sample", "pat sample", "", undefined], ["Pat Sample", "Pat Other"], ["Patrick"]].map((known) => personHere("Pat", known)), ["Pat Sample", "Pat", "Pat"]);
});

test("a bottle's label fills in the prescription", async () => {
  const { readLabel } = await import("../js/label.js");
  const known = {
    people: ["Pat Sample", "Al Sample"], pharmacies: [{ id: "w", name: "Walmart Pharmacy, Town" }, { id: "c", name: "CenterWell Pharmacy" }],
    doctors: [{ id: "d1", name: "Dr. Ann Example, MD" }, { id: "d2", name: "Dr. Bo Sample" }],
  };
  const read = (text) => readLabel(text, known, "2026-12-27");
  assert.deepEqual(read(`WALMART PHARMACY 10-0000 407-555-0100
RX# 1234567   DATE FILLED 12/20/26
SAMPLE, PAT
TAKE ONE TABLET BY MOUTH TWICE DAILY
EXAMPLIN HCL 500 MG TABLETS
QTY 60   REFILLS: 3 BY 12/01/27
PRESCRIBER A. EXAMPLE   DISCARD AFTER 12/20/27`),
  { name: "Examplin Hcl 500 mg", person: "Pat Sample", pharmacyId: "w", doctorId: "d1", filled: "2026-12-20", days: 30, refills: 3 });
  assert.deepEqual(read("No refills\nOrig date 01/02/26\n12/01/2026\nTake 1 capsule every other day\nQty: 45"), { filled: "2026-12-01", refills: 0 });
  assert.deepEqual(read("Take 2 tablets 3 times a day as needed  Qty 60"), {});
  assert.deepEqual(read("QTY 90 REFILLS 2\nTake 1 capsule at bedtime"), { days: 90, refills: 2 });
  assert.deepEqual(read("nothing to see"), {});
});

test("pharmacies are always in alphabetical order", () => {
  const kept = {};
  const store = createStore({ getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } });
  ["Walmart", "centerwell", "Another", "Zed"].forEach((name, i) => store.put({ id: `p${i}`, kind: "pharmacy", name }));
  store.put({ ...store.get("p3"), name: "Best" });
  assert.deepEqual(store.pharmacies().map((p) => p.name), ["Another", "Best", "centerwell", "Walmart"]);
});

test("phone numbers show one way, and call the right number", async () => {
  const { phoneText, samePhone, telLink } = await import("../js/phone.js");
  for (const typed of ["407-555-0100", "4075550100", "+1 (407) 555-0100", "1.407.555.0100", " 407 555 0100 "]) {
    assert.deepEqual([phoneText(typed), telLink(typed)], ["(407) 555-0100", "tel:+14075550100"]);
  }
  assert.deepEqual([phoneText("407-555-0100 ext 12"), telLink("407-555-0100 ext 12")], ["(407) 555-0100 ext 12", "tel:+14075550100,12"]);
  assert.deepEqual(["911", "555-0100", "", undefined, "+44 20 7946 0000"].map(phoneText), ["911", "555-0100", "", "", "+44 20 7946 0000"]);
  assert.equal(telLink("911"), "tel:911");
  assert.ok(samePhone("407-555-0100", "(407) 555-0100") && !samePhone("407-555-0100", "407-555-0101"));
});
test("a file fills in what a pharmacy is missing, and replaces nothing", async () => {
  const { pharmacyFills } = await import("../js/pharmacy.js");
  const here = [{ id: "p", name: "Sample Pharmacy", phone: "407-555-0100" }];
  const got = pharmacyFills([{ name: "sample pharmacy", phone: "407-555-0199", hours: "Sunday: 10 to 6" }, { name: "Other", hours: "x" }], here);
  assert.deepEqual(got.map((x) => [x.pharmacy.id, x.next]), [["p", { hours: "Sunday: 10 to 6" }]]);
  const who = (people) => pharmacyFills([{ name: "Sample Pharmacy", who: ["Mom", "Dad"] }], [{ ...here[0], people }]).map((x) => x.next);
  assert.deepEqual([who(""), who("Pat")], [[{ who: ["Mom", "Dad"] }], []]);
});

test("a lunch closing shows inside each day's own hours", async () => {
  const { openHours } = await import("../js/pharmacy.js");
  const lunch = "\nClosed for lunch: 1:30 PM to 2:00 PM";
  assert.deepEqual(openHours(`Monday to Friday: 9:00 AM to 7:00 PM\nSaturday: 9 AM to 12 PM\nSunday: Closed${lunch}`), [
    { days: "Monday to Friday", times: ["9:00 AM to 1:30 PM", "Closed for lunch", "2:00 PM to 7:00 PM"] },
    { days: "Saturday", times: ["9 AM to 12 PM"] }, { days: "Sunday", times: ["Closed"] }]);
  assert.deepEqual(openHours(`Daily: 9 to 5${lunch}`), [{ days: "Daily", times: ["9 to 5", "Closed for lunch 1:30 PM to 2:00 PM"] }]);
  assert.deepEqual(openHours("Open 24 hours"), [{ days: "", times: ["Open 24 hours"] }]);
  assert.deepEqual(openHours(""), []);
});

test("the text for a driver says who, when and where, and not what the visit is for", async () => {
  const { addressText } = await import("../js/calendar.js");
  const body = (v) => decodeURIComponent(addressText(v).replace("sms:?&body=", ""));
  assert.equal(body({ ...visit, patient: "Pat", practice: "Sample Group" }), "Pat's appointment: Monday, March 15 at 10:15 AM\nDr. O'Neil & Sons\nSample Group\n1 Main St\nLongwood, FL");
  assert.match(body(visit), /^Appointment: Monday/);
  assert.doesNotMatch(body(visit), /Heart/);
});

test("the front desk hears about visits up to two months ahead", async () => {
  const { firstDeskDay, lastDeskDay } = await import("../js/calendar.js");
  for (const [today, last] of [[[2026, 11, 31], "2027-02-28"], [[2027, 0, 1], "2027-03-01"], [[2027, 0, 15], "2027-03-15"], [[2027, 10, 30], "2028-01-30"]]) assert.equal(lastDeskDay(new Date(...today)), last);
  assert.deepEqual(["2027-03-01", "2027-03-15", "2027-04-30", "2028-02-29"].map(firstDeskDay), ["2027-01-01", "2027-01-15", "2027-03-01", "2027-12-29"]);
  const visit = { doctorName: "Dr. A", specialty: "Eyes", date: "2027-06-01", time: "10:00", address: "1 A St", phone: "" };
  const body = decodeURIComponent(rideEmail("d@example.com", [{ ...visit, was: { date: "2027-02-01", time: "10:00", address: "1 A St", patient: "", special: false } }], [], "", "2027-03-15"));
  assert.match(body, /A later visit is listed only because it changed/);
});
