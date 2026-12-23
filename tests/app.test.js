import test from "node:test";
import assert from "node:assert/strict";
process.env.TZ = "America/New_York";
const { DEFAULT_SCHEDULE: BUS, areaFromAddress, areasOf, firstRideDay, holidayOn, readyBy, timesOn, toTime } = await import("../js/schedule.js");
const { createStore, mergeRecords, exportText, parseExport } = await import("../js/store.js");
const { createCalendarLog, eventFor, icsFor, removeLink, setLink } = await import("../js/calendar.js");
const { findLink, joinFolder, needsSignIn, oneDriveFiles, shareId, startFolder, syncOnce } = await import("../js/cloud.js");

const NOW = new Date(2026, 11, 23, 16, 0); // Wednesday
const ends = (ymd, area) => { const t = timesOn(BUS, ymd, area, NOW); return t.length ? [t[0], t.at(-1)] : null; };

test("each area gets exactly the printed days and hours", () => {
  // Mon Jan 4 ... Sun Jan 10, 2027
  const week = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"];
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
  const u = new URL(setLink("Doctor Visit Calendar", eventFor(visit, BUS)));
  assert.equal(u.searchParams.get("name"), "Doctor Visit Calendar");
  const p = JSON.parse(u.searchParams.get("text"));
  assert.equal(p.start, "2027-03-15T10:15:00-04:00");
  assert.equal(p.end, "2027-03-15T11:15:00-04:00");
  assert.equal(p.alert, "2027-03-15T08:15:00-04:00");
  assert.equal(p.title, "Dr. O'Neil & Sons (Heart)");
  assert.match(p.notes, /9:15 AM/);
  assert.equal(p.action, "set");
  assert.ok(p.notes.includes(p.code), "the shortcut finds the event by the code in its notes");
  assert.deepEqual(JSON.parse(new URL(removeLink("X", visit.id)).searchParams.get("text")), { action: "remove", code: p.code });
});
test("calendar file is well formed", () => {
  const ics = icsFor(visit, eventFor(visit, BUS));
  assert.match(ics, /DTSTART:20270315T141500Z/);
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
test("starting a list reuses the folder, or makes it once", async () => {
  const item = { id: "F", parentReference: { driveId: "D" }, webUrl: "https://onedrive.live.com/x", folder: {} };
  let made = 0;
  const none = async (url, init) => (init.method === "POST" ? (made++, reply(item, 201)) : reply({}, 404));
  assert.deepEqual(await startFolder(none, "t"), { driveId: "D", itemId: "F", url: item.webUrl, mine: true });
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
  log.sent(visit);
  assert.equal(log.state(visit), "current");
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
  assert.equal(timesOn(bus, "2027-01-27", "Longwood", now).at(-1), "15:00"); // Wednesday, old hours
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
