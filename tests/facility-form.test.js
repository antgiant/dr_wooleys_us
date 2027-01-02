import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { isFacility } from "../js/facilities.js";

const box = {};
vm.runInNewContext(readFileSync(new URL("../tools/facility-form/Checks.gs", import.meta.url), "utf8"), box);
const current = JSON.parse(readFileSync(new URL("../data/facilities.json", import.meta.url))).facilities[0];
const rides = current.versions[1].rides;
const good = { from: "2027-03-01", rides, notice: 24, wait: 60, note: "", rules: "", offices: [] };
const check = (change, today = "2027-02-01", recent = 0, from = current) => JSON.parse(JSON.stringify(box.checkChange(from, { ...good, ...change }, today, recent)));

test("an ordinary change to the schedule passes, and the app can read it", () => {
  const later = rides.map((r) => ({ ...r, last: "15:00" }));
  const r = check({ rides: later });
  assert.deepEqual([r.errors, r.unusual], [[], []]);
  assert.ok(isFacility(r.next));
  assert.deepEqual(r.next.versions.at(-1), { from: "2027-03-01", rides: later });
  assert.equal(r.next.updated, "2027-02-01");
  assert.match(box.describe(r.next), /From 2027-03-01/);
});
test("mistakes go back to the person who made them", () => {
  for (const [change, words] of [
    [{ from: "2027-01-01" }, /today or later/], [{ rides: [] }, /at least one/], [{ rides: [{ ...rides[0], first: "16:00", last: "09:00" }] }, /before the last/],
    [{ rides: [{ ...rides[0], areas: ["<script>"] }] }, /look like a town/], [{ rides: [{ ...rides[0], days: [9] }] }, /Choose the days/],
    [{ note: "Call 407-555-0100" }, /phone number/], [{ note: "See www.example.com" }, /web address/], [{ rules: "Resident in room 12 rides free" }, /one person/], [{ notice: "x" }, /notice/],
  ]) assert.match(check(change).errors.join(" "), words);
});
test("unusual changes wait for a person", () => {
  assert.match(check({ rides: [{ ...rides[0], areas: ["Longwood"] }] }).unusual.join(), /half of the towns/);
  assert.match(check({ from: "2027-02-02", rides: [{ ...rides[0], areas: rides.flatMap((r) => r.areas) }] }).unusual.join(), /two days/);
  assert.match(check({}, "2027-02-01", 3).unusual.join(), /fourth/);
});
test("special hours keep the regular ones, and a closed week may have no rides", () => {
  const r = check({ until: "2027-03-07", rides: [] });
  assert.deepEqual(r.errors, []);
  assert.match(r.unusual.join(), /No rides/);
  assert.ok(isFacility(r.next));
  assert.equal(r.next.versions.length, 3);
  assert.equal(check({ from: "2027-04-01" }, "2027-03-20", 0, r.next).next.versions.length, 2, "old special hours go");
});
