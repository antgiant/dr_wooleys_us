/**
 * Runs the app in real Chrome, on made-up people, with a pretend Microsoft sign-in and OneDrive.
 * Needs puppeteer-core, which is not part of this project: node tests/browser.mjs <path to puppeteer-core> [folder for pictures]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { createOneDrive } from "./onedrive.mjs";

const puppeteer = (await import(pathToFileURL(join(process.argv[2], "lib/puppeteer/puppeteer-core.js")).href)).default;
const pictures = process.argv[3];
const root = new URL("..", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer(async (q, a) => {
  const path = decodeURIComponent(new URL(q.url, "http://x").pathname);
  try { const body = await readFile(join(root, path === "/" ? "index.html" : path)); a.writeHead(200, { "Content-Type": TYPES[extname(path === "/" ? "index.html" : path)] || "application/octet-stream" }); a.end(body); } catch { a.writeHead(404); a.end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}/`;
const drive = createOneDrive();
const consents = new Map(); // what each account already agreed to, on any phone
const MSAL = `window.msal = { CacheLookupPolicy: {}, PublicClientApplication: class {
  async initialize() {}
  getAllAccounts() { const u = localStorage.getItem("msal.user"); return u ? [{ username: u }] : []; }
  async ask(path) { return (await fetch("https://graph.microsoft.com/test/" + path)).json(); }
  async acquireTokenSilent({ scopes }) { const u = localStorage.getItem("msal.user"); if (!(await this.ask("has?u=" + u + "&s=" + scopes.join(" ")))) throw Object.assign(new Error("consent"), { errorCode: "interaction_required" }); return { accessToken: u + "|" + scopes.join(" ") }; }
  async loginRedirect({ scopes, onRedirectNavigate }) { onRedirectNavigate?.(); await this.ask("agree?u=" + window.__who + "&s=" + scopes.join(" ")); localStorage.setItem("msal.user", window.__who); localStorage.setItem("msal.last", scopes.join(" ")); location.hash = "#code=1"; location.reload(); return new Promise(() => {}); }
  async handleRedirectPromise() { const u = localStorage.getItem("msal.user"); return { account: { username: u }, accessToken: u + "|" + localStorage.getItem("msal.last") }; }
  async clearCache() { localStorage.removeItem("msal.user"); }
} };`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const problems = [];
async function phone(who, { records, folder, safari, hash = "" } = {}) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  page.on("pageerror", (e) => problems.push(`${who}: ${e.message}`));
  await page.setRequestInterception(true);
  page.on("request", (q) => {
    const url = new URL(q.url());
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (url.pathname.endsWith("msal-browser.min.js")) return q.respond({ contentType: "text/javascript", body: MSAL });
    if (url.hostname !== "graph.microsoft.com") return url.hostname === "localhost" ? q.continue() : q.abort();
    if (q.method() === "OPTIONS") return q.respond({ status: 204, headers });
    if (url.pathname.startsWith("/test/")) {
      const u = url.searchParams.get("u"), s = url.searchParams.get("s").split(" "), has = consents.get(u) || new Set();
      if (url.pathname.endsWith("agree")) { consents.set(u, new Set([...has, ...s])); return q.respond({ headers, contentType: "application/json", body: "true" }); }
      return q.respond({ headers, contentType: "application/json", body: String(s.every((x) => has.has(x) || (x === "Files.ReadWrite" && has.has("Files.ReadWrite.All")))) });
    }
    const r = drive.handle(q.method(), q.url(), (q.headers().authorization || "").slice(7), q.postData());
    return q.respond({ status: r.status, headers, contentType: "application/json", body: r.body });
  });
  await page.evaluateOnNewDocument((w, s) => { window.__who = w; if (s !== undefined) Object.defineProperty(navigator, "standalone", { value: !s }); }, who, safari);
  if (records) {
    await page.goto(`${base}privacy.html`);
    await page.evaluate((r, f, w) => { localStorage.setItem("dr.records", JSON.stringify(r)); localStorage.setItem("dr.folder", JSON.stringify(f)); localStorage.setItem("dr.account", w); localStorage.setItem("msal.user", w); }, records, folder, who);
  }
  await page.goto(base + hash);
  const text = () => page.evaluate(() => document.getElementById("view").innerText);
  const p = {
    page, text,
    async sees(words, not) {
      for (let i = 0; i < 60; i++) { const t = await text(); if (words.every((w) => t.includes(w)) && !(not || []).some((w) => t.includes(w))) return t; await new Promise((ok) => setTimeout(ok, 100)); }
      throw new Error(`${who} at ${page.url()} should see ${words}${not ? ` and not ${not}` : ""}:\n${await text()}`);
    },
    async tap(label) {
      for (let i = 0; i < 50; i++) {
        const done = await page.evaluate((l) => { const el = [...(document.querySelector("dialog[open]") || document.querySelector("#view")).querySelectorAll("a, button, summary")].find((x) => x.textContent.trim() === l && x.offsetParent !== null || x.textContent.trim() === l && x.closest("dialog")); if (!el || el.disabled) return false; el.click(); return true; }, label);
        if (done) return new Promise((ok) => setTimeout(ok, 150));
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error(`${who} has no "${label}" at ${page.url()}:\n${await text()}`);
    },
    fill: (name, value) => page.evaluate((n, v) => { const el = document.querySelector(`#view [name="${n}"]`); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, name, value),
    go: async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await new Promise((ok) => setTimeout(ok, 150)); },
    again: async () => { await page.reload(); },
    picture: async (name) => { if (pictures) await page.screenshot({ path: join(pictures, `${name}.png`), fullPage: true }); },
  };
  return p;
}
const step = (words) => console.log(`✓ ${words}`);

// ---- A family's list from before, on two phones ----
const now = Date.now() - 864e5;
const office = { id: "o1", address: "1 Main St\nLongwood, FL 32750", area: "Longwood", phone: "407-555-0101" };
const day = (n) => { const d = new Date(Date.now() + n * 864e5); while (d.getDay() !== 1) d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const visit = (id, patient, more) => ({ id, kind: "visit", doctorId: "d1", doctorName: "Dr. Sample", practice: "", specialty: "Heart", address: office.address, phone: office.phone, date: day(7), time: "10:00", patient, updatedAt: now, ...more });
const records = {
  d1: { id: "d1", kind: "doctor", name: "Dr. Sample", practice: "", specialty: "Heart", offices: [office], updatedAt: now },
  v1: visit("v1", "Ann Example", { reason: "Secret of Ann" }), v2: visit("v2", "Bob Example", { date: day(14), reason: "Checkup of Bob" }),
  settings: { id: "settings", kind: "settings", rider: "Example, Apt 1", visitMinutes: 60, updatedAt: now },
  "desk-schedule-default": { id: "desk-schedule-default", kind: "desk", phone: "407-555-0100", email: "desk@example.com", updatedAt: now },
};
const made = JSON.parse(drive.handle("POST", "https://graph.microsoft.com/v1.0/me/drive/root/children", "owner@example.com|Files.ReadWrite", JSON.stringify({ name: "Doctor Visits", folder: {} })).body);
const folder = { driveId: made.parentReference.driveId, itemId: made.id, url: made.webUrl, mine: true };
drive.items.get(made.id).access.set("second@example.com", { id: "p-second", role: "write" });
consents.set("owner@example.com", new Set(["Files.ReadWrite"]));
consents.set("second@example.com", new Set(["Files.ReadWrite.All"]));

const owner = await phone("owner@example.com", { records, folder });
await owner.sees(["Secret of Ann", "Checkup of Bob", "New Visit", "(Fits the bus schedule)"]);
const second = await phone("second@example.com", { records: {}, folder: { ...folder, mine: false } });
await second.sees(["Secret of Ann", "Checkup of Bob"]);
await owner.picture("1-home");
step("a list from before opens as it was, on both phones");

await owner.go("#/settings"); await owner.sees(["Bob Example", "Cascade Heights"]); await owner.picture("2-settings");
await owner.tap("Bob Example"); await owner.picture("3-person");
await owner.tap("Share Only Bob Example"); await owner.tap("Yes");
await owner.sees(["Who can see Bob Example", "second", "Can see and change"]);
await owner.fill("email", "relative@example.com"); await owner.fill("role", "read"); await owner.picture("4-access");
await owner.tap("Invite Someone"); await owner.sees(["relative@example.com can now join"]);
const link = await owner.page.evaluate(() => decodeURIComponent(document.querySelector('a[href^="sms:"]').href).match(/#\/join\/[\w-]+/)[0]);
step("one person gets a list of their own, and a relative is invited to look");

await second.again(); await second.sees(["Secret of Ann", "Checkup of Bob"], ["Cancelled visit"]);
await second.page.waitForFunction(() => JSON.parse(localStorage.getItem("dr.lists") || "[]").length === 1);
step("the other family phone finds it without doing anything");

const relative = await phone("relative@example.com", { safari: true, hash: link });
await relative.sees(["See Bob Example's visits"]); await relative.picture("5-invitation");
await relative.tap("Sign In");
await relative.sees(["Checkup of Bob", "Put this on your Home Screen"], ["Secret of Ann", "New Visit", "Edit", "Ann Example"]); await relative.picture("6-relative");
await relative.tap("Dr. Sample").catch(() => {}); await relative.go("#/visit/v2"); await relative.sees(["Checkup of Bob", "Add to Calendar"], ["Cancel This Visit", "Change"]);
for (const at of ["#/cancel/v2", "#/notes/v2", "#/doctor/d1"]) { await relative.go(at); assert.ok(!(await relative.text()).match(/Yes, Cancel|Save/), at); }
await relative.page.waitForFunction(() => !!localStorage.getItem("dr.noted"));
const theirs = drive.readableBy("relative@example.com");
assert.ok(theirs.includes("Checkup of Bob") && !theirs.includes("Ann"), "OneDrive itself keeps the rest from them");
assert.ok(!drive.calls.some((c) => c.who === "relative@example.com" && c.method !== "GET" && c.path.startsWith("/drives/")), "and they never try to change it");
step("the relative sees only that person, can only look, and OneDrive gives them nothing else");

const home = await phone("relative@example.com", { safari: false });
await home.sees(["Sign In", "I Have an Invitation"]); await home.picture("7-welcome");
await home.tap("Sign In"); await home.sees(["Checkup of Bob"], ["Secret of Ann", "Put this on"]);
step("their Home Screen app needs only Sign In, with nothing to paste");

const tablet = await phone("owner@example.com");
await tablet.tap("Sign In"); await tablet.sees(["Secret of Ann", "Checkup of Bob", "New Visit"]);
step("a new device of the owner's finds both lists after Sign In");

// A new visit for Bob on the tablet reaches the relative, and one for Ann doesn't.
await tablet.go("#/schedule"); await tablet.sees(["Who is this visit for?"]); await tablet.tap("Bob Example"); await tablet.tap("Dr. Sample");
await tablet.sees(["Longwood", "Other Day or Time"]);
await tablet.page.evaluate(() => [...document.querySelectorAll(".month button")].at(-1).click());
await tablet.page.evaluate(() => document.querySelector(".cal button").click());
await tablet.page.evaluate(() => { document.querySelector("dialog .stop")?.click(); });
await tablet.page.evaluate(() => document.querySelector("#times .times button").click());
await tablet.sees(["Is this right?", "For Bob Example"]); await tablet.fill("reason", "Second of Bob");
await tablet.page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Yes, Save This Visit").click());
await tablet.page.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => k.startsWith("dr.records.") && v.includes("Second of Bob")));
await new Promise((ok) => setTimeout(ok, 2500));
await home.again(); await home.sees(["Second of Bob"], ["Ann"]);
step("a new visit goes to the right list");

await owner.go(`#/access/${await owner.page.evaluate(() => JSON.parse(localStorage.getItem("dr.lists"))[0].id)}`);
await owner.sees(["relative@example.com"]);
await owner.page.evaluate(() => document.querySelector('[aria-label="Remove relative"]').click()); await owner.tap("Remove");
await owner.page.waitForFunction(() => !document.querySelector("#view .card").innerText.includes("relative@"));
await home.again(); await home.sees(["Bob Example's visits can't be opened any more"]); await home.picture("8-ended");
await home.tap("Remove From This Phone"); await home.tap("Remove"); await home.sees([], ["Checkup of Bob"]);
assert.ok(!(await home.page.evaluate(() => JSON.stringify(localStorage))).includes("Checkup"));
assert.ok(!drive.readableBy("relative@example.com").includes("Checkup of Bob"));
step("taking access away works, and their phone can clear it");

await owner.go("#/find"); await owner.fill("zip", "32750"); await owner.fill("words", "smith"); await owner.tap("Search");
await owner.sees(["found, nearest first", "The bus goes to"]); await owner.picture("9-find");
await owner.tap("Add"); await owner.sees(["New Visit", "Edit"]); await owner.picture("10-added");
step("the provider search finds and adds someone");

await owner.go("#/person"); await owner.fill("person", "Cy Example"); await owner.fill("facility", "none"); await owner.tap("Save");
await owner.go("#/schedule"); await owner.tap("Cy Example"); await owner.tap("Dr. Sample");
await owner.sees(["Any day or time"], ["Use the Bus Schedule"]);
await owner.fill("day", day(21)); await owner.fill("time", "08:10"); await owner.tap("Continue");
await owner.sees(["Is this right?"], ["downstairs", "Outside of bus schedule", "Alternate transportation"]);
step("someone without a bus picks any time and hears nothing about the front desk");

const alone = await phone("new@example.com"); await alone.tap("Use Without Signing In"); await alone.sees(["Add your doctors", "Find a Doctor"]); await alone.picture("11-alone");
await alone.go("#/settings"); await alone.sees(["No bus schedule."], ["Cascade"]);
const starter = await phone("starter@example.com"); await starter.tap("Sign In"); await starter.sees(["Add your doctors"]);
await starter.go("#/settings"); await starter.sees(["No bus schedule.", "Signed in as starter@example.com"]);
await starter.tap("Erase This Phone"); await starter.tap("Erase This Phone").catch(() => {}); await starter.sees(["Sign In", "I Have an Invitation"]);
assert.deepEqual(await starter.page.evaluate(() => Object.keys(localStorage).filter((k) => k !== "dr.device" && k !== "dr.facilities")), []);
step("a new family starts with no bus, and a phone can be erased");

await browser.close(); server.close();
assert.deepEqual(problems, []);
console.log("All good.");
