import { test } from "node:test";
import assert from "node:assert/strict";
import { createLists } from "../js/lists.js";
import { createFacilities, hasNewer, isFacility, readFacilities } from "../js/facilities.js";
import { findProviders, asDoctor, registryNews, withNews, forget, milesBetween } from "../js/providers.js";
import { mergeMyLists, scopesFor, findInvite } from "../js/cloud.js";
import { DEFAULT_SCHEDULE } from "../js/schedule.js";
import { parseExport } from "../js/store.js";
import { readFileSync } from "node:fs";

const memory = (start = {}) => {
  const m = new Map(Object.entries(start));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] };
};
const office = { id: "o1", address: "1 Main St\nLongwood, FL 32750", area: "Longwood", phone: "407-555-0101" };
const doctor = { id: "d1", kind: "doctor", name: "Dr. Sample", practice: "", specialty: "Heart", offices: [office] };
const visit = (id, patient, more) => ({ id, kind: "visit", doctorId: "d1", doctorName: "Dr. Sample", specialty: "Heart", address: office.address, phone: office.phone, date: "2030-05-06", time: "10:00", patient, ...more });
const folder = { driveId: "D", itemId: "D!9", url: "https://onedrive.live.com/x", mine: true };

test("a list from before keeps working as it was, with the built-in schedule", () => {
  const old = { d1: { ...doctor, updatedAt: 5 }, v1: { ...visit("v1", "Ann Example"), updatedAt: 6 }, settings: { id: "settings", kind: "settings", rider: "Ann, Apt 1", visitMinutes: 90, updatedAt: 7 } };
  const text = JSON.stringify(old);
  const storage = memory({ "dr.records": text });
  const s = createLists(storage);
  assert.equal(s.schedule("Ann Example").id, DEFAULT_SCHEDULE.id);
  assert.equal(s.settings().rider, "Ann, Apt 1");
  assert.deepEqual(s.people().map((p) => [p.name, p.list]), [["Ann Example", ""]]);
  assert.equal(storage.getItem("dr.records"), text, "opening it changes nothing");
  s.saveSettings({ visitMinutes: 30 });
  assert.deepEqual([s.settings().visitMinutes, s.settings().rider], [30, "Ann, Apt 1"]);
});

test("someone with a list of their own takes only their own things there", () => {
  const storage = memory();
  const s = createLists(storage);
  s.put(doctor);
  s.put({ ...doctor, id: "d2", name: "Dr. Other" });
  s.put({ id: "ph", kind: "pharmacy", name: "Pharmacy", people: "Ann Example and Bob Example" });
  s.put(visit("v1", "Ann Example", { notes: "private" }));
  s.put(visit("v2", "Bob Example"));
  s.put({ id: "steps-v2", kind: "steps", told: "x", toldAt: 1 });
  const id = s.addList({ folder, name: "Bob Example" });
  s.movePerson("Bob Example", id);
  const theirs = JSON.stringify(s.open(id).all());
  assert.ok(!theirs.includes("Ann") && !theirs.includes("private") && !theirs.includes("Dr. Other"));
  assert.ok(s.open(id).get("v2") && s.open(id).get("d1") && s.open(id).get("steps-v2"));
  assert.ok(!s.open("").get("v2") && s.moved("v2"), "the family's list only says that it moved");
  assert.ok(!JSON.stringify(s.open("").all().v2).includes("Bob"));
  assert.equal(s.visits().length, 2, "the family still sees both");
  assert.equal(s.doctors().length, 2, "and each doctor once");

  s.put(visit("v3", "bob example", { doctorId: "d2" }));
  assert.ok(s.open(id).get("v3") && !s.open("").get("v3") && s.open(id).get("d2"));
  s.put({ ...s.get("v1"), patient: "Bob Example" });
  assert.ok(s.open(id).get("v1") && !s.open("").get("v1"), "a visit follows who it is for");
  s.put(visit("v4", "Ann Example"));
  assert.ok(s.open("").get("v4") && !s.open(id).get("v4"));
});

test("a doctor's correction reaches a person's own list, unless they changed it there", () => {
  const s = createLists(memory());
  s.put(doctor); s.put(visit("v1", "Bob"));
  const id = s.addList({ folder, name: "Bob" });
  s.movePerson("Bob", id);
  s.put({ ...s.get("d1"), practice: "First" });
  assert.equal(s.open(id).get("d1").practice, "First");
  s.open(id).put({ ...s.open(id).get("d1"), practice: "Theirs" });
  s.put({ ...s.get("d1"), practice: "Second" });
  assert.equal(s.open(id).get("d1").practice, "Theirs");
  assert.equal(s.get("d1").practice, "Second");
});

test("a list for looking only takes no changes", () => {
  const s = createLists(memory());
  const id = s.addList({ folder: { ...folder, mine: false }, name: "Bob", role: "read" });
  s.open(id).merge({ d1: { ...doctor, updatedAt: 1 }, v1: { ...visit("v1", "Bob"), updatedAt: 1 }, p: { id: "person-bob", kind: "person", name: "Bob", updatedAt: 1 } });
  assert.equal(s.canEdit("v1"), false);
  assert.equal(s.canAdd(), false);
  assert.throws(() => s.put({ ...s.get("v1"), notes: "x" }), /not change/);
  assert.throws(() => s.put({ ...s.get("v1"), patient: "Someone" }), /not change/);
  s.remove("v1");
  assert.ok(s.get("v1"));
});

test("each person can live at a different place", () => {
  const other = { ...DEFAULT_SCHEDULE, id: "other-place", name: "Other Place", updated: "2027-01-01" };
  const s = createLists(memory(), { facilities: () => [other] });
  s.put(visit("v1", "Ann"));
  s.savePerson("Bob", { facilityId: "other-place" });
  s.savePerson("Cy", { facilityId: "none" });
  assert.deepEqual(["Ann", "Bob", "Cy", undefined].map((p) => s.schedule(p).id), ["schedule-default", "other-place", "none", "schedule-default"]);
  assert.deepEqual(s.schedules().map((x) => x.id), ["schedule-default", "other-place"]);
  s.put({ id: "desk-other-place", kind: "desk", phone: "1", email: "" });
  const id = s.addList({ folder, name: "Bob" });
  s.movePerson("Bob", id);
  assert.equal(s.schedule("Bob").id, "other-place");
  assert.equal(s.open(id).frontDesk("other-place").phone, "1");
  s.renamePerson("Bob", "Robert");
  assert.equal(s.listFor("Robert"), id);
  assert.equal(s.schedule("robert").id, "other-place");
});

test("a copy in a file keeps each list apart, and a newer one is refused", () => {
  const s = createLists(memory());
  s.put(visit("v1", "Ann")); s.put(visit("v2", "Bob"));
  const id = s.addList({ folder, name: "Bob" });
  s.movePerson("Bob", id);
  const text = s.exportAll();
  const t = createLists(memory());
  assert.deepEqual(t.importAll(text), ["Bob"]);
  assert.ok(t.get("v1") && !t.get("v2"));
  assert.throws(() => parseExport(JSON.stringify({ app: "doctor-visits", version: 99, records: {} })), /newer version/);
});

test("this person's own note brings their lists to a new phone", () => {
  const a = { driveId: "D", itemId: "D!1", mine: true, main: true }, b = { driveId: "E", itemId: "E!2", role: "read", name: "Bob" };
  assert.deepEqual(mergeMyLists([], [a, b]).add, [a, b]);
  assert.deepEqual(mergeMyLists([a], [a, b]).add, [b]);
  assert.deepEqual(mergeMyLists([a], [a, b], ["e2"]), { lists: [{ driveId: "D", itemId: "D!1", url: undefined, mine: true, role: "write", name: "", main: true }], add: [] });
});
test("each kind of list asks Microsoft for no more than it needs", () => {
  assert.deepEqual(scopesFor([{ mine: true }]), ["Files.ReadWrite"]);
  assert.deepEqual(scopesFor([{ mine: false, role: "read" }]), ["Files.ReadWrite", "Files.Read.All"]);
  assert.deepEqual(scopesFor([{ mine: false, role: "read" }, { mine: false }]), ["Files.ReadWrite.All"]);
});

test("the published schedules are all right, and a family's own version is never replaced", async () => {
  const file = JSON.parse(readFileSync(new URL("../data/facilities.json", import.meta.url)));
  assert.equal(readFacilities(file).length, file.facilities.length);
  const f = file.facilities[0];
  assert.ok(!isFacility({ ...f, versions: [{ ...f.versions[0], rides: [{ days: [9], first: "09:00", last: "10:00", areas: ["x"] }] }] }));
  const storage = memory();
  const next = { ...f, name: "New Name", updated: "2027-02-01" };
  const pub = createFacilities(storage, "x", async () => ({ ok: true, json: async () => ({ facilities: [next] }) }));
  const s = createLists(storage, { facilities: pub.all });
  s.put({ ...DEFAULT_SCHEDULE, name: "Ours" });
  assert.equal(await pub.refresh(), true);
  assert.equal(s.schedule().name, "Ours");
  assert.ok(hasNewer(s.schedule(), pub.find(f.id)));
  s.put({ ...s.schedule(), base: "2027-02-01" });
  assert.ok(!hasNewer(s.schedule(), pub.find(f.id)));
  s.remove(f.id);
  assert.equal(s.schedule().name, "New Name");
});

const files = (month = "2027-01", phone = "407-555-0199") => ({
  "data/providers/index.json": { month, areas: { 327: 3 } },
  "data/zips-fl.json": { 32750: [28.71, -81.35, "Longwood"], 32701: [28.66, -81.37, "Altamonte Springs"], 33101: [25.77, -80.2, "Miami"] },
  "data/providers/327.json": [
    ["1", "Pat Q Example, MD", "", ["Cardiology (Heart)"], "9 Oak St", "Altamonte Springs", "32701", "407-555-0111", 0],
    ["1", "Pat Q Example, MD", "", ["Cardiology (Heart)"], "7 Elm St", "Longwood", "32750", phone, 2],
    ["2", "Sunny Eye Center", "", ["Optometry (Eyes)"], "5 Elm St", "Longwood", "32750", "407-555-0122", 1]],
});
const serve = (all) => async (url) => ({ ok: !!all[url], status: 404, json: async () => all[url] });
test("the search finds who is near, and what it adds belongs to the family", async () => {
  forget();
  const net = serve(files());
  assert.ok(Math.abs(milesBetween([28.71, -81.35], [25.77, -80.2]) - 215) < 5);
  const list = await findProviders({ zip: "32750", miles: 10, words: "dr. example" }, net);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].offices.map((o) => o.zip), ["32750", "32701"]);
  assert.equal((await findProviders({ zip: "32750", miles: 1, specialty: "Optometry (Eyes)" }, net))[0].name, "Sunny Eye Center");
  await assert.rejects(findProviders({ zip: "10001", miles: 5, words: "x" }, net), /Florida/);
  let n = 0;
  const d = asDoctor(list[0], { areaOf: (a) => (a.includes("Longwood") ? "Longwood" : ""), newId: () => `n${++n}`, known: ["Cardiologist"], made: "2027-01" });
  assert.deepEqual([d.specialty, d.offices[0].area, d.offices[1].area, d.npi], ["Cardiologist", "Longwood", "none", "1"]);

  // The family changes the phone. The next month's list has nothing new, and then it does.
  const mine = { ...d, offices: d.offices.map((o, i) => (i ? o : { ...o, phone: "(407) 555-7777" })) };
  assert.equal(await registryNews(mine, net), null);
  forget();
  assert.equal(await registryNews(mine, serve(files("2027-02"))), null);
  forget();
  const news = await registryNews(mine, serve(files("2027-03", "407-555-0200")));
  assert.deepEqual(news.changes.map((c) => c.field), ["phone"]);
  assert.equal(mine.offices[0].phone, "(407) 555-7777", "nothing changes by itself");
  assert.equal(withNews(mine, news, () => "").offices[0].phone, "(407) 555-0200");
  assert.equal(await registryNews({ ...mine, registry: news.now }, serve(files("2027-03", "407-555-0200"))), null);
});
test("an invitation says whose visits and whether only to look", () => {
  const code = btoa(JSON.stringify({ d: "D", i: "I", u: [], r: "read", n: encodeURIComponent("José") }));
  assert.deepEqual(findInvite(`#/join/${code}`), { d: "D", i: "I", u: [], r: "read", n: "José" });
});
