import { CONFIG } from "./config.js";
import {
  DAY_NAMES, DEFAULT_SCHEDULE, NO_BUS, areaFromAddress, areasOf, firstRideDay, fitsBus, holidayOn, readyBy, ridesFor, timesOn, toDate, toTime, toYmd, versionOn,
} from "./schedule.js";
import { inOrder, newId, providersInOrder, samePerson } from "./store.js";
import { LOCAL, createLists } from "./lists.js";
import { FIRST, createFacilities, hasNewer } from "./facilities.js";
import { asDoctor, findProviders, month, registryNews, specialties, withNews } from "./providers.js";
import { firstDeskDay, lastDeskDay, AT_HOME, addressText, atHome, townOf, createCalendarLog, eventFor, icsFor, niceTime, outFront, removeLink, setLink, streetOf, rideEmail, noBus as rideArranged } from "./calendar.js";
import { createCloud, findInvite } from "./cloud.js";
import { TOUCH_MS, createEdits } from "./edits.js";
import { labsToAdd } from "./labs.js";
import { additionsIn, doctorsIn, fixed, fixesFor, newOffices, newVisits, sameDoctor } from "./contacts.js";
import { phoneText, samePhone, telLink } from "./phone.js";
import { readLabel, wordsIn } from "./label.js";
import { KNOWN, STATUSES, byPerson, gotRefill, listChanges, medicinesInOrder, newPharmacies, openHours, personHere, pharmacyFills, refillDue, refillFrom, runsOut, webAddress } from "./pharmacy.js";

const published = createFacilities(localStorage, CONFIG.facilitiesUrl);
const store = createLists(localStorage, { facilities: published.all });
const cloud = createCloud(store, () => { if (["", "settings", "person"].includes(route()[0])) refresh(); });
const calendar = createCalendarLog(localStorage);
const NAME = "dr.name"; // this person's name, shown to the other one while editing
const PHONE = "dr.phone"; // this person's mobile number, given to the other one only when asking to be told
const WAITING = "dr.waiting";
const edits = createEdits({ files: cloud.files, sameFiles: cloud.sameFiles, sync: cloud.sync, deviceId: store.deviceId, name: () => localStorage.getItem(NAME) || "" });
/** The bus schedule for someone. Without a name, or for someone without their own, it is the family's. */
const bus = (who) => store.schedule(who);
/** The bus schedule for the visit being scheduled. */
const pickBus = () => bus(pick.patient ?? usualPatient());
/** True when the bus and the front desk have no part in a visit. Someone may also live where there is no bus. */
const noBus = (v) => rideArranged(v) || bus(v.patient).id === NO_BUS.id;
/** The front desk at someone's place, with the name and apartment to give there. */
function frontDesk(who) {
  const { id } = bus(who);
  const desk = store.frontDesk(id, who);
  return { ...desk, rider: desk.rider ?? store.settings(who).rider };
}
/** People with the same key are on one schedule and in one list, so one email is about all of them. */
const deskKey = (who) => `${store.listFor(who)}|${bus(who).id}`;
/** True when people here live at different places, so a new visit first asks who it is for. */
const manyPlaces = () => new Set(store.people().filter((p) => p.canEdit).map((p) => deskKey(p.name))).size > 1;
function saveFrontDesk(scheduleId, change) {
  const now = store.frontDesk(scheduleId);
  const next = { ...now, ...change };
  if (["phone", "email", "rider"].some((k) => (next[k] || "") !== (now[k] || ""))) store.put({ id: `desk-${scheduleId}`, kind: "desk", ...next });
}
const view = document.getElementById("view");

// ---- small helpers ----

/** Builds an element. Text is always added as text, never as HTML. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
  return el;
}
let justSaved = { key: "", at: 0 };
/** Fields with their own Save button, which says so once they are saved. `save` returns false or throws when it could not. */
function saveForm(key, fields, save) {
  const button = h("button", { class: "main" }, justSaved.key === key && Date.now() - justSaved.at < 5000 ? "Saved ✓" : "Save");
  const form = h("form", {
    oninput: () => { form.classList.add("unsaved"); button.textContent = "Save"; },
    onsubmit: (e) => {
      e.preventDefault();
      if (!attempt(() => save(form) !== false)) return;
      justSaved = { key, at: Date.now() };
      form.classList.remove("unsaved");
      button.textContent = "Saved ✓";
      document.activeElement?.blur();
    },
  }, fields, button);
  return form;
}
/** A row with a checkbox, where checking one of a group unchecks the others. */
const checkRow = (group, checked, text, choose) => h("label", { class: `choose ${checked ? "ready" : ""}` },
  h("input", { type: "radio", name: group, checked, onchange: choose }), h("span", { class: "box", "aria-hidden": "true" }, checked ? "✓" : ""), text);
const go = (hash) => { location.hash = hash; };
const route = () => location.hash.replace(/^#\/?/, "").split("/").map((p) => { try { return decodeURIComponent(p); } catch { return ""; } });
/** The year is left out while the date is close enough that it could not be mistaken. */
const longDate = (ymd) => toDate(ymd).toLocaleDateString("en-US", {
  weekday: "long", month: "long", day: "numeric", year: Math.abs(toDate(ymd) - Date.now()) > 300 * 864e5 ? "numeric" : undefined,
});
const shortDate = (ymd) => toDate(ymd).toLocaleDateString("en-US", { month: "long", day: "numeric" });
const callButton = (phone, label, cls = "") => phone && h("a", { class: `btn ${cls}`, href: telLink(phone) }, label);
/** Shows only the number. Tapping it starts the call. */
const numberButton = (phone, who) => phone && h("a", { class: "btn phone", href: telLink(phone), "aria-label": `Call ${who}, ${phoneText(phone)}` }, phoneText(phone));
/** An office's numbers, the main one first. `phone2` is optional, and the calendar only ever uses the main one. */
const phonesOf = (o) => [o.phone, !samePhone(o.phone, o.phone2) && o.phone2].filter(Boolean).map(phoneText);
const back = (href, text = "Back") => h("a", { class: "back", href }, `‹ ${text}`);
const and = (list) => new Intl.ListFormat("en", { type: "conjunction" }).format(list);
/**
 * The steps done for a visit are kept apart from the visit, each with the day, time and place it was done for. Ticking
 * a step can then never undo a change the other person just made, and moving a visit makes its steps due again.
 */
const SPECIAL = "|special ride"; // ends the stamp of a visit outside the bus schedule, or with alternate transportation
const stampOf = (v) => `${v.date}|${v.time}|${v.address}${v.special || v.alternate ? SPECIAL : ""}`;
const stepsOf = (v) => {
  const s = store.get(`steps-${v.id}`);
  const known = !!toldOf(v.id);
  const told = known && s.told === stampOf(v); // who it is for changes nothing for the front desk
  return { told, toldBefore: known && !told, added: s?.added === stampOf(v) };
};
const setStep = (v, change) => store.canEdit(v.id) && attempt(() => {
  const s = store.get(`steps-${v.id}`);
  return store.put({ ...s, id: `steps-${v.id}`, kind: "steps", ...(s?.told && { toldAt: toldAt(s) }), ...(change.told && { toldAt: Date.now() }), ...change });
});
const toldAt = (steps) => steps.toldAt ?? steps.updatedAt; // records from before version 109 have only the second
/**
 * What the front desk was last told about a visit: { date, time, address, patient, special }, or null. Telling them more
 * than two months ahead does not count: they have to be asked again once it is within two months.
 */
function toldOf(id) {
  const steps = store.get(`steps-${id}`);
  const told = steps?.told || "";
  const special = told.endsWith(SPECIAL);
  const [date, time, ...address] = (special ? told.slice(0, -SPECIAL.length) : told).split("|");
  return date && date <= lastDeskDay(new Date(toldAt(steps))) ? { patient: steps.toldFor, date, time, address: address.join("|"), special } : null;
}
/** Removes a visit. If the front desk still expects it, its steps record stays to say that it was cancelled. */
const removeVisit = (id) => attempt(() => {
  const v = store.get(id);
  const was = toldOf(id);
  store.remove(id);
  if (v && was && !isPast(was)) setStep({ id }, { cancelled: v.doctorName });
  else store.remove(`steps-${id}`);
  return true;
});
/** True while the front desk still expects to give a ride for a visit that is now at home or has alternate transportation. */
const rideToCancel = (v) => { if (!store.canEdit(v.id)) return false; const was = noBus(v) && toldOf(v.id); return !!was && !isPast(was); };
/** Rides the front desk still expects, for visits that were cancelled or no longer need the bus: [{ id, doctorName, was }]. */
const untoldCancels = () => [...cancelledVisits(), ...store.visits().filter(rideToCancel).map((v) => ({ id: v.id, doctorName: v.doctorName, was: toldOf(v.id) }))];
const cancelledVisits = () => Object.values(store.all()).filter((r) => r.kind === "steps" && r.cancelled && !r.deleted && store.canEdit(r.id))
  .map((r) => ({ id: r.id.slice("steps-".length), doctorName: r.cancelled, was: toldOf(r.id.slice("steps-".length)) }))
  .filter((c) => c.was && !isPast(c.was));
const isPast = (v) => toDate(v.date, v.time).getTime() + 3600e3 * 3 < Date.now();
const bySpecialty = () => {
  const groups = new Map();
  for (const d of store.doctors()) {
    const key = d.specialty.trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, { key, name: d.specialty, doctors: [] });
    groups.get(key).doctors.push(d);
  }
  return [...groups.values()];
};
/** True, after saying so, if the other person's change to a record arrived after this page opened it. */
function changedSince(record) {
  if (!record?.updatedAt || store.get(record.id)?.updatedAt === record.updatedAt) return false;
  alert("This was changed on the other phone while you had it open. Here is the new version. Please make your change again.");
  pick = {};
  render();
  return true;
}
/** Saves, and says so plainly if the phone would not keep it. */
function attempt(fn) {
  try { return fn(); } catch { alert("This could not be saved on this device. Check that storage is not full or turned off for this site."); return undefined; }
}
function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

/** The days the bus goes to an area, grouped by hours: [{ days: ["Monday", ...], hours: "9:00 AM to 3:00 PM" }]. */
function rideGroups(version, area) {
  const groups = new Map();
  for (const r of ridesFor(version, area)) {
    const hours = `${niceTime(r.first)} to ${niceTime(r.last)}`;
    groups.set(hours, [...(groups.get(hours) || []), ...r.days]);
  }
  return [...groups].map(([hours, days]) => ({ days: [...new Set(days)].sort().map((d) => DAY_NAMES[d]), hours }));
}

// ---- Visits (home) ----

/** Runs the calendar shortcut. It has proved reliable, so the event counts as added; the visit's own page can add it again or say it was not. */
function calendarButton(v, label, cls = "btn main") {
  return h("a", {
    class: cls, href: setLink(CONFIG.shortcutName, eventFor(v, bus(v.patient), store.settings(v.patient).visitMinutes)),
    onclick: () => setTimeout(() => { nowOnCalendar(v); if (route()[0]) location.replace("#/"); else render(); }, 800),
  }, label);
}
/** The front desk only hears about rides up to two months ahead. A later visit waits, unless it was moved there from a day they expect. */
const tooFar = (v) => v.date > lastDeskDay();
const waits = (v) => !noBus(v) && tooFar(v) && !toldOf(v.id);
/** The coming visits that need the bus and that the front desk should hear about now. A later one is among them only when they still expect it on an earlier day. */
const coming = (who) => store.visits().filter((v) => !isPast(v) && store.canEdit(v.id) && !noBus(v) && !waits(v) && (who === undefined || deskKey(v.patient) === deskKey(who)));
const cancels = (who) => untoldCancels().filter((c) => deskKey(c.was.patient) === deskKey(who));
/** Visits that were too far off when they were saved and have come within two months since, so nobody has been asked about them yet. */
const wasFar = (v) => !!v.far || v.date > lastDeskDay(new Date(v.updatedAt)); // `far` remembers it when only the notes, the name or the reason were saved since
const nowDue = () => coming().filter((v) => !toldOf(v.id) && wasFar(v));
const deskEmail = (who) => rideEmail(frontDesk(who).email, coming(who).map((v) => ({ ...v, was: toldOf(v.id) })), cancels(who), frontDesk(who).rider, lastDeskDay());
/**
 * This app cannot see whether an email was sent or a call was answered, so the main page asks. Until
 * the answer is yes, it counts as not done. Kept on the phone, because an iPhone may close the app while Mail is open.
 * question: { kind: "email" | "call", visit, told: [{ id, name, told, toldFor }], cancelled: [id] }, or null.
 * `visit` is the one it is about.
 */
const ASKING = "dr.asking";
let question = null;
try { question = JSON.parse(localStorage.getItem(ASKING)); } catch { /* nothing to ask */ }
let confirmed = null; // what the last yes was about, shown until this person moves on
function ask(what) {
  question = what;
  confirmed = null;
  attempt(() => { if (what) localStorage.setItem(ASKING, JSON.stringify(what)); else localStorage.removeItem(ASKING); return true; });
}
const tellingOf = (v) => ({ id: v.id, name: v.doctorName, told: stampOf(v), toldFor: v.patient || "" });
/** The email lists every coming visit, so once it is sent the front desk knows about them all. */
const askAboutEmail = (who, more) => ask({ kind: "email", told: coming(who).map(tellingOf), cancelled: cancels(who).map((c) => c.id), ...more });
function nowOnCalendar(v) {
  attempt(() => { calendar.sent(v); return true; });
  setStep(v, { added: stampOf(v) });
}
// Before versions 107 and 108 the main page also asked about the calendar. A question still open from then is answered here.
if (question?.removed) attempt(() => { calendar.forget(question.removed); return true; });
if (question?.added) {
  const { kind, visit, added } = question;
  attempt(() => { calendar.confirm(visit); return true; });
  if (store.get(visit)) setStep({ id: visit }, { added });
  ask(kind === "calendar" ? null : { ...question, added: undefined });
}
function saidYes({ visit, told = [], cancelled = [] }) {
  const requested = told.some((t) => store.get(`steps-${t.id}`)?.told !== t.told);
  for (const id of cancelled) attempt(() => { if (store.get(id)) setStep({ id }, { told: "", toldFor: "" }); else store.remove(`steps-${id}`); return true; });
  // A visit cancelled since then is one the front desk now expects, so its cancellation still has to be sent.
  for (const { id, name, ...t } of told) setStep({ id }, { ...t, ...(!store.get(id) && { cancelled: name }) });
  ask(null);
  confirmed = { desk: true, requested: requested || !cancelled.length, cancelled: cancelled.length > 0, visit };
}
const QUESTIONS = {
  email: ["Did you send the email to the front desk?", "Yes", "Not Yet"],
  call: ["Did you tell the front desk?", "Yes", "Not Yet"],
};
/** Asks for the email once visits come within two months. It stays until the front desk has been told. */
function dueCard() {
  const all = nowDue();
  return [...new Set(all.map((v) => deskKey(v.patient)))].map((key) => all.filter((v) => deskKey(v.patient) === key)).map((due) => h("section", { class: "card current" },
    h("p", { class: "when" }, "Time to request the bus"),
    due.map((v) => h("p", { class: "kind" }, longDate(v.date), h("br"), v.doctorName, v.patient && [h("br"), v.patient])),
    deskButton({ who: due[0].patient, next: due[0].id, call: { told: due.map(tellingOf) } })));
}
function askCard() {
  if (confirmed) {
    const v = store.get(confirmed.visit);
    return h("section", { class: "card current", role: "status" },
      confirmed.calendar && jobLine(true, "Calendar updated"), confirmed.desk && confirmed.requested && jobLine(true, "Bus requested"), confirmed.desk && confirmed.cancelled && jobLine(true, "Bus cancelled"),
      !confirmed.desk && v && !deskDone(v) && !waits(v) && [deskLine(v, true), visitDeskButton(v)]);
  }
  if (!question) return dueCard();
  const [words, yes, no] = QUESTIONS[question.kind];
  return h("section", { class: "card current" },
    h("p", { class: "when" }, words),
    h("button", { class: "main", type: "button", onclick: () => { saidYes(question); render(); } }, yes),
    h("button", { type: "button", onclick: () => { ask(null); render(); } }, no));
}
/**
 * Tells the front desk by email, or by phone when that is all this place has. With neither, it asks for one first.
 * `call` is what a call would tell them: { told, cancelled }. `again` is for something they have already been told.
 * With `line`, it is that status line instead of a button.
 */
function deskButton({ who, again = false, call, next = "", line }) {
  const { email, phone } = frontDesk(who);
  const button = (href, label, then) => h("a", {
    class: line ? "do" : `btn ${again ? "" : "main"}`, href,
    onclick: then && (() => setTimeout(() => { then(); if (route()[0]) location.replace("#/"); else render(); }, 800)),
  }, line || label);
  if (email) return button(deskEmail(who), again ? "Send to Front Desk Again" : "Email Front Desk", () => askAboutEmail(who, { visit: next }));
  if (phone) return button(telLink(phone), again ? "Call Front Desk Again" : "Call Front Desk", () => ask({ kind: "call", visit: next, told: [], cancelled: [], ...call }));
  return button(`#/desk/${next}`, "Contact Front Desk");
}
const visitDeskButton = (v, again, line) => deskButton({ who: v.patient, again, line, next: v.id, call: noBus(v) ? { cancelled: [v.id] } : { told: [tellingOf(v)] } });
const phoneDeskField = (who) => h("label", {}, `${bus(who).name} front desk phone`, h("input", { name: "desk", type: "tel", autocomplete: "off", value: phoneText(frontDesk(who).phone) }));
const emailField = (who) => h("label", {}, `${bus(who).name} front desk email`, h("input", { name: "email", type: "email", autocomplete: "off", value: frontDesk(who).email }));
const riderField = (value) => h("label", {}, "Name and apartment for ride requests", h("input", { name: "rider", autocomplete: "off", autocapitalize: "words", value }));
const saveSettings = (change, who) => store.saveSettings(change, who);
/** The family's own place keeps the name and apartment as a setting, as it always has. Another place has its own. */
const ownPlace = (scheduleId, who) => (store.settings(who).scheduleId || DEFAULT_SCHEDULE.id) === scheduleId;
const saveRider = (scheduleId, rider, who) => { if (ownPlace(scheduleId, who)) saveSettings({ rider }, who); else saveFrontDesk(scheduleId, { rider }); };

const SHORTCUT = "dr.shortcut"; // which shortcut this person says is on this phone
const SHORTCUT_ADDED = `${CONFIG.shortcutName}, version 47`; // change this when everyone needs to add it again
const hasShortcut = () => localStorage.getItem(SHORTCUT) === SHORTCUT_ADDED;
/**
 * An app opened from the Home Screen shows a shortcut file as text and has no way to download it, so that has to happen
 * in Safari. An iCloud link opens the Shortcuts app from anywhere.
 */
const shortcutLink = (page = "get.html") => (CONFIG.shortcutUrl.startsWith("https:") ? CONFIG.shortcutUrl
  : navigator.standalone ? `x-safari-${new URL(page, location.href.split("#")[0])}` : page);
/** True when this phone has a shortcut from before one that everyone needs. */
const oldShortcut = () => !hasShortcut() && !!localStorage.getItem(SHORTCUT);
const shortcutButton = () => h("a", { class: `btn ${hasShortcut() ? "" : "main"}`, href: hasShortcut() || oldShortcut() ? shortcutLink("get.html#update") : shortcutLink() },
  hasShortcut() || oldShortcut() ? "Update Shortcut" : "Get the Calendar Shortcut");

/**
 * Puts a saved visit on the calendar and opens the ride request, in one go. The shortcut does both, because an iPhone
 * does not come back to this app after running one.
 */
function schedule(v, tellDesk = true) {
  const email = tellDesk && (coming().some((x) => x.id === v.id) || rideToCancel(v)) && frontDesk(v.patient).email;
  const link = setLink(CONFIG.shortcutName, eventFor(v, bus(v.patient), store.settings(v.patient).visitMinutes),
    email && deskEmail(v.patient));
  nowOnCalendar(v);
  if (email) askAboutEmail(v.patient, { visit: v.id });
  else {
    ask(null);
    if (tellDesk && !deskDone(v) && !waits(v)) confirmed = { calendar: true, visit: v.id }; // offers to call them next
  }
  toMain();
  location.href = link;
}
/** Shows the main page at once. The iPhone may leave for another app before a normal change of page is done, and come back to the old one. */
function toMain() {
  history.replaceState(null, "", "#/");
  render();
}
const hasDesk = (who) => !!(frontDesk(who).email || frontDesk(who).phone);
const NO_DESK = "dr.nodesk"; // the schedule this person chose to use without the front desk's email or phone
/** After a visit is saved or changed. The first time, this phone needs the shortcut and a way to reach the front desk. */
const afterSaving = (v, tellDesk = true) => (hasShortcut() && (!tellDesk || hasDesk(v.patient) || noBus(v) || waits(v) || localStorage.getItem(NO_DESK) === bus(v.patient).id) ? schedule(v, tellDesk) : location.replace(`#/finish/${v.id}`));
function finishPage(id) {
  const v = store.get(id);
  if (!v) return home();
  const askDesk = !hasDesk(v.patient) && !noBus(v) && !waits(v);
  return [
    h("h1", {}, "Finish scheduling"),
    !hasShortcut() && h("section", { class: "card" },
      h("p", {}, `${oldShortcut() ? "The calendar shortcut has a fix. " : ""}Do this once on this iPhone, then come back here.`), shortcutButton()),
    askDesk && h("section", { class: "card" }, deskForm(v.patient)),
    h("button", {
      class: "main", type: "button", onclick: () => { attempt(() => { localStorage.setItem(SHORTCUT, SHORTCUT_ADDED); if (askDesk) localStorage.setItem(NO_DESK, bus(v.patient).id); return true; }); schedule(v, !deskDone(v)); },
    }, `${hasShortcut() ? "Finish" : "I Added It. Finish"} ${askDesk ? "Without the Front Desk" : "Scheduling"}`),
    h("a", { class: "btn", href: "#/" }, "Not Now"),
  ];
}
const deskForm = (who) => saveForm("desk", [emailField(who), phoneDeskField(who), riderField(frontDesk(who).rider)], (f) => {
  saveFrontDesk(bus(who).id, { email: f.email.value.trim(), phone: f.desk.value.trim() });
  saveRider(bus(who).id, f.rider.value.trim(), who);
  setTimeout(() => render(true));
});

/** Asks how to reach the front desk, the first time. */
function deskPage(id) {
  const v = store.get(id);
  return [
    back(v ? `#/visit/${id}` : "#/"),
    h("h1", {}, "Front desk"),
    h("section", { class: "card" }, deskForm(v?.patient)),
    v && hasDesk(v.patient) && visitDeskButton(v),
  ];
}

/** Says whether a job is done in words as well as by color. */
const jobLine = (done, yes, no) => h("p", { class: `job ${done ? "yes" : "no"}` }, h("span", { class: "mark", "aria-hidden": "true" }, done ? "✓" : "✗"), done ? yes : no);
/** After a status was switched by hand, the main page does not go on asking about, or repeating, what it now says. */
function switched(v) {
  confirmed = null;
  if (question?.visit === v.id && (deskDone(v) || waits(v))) ask(null);
  render(true);
}
/** The other phone may have added the visit, and then only a change makes this phone's calendar out of date. */
const calendarDone = (v) => calendar.state(v) === "current" || (calendar.state(v) === "none" && !!stepsOf(v).added);
/** On the main page a line that is not done does the job when tapped. One that is done, or `still`, is only words. */
function calendarLine(v, still = false) {
  const line = jobLine(calendarDone(v), "Calendar updated", "Calendar not updated");
  if (still || calendarDone(v)) return line;
  return hasShortcut() ? calendarButton(v, line, "do") : h("a", { class: "do", href: `#/finish/${v.id}` }, line);
}
const deskDone = (v) => (noBus(v) ? !rideToCancel(v) : stepsOf(v).told);
/** A visit without the bus does not concern the front desk, unless they still have a ride planned for it. */
function deskLine(v, still = false) {
  if (noBus(v) && !rideToCancel(v)) return null;
  if (waits(v)) return h("p", { class: "kind" }, `Request the bus starting ${shortDate(firstDeskDay(v.date))}`);
  const line = noBus(v) ? jobLine(false, "", "Bus not cancelled") : jobLine(deskDone(v), "Bus requested", "Bus not requested");
  return still || deskDone(v) ? line : visitDeskButton(v, false, line);
}
// On a visit's own page a status can be set by hand, for when someone did it another way or it did not work.
const markButton = (done, word, onclick) => h("button", { type: "button", onclick }, `Mark ${word.replace(/(?=\S+$)/, done ? "as Not " : "as ")}`);
const markCalendar = (v) => markButton(calendarDone(v), "Calendar Updated", () => {
  const done = !calendarDone(v);
  attempt(() => { calendar.sent(v, done); return true; });
  setStep(v, { added: done ? stampOf(v) : "" });
  switched(v);
});
const markDesk = (v) => markButton(deskDone(v), noBus(v) ? "Bus Cancelled" : "Bus Requested", () => {
  setStep(v, noBus(v) || deskDone(v) ? { told: "", toldFor: "" } : { told: stampOf(v), toldFor: v.patient || "" });
  switched(v);
});
const driverField = (value = "", oninput) => h("label", {}, "Who is giving the ride?", optional(), h("input", { name: "driver", autocomplete: "off", autocapitalize: "words", maxlength: 60, value, oninput }));
function askAlternate(v) {
  let driver = "";
  askYes("Is alternate transportation arranged?", () => switchAlternate(v, driver.trim()), "Not Yet", undefined, driverField("", (e) => { driver = e.target.value; }));
}
/** Only a visit outside the bus schedule has this still to do, and only until the bus is requested: it needs one ride or the other. */
function alternateLine(v) {
  if (atHome(v) || (noBus(v) && !v.alternate)) return null;
  if (v.alternate) return jobLine(true, `Alternate transportation: ${v.driver || "Arranged"}`);
  return !deskDone(v) && !waits(v) && !busCanMake(areaOf(v), v) && h("button", { class: "do", type: "button", onclick: () => askAlternate(v) }, jobLine(false, "", "Alternate transportation: Not arranged yet"));
}
/** Whether the bus is needed is only ever this person's choice: a visit outside the schedule may still get a ride. */
const alternateButton = (v) => h("button", { type: "button", onclick: () => (v.alternate ? switchAlternate(v) : askAlternate(v)) }, v.alternate ? "Use the Bus Instead" : "Alternate Transportation");
function askYes(words, then, no = "Not Yet", otherwise = () => {}, field = null) {
  const box = h("dialog", { onclose: () => box.remove() }, h("p", {}, words), field,
    h("button", { class: "main", type: "button", autofocus: true, onclick: () => { box.close(); then(); } }, "Yes"),
    h("button", { type: "button", onclick: () => { box.close(); otherwise(); } }, no));
  view.append(box);
  box.showModal();
}
/** An email may have been sent with a visit taken out by hand, so only this person knows if the front desk expects to give the ride. */
function askRide(id, then) {
  const told = toldOf(id);
  const inEmail = question?.told?.some((t) => t.id === id); // the question about that email is still open
  if (!inEmail && (!told || isPast(told))) return then();
  return askYes("Does the front desk have a ride to cancel?", then, "No", () => {
    if (inEmail) ask({ ...question, told: question.told.filter((t) => t.id !== id) });
    if (told) setStep({ id }, { told: "", toldFor: "" });
    then();
  });
}
const switchAlternate = (v, driver = "") => (v.alternate ? saveAlternate(v) : askRide(v.id, () => saveAlternate(v, driver)));
function saveAlternate(v, driver = "") {
  if (changedSince(v)) return;
  const saved = attempt(() => store.put({ ...v, alternate: !v.alternate, driver, special: v.special || (!!v.alternate && !busCanMake(areaOf(v), v)) }));
  if (!saved) return;
  // Without a ride to cancel or an out front time to take off the calendar, there is nothing to send.
  if (saved.alternate && !rideToCancel(saved) && calendar.state(saved) !== "old") toMain();
  else afterSaving(saved);
}
const readyLine = (v) => {
  const front = outFront(v, bus(v.patient));
  return [fitLine(v), front ? h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(front))}`) : atHome(v) && h("p", { class: "kind" }, AT_HOME)];
};
/** An office's area on someone's bus schedule. What was set for the office counts when that schedule has such an area, or else the town in the address. */
function areaFor(o, who) {
  if (!o || atHome(o)) return o?.area || "none";
  const areas = areasOf(bus(who));
  return areas.includes(o.area) || (o.area === "none" && bus(who).id === bus().id) ? o.area : areaFromAddress(areas, o.address) || "none";
}
/** The bus area a visit is in. */
const areaOf = (v) => areaFor(store.get(v.doctorId)?.offices.find((o) => o.address === v.address) || { address: v.address }, v.patient);
/** Worked out each time from the schedule for that day. It says nothing about whether the ride is booked. */
const fitLine = (v) => {
  if (noBus(v)) return null;
  const fits = busCanMake(areaOf(v), v);
  return h("p", { class: fits ? "kind" : "kind note" }, fits ? "(Fits the bus schedule)" : "Outside of bus schedule");
};

/** Opens a text with the address. On the main page only a visit with alternate transportation has it: the bus knows the way. */
const shareButton = (v) => !atHome(v) && v.address && h("a", { class: "btn", href: addressText(v) }, "Share Address With Ride");
/** Under a heading with its day, a card leaves the date out. */
function visitCard(v, underDay = false) {
  return h("section", { class: "card" },
    h("a", { class: "open", href: `#/visit/${v.id}` },
      underDay ? h("p", { class: "time" }, niceTime(v.time)) : h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
      h("p", {}, v.reason && h("span", { class: "kind reason" }, v.reason), h("strong", {}, v.doctorName), h("span", { class: "kind" }, v.specialty), v.patient && h("span", { class: "kind who" }, v.patient)),
      !isPast(v) && readyLine(v)),
    changedBus(v) && h("p", { class: "warn" }, `${bus(v.patient).name} changed its bus hours. This visit no longer fits.`),
    store.canEdit(v.id) && (isPast(v) ? deleteButton(v) : [
      [calendarLine(v), deskLine(v), alternateLine(v)],
      v.alternate && shareButton(v),
      h("a", { class: "btn", href: `#/visit/${v.id}`, "aria-label": `Edit visit with ${v.doctorName}` }, "Edit")]));
}
/** True when a facility published new hours after this visit was made, and the bus can no longer make it. */
function changedBus(v) {
  const s = bus(v.patient);
  return s.updated > FIRST && s.updated > toYmd(new Date(v.updatedAt)) && !isPast(v) && !noBus(v) && !v.special && !busCanMake(areaOf(v), v);
}
/** Takes a past visit off the list. Its calendar event stays and the front desk has nothing to hear. */
const deleteButton = (v, then = () => render(true)) => h("button", {
  class: "stop", type: "button", "aria-label": `Delete visit with ${v.doctorName} on ${longDate(v.date)}`,
  onclick: () => askFirst(`Delete the ${longDate(v.date)} visit with ${v.doctorName}?${cloud.shared() ? " It will be deleted for everyone who shares this list." : ""}`, "Keep It", "Delete", () => {
    if (removeVisit(v.id)) { calendar.forget(v.id); then(); }
  }),
}, "Delete");
let pastOpen = false; // stays open while visits are deleted from it
const pastVisits = (list) => list.length > 0 && h("details", { open: pastOpen, ontoggle: (e) => { if (e.target.isConnected) pastOpen = e.target.open; } },
  h("summary", { class: "back" }, `Past Visits (${list.length})`), list.map((v) => visitCard(v)));
/** The other phone may have added it, and then this phone's own calendar has nothing to say. */
function calendarLabel(v) {
  if (calendar.state(v) === "old") return ["Update Calendar"];
  return calendar.state(v) !== "undone" && stepsOf(v).added ? ["Add to Calendar Again", "btn"] : ["Add to Calendar"];
}

/** Cancels a visit, takes it off this phone's calendar, and opens the email if the front desk expects it. */
function cancelVisit(v) {
  const onCalendar = hasShortcut() && calendar.state(v) !== "none";
  if (!removeVisit(v.id)) return;
  const email = frontDesk(v.patient).email && cancels(v.patient).some((c) => c.id === v.id) && deskEmail(v.patient);
  if (onCalendar) attempt(() => { calendar.forget(v.id); return true; });
  if (email) askAboutEmail(v.patient);
  else if (onCalendar) confirmed = { calendar: true };
  toMain();
  if (onCalendar) location.href = removeLink(CONFIG.shortcutName, v.id, email);
  else if (email) location.href = email;
}

/** A visit cancelled on the other phone that is still on this phone's calendar, or that the front desk still expects. */
function cancelledCard({ id, title, date, time, patient, onCalendar, untold }) {
  const leftToDo = [untold && "The front desk has not been told that this ride is cancelled.", onCalendar && "This visit may still be on your calendar."].filter(Boolean).join(" ");
  const remove = () => {
    attempt(() => { store.remove(`steps-${id}`); calendar.forget(id); return true; });
    if (question && !question.visit && question.cancelled?.includes(id)) ask(null);
    render(true);
  };
  const remover = h("a", {
    class: "do", href: removeLink(CONFIG.shortcutName, id), onclick: () => setTimeout(() => { attempt(() => { calendar.forget(id); return true; }); render(true); }, 800),
  }, jobLine(false, "", "Calendar not updated"));
  return h("section", { class: "card" },
    h("p", { class: "when" }, "Cancelled visit"),
    h("p", {}, h("strong", {}, title), `${longDate(date)}, ${niceTime(time)}`),
    untold && deskButton({ who: patient, call: { cancelled: [id] }, line: jobLine(false, "", "Bus not cancelled") }),
    onCalendar && remover,
    h("button", { class: "stop", type: "button", onclick: () => askFirst(leftToDo, "Keep It", "Delete", remove) }, "Delete"));
}
function cancelledCards() {
  const cards = new Map(calendar.leftovers((id) => !!store.get(id) || store.moved(id)).map((e) => [e.id, { ...e, onCalendar: true }]));
  for (const c of cancelledVisits()) cards.set(c.id, { id: c.id, title: c.doctorName, ...c.was, ...cards.get(c.id), untold: true });
  return [...cards.values()].map(cancelledCard);
}

/** The very first page. Signing in is all a new phone needs: it finds the lists this person already has. */
function welcome() {
  const problem = h("p", { class: "error", role: "alert" }, message);
  return [
    h("h1", { class: "first" }, "Doctor Visits"),
    problem,
    h("button", { class: "main", type: "button", onclick: async () => { try { await cloud.connect(); } catch (e) { problem.textContent = e.message; } } }, "Sign In"),
    h("p", { class: "kind" }, "Use your Microsoft account. Your list stays in your own OneDrive."),
    h("a", { class: "btn", href: "#/join" }, "I Have an Invitation"),
    h("button", { type: "button", onclick: () => { if (attempt(() => { localStorage.setItem(LOCAL, "1"); store.saveSettings({ scheduleId: NO_BUS.id }); return true; })) render(); } }, "Use Without Signing In"),
    h("p", {}, h("a", { href: "privacy.html" }, "Privacy"), " · ", h("a", { href: "terms.html" }, "Terms")),
  ];
}
const isNewPhone = () => cloud.available() && !cloud.shared() && !localStorage.getItem(LOCAL) && store.isEmpty();

/** In Safari on an iPhone, which keeps its own copy apart from the app on the Home Screen. */
const homeScreenCard = () => navigator.standalone === false && cloud.shared() && h("section", { class: "card current" },
  h("p", { class: "when" }, "Put this on your Home Screen"),
  h("ol", { class: "steps" }, h("li", {}, "Tap Share, then ", h("b", {}, "Add to Home Screen"), "."), h("li", {}, "Open Doctor Visits there and tap ", h("b", {}, "Sign In"), ".")));
/** Lists that stopped opening, and ones the family made that this phone doesn't have yet. */
const listCards = () => [
  store.lists().filter((l) => cloud.trouble(l.id) === "noaccess").map((l) => h("section", { class: "card current" },
    h("p", { class: "when" }, `${l.name ? `${l.name}'s visits` : "The shared list"} can't be opened any more`),
    h("button", { class: "stop", type: "button", onclick: () => askFirst("Remove it from this phone?", "Keep It", "Remove", async () => { await cloud.leave(l.id); render(); }) }, "Remove From This Phone"))),
  store.lists().some((l) => cloud.trouble(l.id) === "look") && h("p", { class: "warn" }, "You can only look at the shared list. What you change stays on this phone."),
  store.lists().some((l) => cloud.trouble(l.id) === "newer") && h("p", { class: "warn" }, "Someone has a newer version of this app. Close it and open it again to catch up."),
  cloud.offered().map((o) => h("section", { class: "card current" },
    h("p", { class: "when" }, `${o.name}'s visits are in a list of their own now`),
    h("button", { class: "main", type: "button", onclick: async () => { try { await cloud.openOffer(o); } catch (e) { alert(e.message); } } }, "Open It"))),
];
/** A facility published hours that are newer than the family's own version. Theirs stays until they choose. */
function newHoursCard(s) {
  const now = published.find(s.id);
  return hasNewer(s, now) && h("section", { class: "card current" },
    h("p", { class: "when" }, `${now.name} changed its bus schedule`),
    h("p", {}, `New on ${longDate(now.updated)}. You are using your own version.`),
    h("details", {}, h("summary", { class: "btn" }, "See New Hours"), hoursOf(now)),
    h("button", { class: "main", type: "button", onclick: () => { attempt(() => { store.remove(s.id); return true; }); render(true); } }, "Use New Hours"),
    h("button", { type: "button", onclick: () => { attempt(() => store.put({ ...s, base: now.updated })); render(true); } }, "Keep Mine"));
}
const schedulesInUse = () => [...new Map([bus(), ...store.people().map((p) => bus(p.name))].map((s) => [s.id, s])).values()];

function home() {
  if (isNewPhone()) return welcome();
  const visits = store.visits();
  const next = visits.filter((v) => !isPast(v));
  const past = visits.filter(isPast).reverse();
  const adding = store.canAdd() || !cloud.shared(); // someone who only looks at a list has nothing to add
  const hasDoctors = store.doctors().length > 0 || !adding;
  return [
    hasDoctors ? h("h1", {}, "Doctor visits") : h("h1", { class: "first" }, h("span", { class: "tag" }, "Step 1"), " Add your doctors"),
    cloud.shared() && cloud.status() === "signin" && h("button", {
      class: "main", type: "button", onclick: async () => { try { await cloud.signInAgain("#/"); } catch (e) { message = e.message; go("#/settings"); } },
    }, "Sharing Is Paused. Tap to Sign In."),
    homeScreenCard(),
    listCards(),
    schedulesInUse().map(newHoursCard),
    askCard(),
    !adding ? null : hasDoctors
      ? h("a", { class: "btn main", href: "#/schedule" }, "New Visit")
      : [h("a", { class: "btn main", href: "#/find" }, "Find a Doctor"), h("a", { class: "btn", href: "#/doctor/new" }, "Add Doctor Myself")],
    cancelledCards(),
    hasDoctors && !next.length && h("h2", {}, "Coming up"),
    hasDoctors && (next.length ? [...new Set(next.map((v) => v.date))].map((day) => [h("h2", { class: "group" }, longDate(day)), next.filter((v) => v.date === day).map((v) => visitCard(v, true))]) : h("p", { class: "kind" }, "No visits scheduled.")),
    pastVisits(past),
  ];
}

// ---- Scheduling ----

/** The first office in a doctor's list is the usual one. With a visit, choosing a time changes that visit instead of adding one. */
const officeHref = (d, o, visitId) => `#/schedule/doctor/${d.id}/${o.id}${visitId ? `/${visitId}` : ""}`;
/** The office a visit is at. Home stays home, also when its address was added or changed since. */
const officeOf = (d, v) => d.offices.find((o) => o.address === v.address) || (atHome(v) ? d.offices.find(atHome) : undefined);
const officesHref = (d, visitId) => `#/schedule/offices/${d.id}${visitId ? `/${visitId}` : ""}`;
/** What a doctor is called on screen: the practice stands in when there is no doctor's name. */
const titleOf = (d) => d.name || d.practice || "";
const practiceOf = (d) => (d.name && d.practice) || "";
const mapSearch = (d) => `https://maps.apple.com/search?query=${encodeURIComponent([d.name, d.practice, d.specialty].filter(Boolean).join(" "))}`;
/** True if the bus can make this day and time at an area, whatever the notice. */
const busCanMake = (area, v, who = v.patient) => fitsBus(bus(who), v.date, v.time, area);

let listAt = 0; // how far down a list of doctors was when one was opened, so that going back returns there
/** Every doctor under a heading with the specialty. */
const doctorList = (hrefOf) => bySpecialty().map((g) => [h("h2", { class: "group" }, g.name || "Other"),
  h("nav", { class: "card list", "aria-label": g.name || "Other" }, g.doctors.map((d) => h("a", { href: hrefOf(d), onclick: () => { listAt = scrollY; } },
    h("strong", {}, titleOf(d)), practiceOf(d) && h("span", {}, practiceOf(d)))))]);

/** Asked first when people here live at different places, as the bus hours depend on it. */
function whoPage() {
  const choose = (name) => { pick = { patient: name, known: !!name }; render(); };
  return [
    back("#/", "Visits"),
    h("h1", {}, "Who is this visit for?"),
    store.people().filter((p) => p.canEdit).map((p) => h("button", { class: "main", type: "button", onclick: () => choose(p.name) }, p.name)),
    h("button", { type: "button", onclick: () => choose("") }, "Someone Else"),
  ];
}
const mustAskWho = () => pick.patient === undefined && manyPlaces();

/** The first step of a new visit. */
function whichDoctor() {
  if (mustAskWho()) return whoPage();
  return [
    back("#/", "Visits"),
    h("h1", {}, "Which doctor?"),
    doctorList((d) => officeHref(d, d.offices[0])),
    h("a", { class: `btn ${store.doctors().length ? "" : "main"}`, href: "#/find" }, "Find a New Doctor"),
    !store.doctors().length && h("a", { class: "btn", href: "#/doctor/new" }, "Add Doctor Myself"),
  ];
}

/** Choose another of the doctor's offices, for a new visit or for one already saved. */
/** True, after saying so, if the other person has this doctor open for editing. */
async function beingEdited(d) {
  if ((await edits.isFree(d.id)) || cloud.status() !== "saved") return false;
  alert(`${gateName("")} is editing ${titleOf(d)} right now. Try again when they are done.`);
  return true;
}

function chooseOffice(docId, visitId) {
  const d = store.get(docId);
  const v = visitId && store.get(visitId);
  if (!d || (visitId && !v)) return home();
  const current = v ? officeOf(d, v)?.id : pick.office;
  const choose = (o) => {
    if (!v) return go(officeHref(d, o));
    if (!v.special && !v.alternate && !atHome(o) && !noBus(v) && !busCanMake(areaFor(o, v.patient), v)) return go(officeHref(d, o, v.id));
    if (o.id === current) return location.replace(`#/visit/${v.id}`);
    const moved = attempt(() => store.put({ ...v, address: o.address, phone: o.phone, ...(atHome(o) && { special: false, alternate: false }) }));
    return moved && afterSaving(moved);
  };
  const chooseHome = async () => {
    if (await beingEdited(d)) return;
    const now = store.get(d.id);
    const o = now.offices.find(atHome) || { id: newId(), address: AT_HOME, area: "home", phone: now.offices[0].phone, phone2: now.offices[0].phone2 };
    if (now.offices.includes(o) || attempt(() => store.put({ ...now, offices: [...now.offices, o] }))) choose(o);
  };
  const fields = officeFields({}, 0, "New office");
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!filledIn(form)) return;
      if (await beingEdited(d)) return;
      const o = readOffice(fields);
      if (attempt(() => store.put({ ...store.get(d.id), offices: [...store.get(d.id).offices, o] }))) choose(o);
    },
  }, fields, h("button", { class: "main" }, "Save and Use This Office"));
  return [
    back(v ? `#/visit/${v.id}` : officeHref(d, d.offices.find((o) => o.id === current) || d.offices[0])),
    h("h1", {}, `Which ${titleOf(d)} office?`),
    d.offices.map((o, i) => h("button", { type: "button", class: "card office", "aria-pressed": String(o.id === current), onclick: () => choose(o) },
      h("strong", {}, i ? atHome(o) ? AT_HOME : o.area === "none" ? townOf(o) || "Another office" : o.area : "Usual office"),
      h("span", { class: "address" }, i ? streetOf(o) : o.address),
      h("span", { class: `choose ${o.id === current ? "ready" : ""}` },
        h("span", { class: "box", "aria-hidden": "true" }, o.id === current ? "✓" : ""), o.id === current ? "Selected office" : "Use this office"),
      v && !v.special && !v.alternate && !atHome(o) && o.id !== current && !noBus(v) && !busCanMake(areaFor(o, v.patient), v) && h("span", { class: "note" }, "The bus can't go there at this visit's day and time. You would pick a new time."))),
    !d.offices.some(atHome) && h("button", { type: "button", class: "card office", onclick: chooseHome },
      h("strong", {}, AT_HOME), h("span", { class: "choose" }, h("span", { class: "box", "aria-hidden": "true" }), "Have this visit at home")),
    h("details", {}, h("summary", { class: "back" }, "Use an Office That Isn't Listed"),
      h("p", {}, "Ask the doctor's office for the address and phone number, or look for them on the map. It is saved here for next time."),
      h("a", { class: "btn", href: mapSearch(d), target: "_blank", rel: "noopener" }, "Look on the Map"),
      form),
  ];
}

let pick = {}; // the day and time being chosen, kept while on one office's page

function chooseTime(docId, officeId, visitId) {
  const d = store.get(docId);
  const v = visitId && store.get(visitId);
  const o = d?.offices.find((x) => x.id === officeId);
  if (!o || (visitId && !v)) return whichDoctor();
  const key = `${docId}/${officeId}/${visitId}`;
  const anyTime = !!(v?.special || v?.alternate);
  const keep = v && (anyTime || atHome(o));
  const who = v ? v.patient || "" : pick.patient;
  if (!v && mustAskWho()) return whoPage();
  const noRides = bus(who ?? usualPatient()).id === NO_BUS.id;
  const area = areaFor(o, who ?? usualPatient());
  if (pick.key !== key) pick = { key, ...(who !== undefined && { patient: who, known: pick.known }), month: (firstRideDay(bus(who ?? usualPatient()), area) || toYmd(new Date())).slice(0, 7), day: keep ? v.date : "", own: keep ? v.time : "", time: "", office: officeId, special: anyTime && !atHome(o) && !noRides };
  if (pick.time) return confirmVisit(d, o, v);

  const head = [
    v ? back(`#/visit/${v.id}`) : back("#/schedule"),
    h("h1", {}, titleOf(d)),
    h("p", { class: "under" }, d.specialty),
    v && h("p", { class: "note" }, `Pick a new time. Your visit stays ${longDate(v.date)} at ${niceTime(v.time)} until you save the new one.`),
    h("div", { class: "card" }, h("p", {}, h("b", {}, o === d.offices[0] ? "Usual office" : "Different office"), h("br"), practiceOf(d) && [practiceOf(d), h("br")], h("span", { class: "address" }, o.address)),
      h("a", { class: "btn", href: officesHref(d, v?.id) }, "Change Office")),
  ];
  const special = h("button", { type: "button", onclick: () => { pick.special = true; pick.day = ""; render(); } }, "Other Day or Time");
  if (pick.special || atHome(o) || noRides) return [...head, ownTimeForm(atHome(o) || noRides, area)];
  if (!pickBus().versions.some((x) => ridesFor(x, area).length)) {
    return [...head, h("div", { class: "card note" }, h("p", {}, "The bus schedule does not list this office's area, so there are no ride times to show."),
      h("p", {}, "Call the front desk to ask about a ride.")),
      callButton(frontDesk(pick.patient ?? usualPatient()).phone, "Call the Front Desk"),
      special, h("a", { class: "btn", href: `#/doctor/${d.id}` }, "Change the Office's Area")];
  }
  return [
    ...head,
    phonesOf(o).map((phone, i) => callButton(phone, [h("span", {}, i ? "Call Second Number" : "Call Office"), h("span", { class: "number" }, phone)], i ? "call" : "main call")),
    pickBus().pending && h("p", { class: "warn" }, "These hours may be changing. Call the front desk."),
    pickBus().note && h("p", { class: "note" }, pickBus().note),
    ridesBox(area),
    monthView(area),
    pick.day && timesView(area),
    special,
  ];
}

/** The other visits on a day, for either person. The visit being moved is not one of them. */
const sameDay = (day) => store.visits().filter((v) => v.date === day && !pick.key.endsWith(`/${v.id}`));
const sameDayLines = (visits) => [
  h("span", { class: "head" }, `You already have ${visits.length === 1 ? "a visit" : `${visits.length} visits`} that day`),
  visits.map((v) => h("span", { class: "other" }, longDate(v.date), h("br"), niceTime(v.time), h("br"), v.doctorName, v.patient && [h("br"), v.patient])),
];
const sameDayWarning = (day) => { const visits = sameDay(day); return visits.length > 0 && h("div", { class: "warn", role: "status" }, sameDayLines(visits)); };
/** Before a day with another visit is used, says which visit that is. */
function checkDay(day, then) {
  const visits = sameDay(day);
  if (visits.length) askFirst(sameDayLines(visits), "Pick Another Day", "Use This Day Anyway", then);
  else then();
}

/** Any day and time, for a visit outside the bus schedule or at home. */
function ownTimeForm(isHome, area) {
  let settled = pick.day; // the day that is fine to use: the visit's own, one without another visit, or one kept anyway
  const day = h("input", { name: "day", type: "date", required: true, min: toYmd(new Date()), value: pick.day });
  const time = h("input", { name: "time", type: "time", required: true, value: pick.own || "" });
  const warning = h("div", {});
  const rest = h("div", {}, h("label", {}, "Time", time), h("button", { class: "main" }, "Continue"));
  /** The time is only asked for once the day is settled, so that a warning always comes first. */
  const show = () => {
    const open = !!day.value && day.value !== settled;
    warning.replaceChildren(...[sameDayWarning(day.value), open && [
      h("button", { class: "main", type: "button", onclick: () => { day.value = pick.day = ""; show(); day.focus(); } }, "Pick Another Day"),
      h("button", { class: "stop", type: "button", onclick: () => { settled = day.value; show(); } }, "Use This Day Anyway")]].flat().filter(Boolean));
    rest.hidden = !day.value || open;
  };
  const form = h("form", {
    class: "card",
    oninput: () => {
      if (day.value && !sameDay(day.value).length) settled = day.value;
      pick.day = day.value;
      pick.own = time.value;
      time.setCustomValidity("");
      show();
      if (day.value && day.value !== settled) day.parentElement.scrollIntoView({ behavior: "smooth", block: "start" }); // brings all of the warning on screen
    },
    onsubmit: (e) => {
      e.preventDefault();
      if (day.value !== settled) return;
      if (toDate(day.value, time.value) < new Date()) {
        time.setCustomValidity("Pick a time that has not passed.");
        time.reportValidity();
        return;
      }
      pick.day = day.value;
      pick.time = time.value;
      // A time the bus makes anyway, with enough notice, is a regular ride.
      const notice = toDate(pick.day, pick.time) - new Date() >= pickBus().notice * 3600e3;
      pick.special = !isHome && !(notice && busCanMake(area, { date: pick.day, time: pick.time }, pick.patient ?? usualPatient()));
      render();
    },
  },
    h("p", { class: "when" }, "Any day or time"),
    h("label", {}, "Day", day),
    warning,
    rest,
    !isHome && h("button", { type: "button", onclick: () => { pick.special = pick.alternate = false; pick.day = ""; render(); } }, "Use the Bus Schedule"));
  show();
  return form;
}

/** Bus days and hours for the month on screen. If they change during it, each set shows with its dates. */
function ridesBox(area) {
  const [y, m] = pick.month.split("-").map(Number);
  const today = toYmd(new Date());
  const shown = new Set();
  for (let i = 1; i <= new Date(y, m, 0).getDate(); i++) {
    const ymd = toYmd(new Date(y, m - 1, i, 12));
    if (ymd >= today) shown.add(versionOn(pickBus(), ymd));
  }
  const starts = [...shown].filter((v) => !v.until && v.from.startsWith(pick.month) && v.from > today);
  const label = (v) => (v.until ? hoursName(v) : starts.includes(v) ? `From ${shortDate(v.from)}` : starts.length ? `Before ${shortDate(starts[0].from)}` : "Other days");
  return h("section", { class: "rides", "aria-label": "Bus days and times" }, h("h2", {}, area), [...shown].map((v) => [
    shown.size > 1 && h("p", { class: "from" }, label(v)),
    rideGroups(v, area).map((g) => h("p", {}, g.days.map((d) => h("span", { class: "day" }, d)), h("span", { class: "hours" }, g.hours))),
    !ridesFor(v, area).length && h("p", {}, h("span", { class: "hours" }, "No rides"))]));
}

function monthView(area) {
  const [y, m] = pick.month.split("-").map(Number);
  const today = new Date();
  const thisMonth = toYmd(today).slice(0, 7);
  const lastMonth = toYmd(new Date(today.getFullYear() + 1, today.getMonth(), 1, 12)).slice(0, 7);
  const shift = (n) => () => { pick.month = toYmd(new Date(y, m - 1 + n, 1, 12)).slice(0, 7); pick.day = ""; render(true); };
  const cells = Array.from({ length: new Date(y, m - 1, 1).getDay() }, () => h("span"));
  for (let i = 1; i <= new Date(y, m, 0).getDate(); i++) {
    const ymd = toYmd(new Date(y, m - 1, i, 12));
    cells.push(timesOn(pickBus(), ymd, area).length
      ? h("button", {
        type: "button", "aria-pressed": String(pick.day === ymd), "aria-label": longDate(ymd),
        onclick: () => {
          const use = () => { pick.day = ymd; render(true); document.getElementById("times").scrollIntoView({ behavior: "smooth" }); };
          if (pick.day === ymd) use();
          else checkDay(ymd, use);
        },
      }, String(i))
      : h("span", { class: "off" }, String(i)));
  }
  return h("section", { class: "card", "aria-label": "Days the bus can take you" },
    h("div", { class: "month" },
      h("button", { type: "button", "aria-label": "Month before", disabled: pick.month <= thisMonth, onclick: shift(-1) }, "‹"),
      h("h2", {}, new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })),
      h("button", { type: "button", "aria-label": "Month after", disabled: pick.month >= lastMonth, onclick: shift(1) }, "›")),
    h("div", { class: "cal" }, ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((n) => h("span", { class: "dow", "aria-hidden": "true" }, n)), cells));
}

function timesView(area) {
  const times = timesOn(pickBus(), pick.day, area);
  const button = (t) => h("button", { type: "button", "aria-label": niceTime(t), onclick: () => { pick.time = t; render(); } }, niceTime(t).slice(0, -3));
  const am = times.filter((t) => t < "12:00"), pm = times.filter((t) => t >= "12:00");
  const holiday = holidayOn(pick.day);
  return h("section", { class: "card", id: "times" },
    h("h2", {}, longDate(pick.day)),
    holiday && h("p", { class: "note" }, `This is ${holiday}. Check that the bus is running and the office is open.`),
    sameDayWarning(pick.day),
    h("div", { class: "times" }, am.length > 0 && h("h3", {}, "Morning"), am.map(button), pm.length > 0 && h("h3", {}, "Afternoon"), pm.map(button)));
}

/** Names already used, offered while typing. */
const peopleList = () => h("datalist", { id: "people" }, store.people().map((p) => h("option", { value: p.name })));
/** Who a new visit is for: the last name used, or the name the front desk knows. */
const usualPatient = () => store.settings().patient ?? store.settings().rider.split(",")[0].trim();

function confirmVisit(d, o, old) {
  const undo = () => { pick.time = ""; render(); };
  pick.patient ??= old?.patient ?? usualPatient();
  pick.alternate ??= !!old?.alternate;
  pick.driver ??= old?.driver ?? "";
  pick.notes ??= old?.notes ?? "";
  pick.reason ??= old?.reason ?? "";
  const save = () => attempt(() => {
    const patient = pick.patient.trim();
    if (patient && !store.listFor(patient)) saveSettings({ patient });
    const v = store.put({
      id: old?.id || newId(), kind: "visit", doctorId: d.id, doctorName: titleOf(d), practice: practiceOf(d), specialty: d.specialty, address: o.address, phone: o.phone,
      date: pick.day, time: pick.time, patient, reason: pick.reason.trim(), notes: pick.notes.trim(), ...(!atHome(o) && pick.alternate && { alternate: true, driver: pick.driver.trim() }), ...(pick.special && { special: true, ride: old?.ride }),
    });
    pick = {};
    afterSaving(v);
  });
  return [
    h("h1", {}, "Is this right?"),
    sameDayWarning(pick.day),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(pick.day), h("br"), niceTime(pick.time)),
      h("p", {}, h("strong", {}, titleOf(d)), h("span", { class: "kind" }, d.specialty), practiceOf(d)),
      h("p", { class: "address" }, streetOf(o)),
      readyLine({ patient: pick.patient, doctorId: d.id, date: pick.day, time: pick.time, address: o.address, special: pick.special, alternate: pick.alternate }),
      !atHome(o) && !noBus({ address: o.address, patient: pick.patient }) && h("label", { class: "choose" },
        h("input", { type: "checkbox", checked: pick.alternate, onchange: (e) => { pick.alternate = e.target.checked; render(true); } }),
        h("span", { class: "box", "aria-hidden": "true" }, "✓"), "Alternate transportation"),
      !atHome(o) && pick.alternate && driverField(pick.driver, (e) => { pick.driver = e.target.value; })),
    pick.known ? h("p", { class: "kind who" }, `For ${pick.patient}`) : h("label", {}, "Who is this visit for?",
      h("input", { name: "patient", autocomplete: "off", autocapitalize: "words", value: pick.patient, oninput: (e) => { pick.patient = e.target.value; } })),
    reasonField(pick.reason, (e) => { pick.reason = e.target.value; }),
    notesField(pick.notes, (e) => { pick.notes = e.target.value; }),
    h("button", {
      class: "main", type: "button", onclick: () => (old && !old.alternate && pick.alternate ? askRide(old.id, save) : save()),
    }, "Yes, Save This Visit"),
    h("button", { type: "button", onclick: undo }, "No, Pick Another Time"),
  ];
}

// ---- One visit ----

function visitPage(id) {
  const v = store.get(id);
  if (!v) return home();
  const steps = stepsOf(v);
  const past = isPast(v);
  const inCalendar = calendar.state(v);
  const d = store.get(v.doctorId);
  const office = d && officeOf(d, v);
  const changeTime = office && { d, o: office };
  if (!store.canEdit(id)) {
    return [
      back("#/", "Visits"),
      v.reason && h("p", { class: "kind reason" }, v.reason),
      h("h1", {}, v.doctorName),
      h("p", { class: "under" }, v.specialty, v.patient && [h("br"), `For ${v.patient}`]),
      h("div", { class: "card" }, h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)), h("p", { class: "address" }, [v.practice, streetOf(v)].filter(Boolean).join("\n")), !past && shareButton(v), !past && readyLine(v), numberButton(v.phone, v.doctorName)),
      v.notes && h("section", { class: "card" }, h("h2", {}, "Notes"), h("p", { class: "address kind" }, v.notes)),
      !past && (hasShortcut() ? calendarButton(v, calendar.state(v) === "old" ? "Update Calendar" : "Add to Calendar", "btn") : h("button", { type: "button", onclick: () => download("doctor-visit.ics", "text/calendar", icsFor(v, eventFor(v, bus(v.patient), store.settings(v.patient).visitMinutes))) }, "Add to Calendar")),
    ];
  }
  return [
    back("#/", "Visits"),
    v.reason && h("p", { class: "kind reason" }, v.reason),
    h("h1", {}, v.doctorName),
    h("p", { class: "under" }, v.specialty, v.patient && [h("br"), `For ${v.patient}`]),
    !past && h("a", { class: "btn", href: `#/name/${id}` }, v.patient ? "Change Who It's For" : "Add Who It's For"),
    !past && h("a", { class: "btn", href: `#/reason/${id}` }, v.reason ? "Change Reason" : "Add Reason"),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
      h("p", { class: "address" }, [v.practice, streetOf(v)].filter(Boolean).join("\n")),
      !past && shareButton(v),
      !past && readyLine(v),
      numberButton(v.phone, v.doctorName),
      office?.phone2 && !samePhone(office.phone2, v.phone) && numberButton(office.phone2, v.doctorName)),
    v.notes && h("section", { class: "card" }, h("h2", {}, "Notes"), h("p", { class: "address kind" }, v.notes)),
    !past && h("section", { class: "card" },
      calendarLine(v, true),
      inCalendar === "old" && h("p", {}, `The ${calendar.changed(v)} changed. Tap to fix your calendar.`),
      calendarButton(v, ...calendarLabel(v)),
      markCalendar(v),
      h("details", {}, h("summary", { class: "back" }, "It Didn't Work"),
        h("p", {}, "The calendar button needs a shortcut that is added once on this phone. ", h("a", { href: "#/settings" }, "Set it up in Settings"), "."),
        h("p", {}, "Or add this visit from a calendar file:"),
        h("button", { type: "button", onclick: () => { download("doctor-visit.ics", "text/calendar", icsFor(v, eventFor(v, bus(v.patient), store.settings(v.patient).visitMinutes))); nowOnCalendar(v); go("#/"); } }, "Open a Calendar File"))),
    !past && rideToCancel(v) && h("section", { class: "card" },
      deskLine(v, true),
      h("p", {}, h("b", {}, "Tell them to cancel the ride.")),
      visitDeskButton(v),
      markDesk(v)),
    !past && !noBus(v) && h("section", { class: "card" },
      deskLine(v, true),
      steps.toldBefore && h("p", {}, h("b", {}, "Tell them this visit changed.")),
      !steps.told && !waits(v) && [
        v.special && h("p", {}, "Ask if they are able to take you."),
        h("p", {}, `They need at least ${bus(v.patient).notice} hours' notice.`)],
      (!tooFar(v) || steps.toldBefore) && [
        visitDeskButton(v, steps.told),
        frontDesk(v.patient).email && callButton(frontDesk(v.patient).phone, "Call Front Desk")],
      !waits(v) && markDesk(v)),
    !past && store.get(v.doctorId) && h("a", { class: "btn", href: officesHref(store.get(v.doctorId), v.id) }, "Change Office"),
    !past && changeTime && h("a", { class: "btn", href: officeHref(changeTime.d, changeTime.o, v.id) }, "Change Day or Time"),
    !past && !atHome(v) && (v.alternate || !noBus(v)) && h("section", { class: "card" }, v.alternate && [alternateLine(v), h("a", { class: "btn", href: `#/driver/${id}` }, v.driver ? "Change Who Is Driving" : "Add Who Is Driving")], alternateButton(v)),
    h("a", { class: "btn", href: `#/notes/${id}` }, v.notes ? "Change Notes" : "Add Notes"),
    past
      ? deleteButton(v, () => location.replace("#/"))
      : h("a", { class: "btn stop", href: `#/cancel/${id}` }, "Cancel This Visit"),
  ];
}

/** Notes are optional and only for the people who share this list: they are not in the calendar, the front desk email or the text to a driver. */
const notesField = (value = "", oninput) => h("label", {}, "Notes", optional(), h("textarea", { name: "notes", rows: 4, maxlength: 2000, autocapitalize: "sentences", value, oninput }));
function notesPage(id) {
  const v = store.get(id);
  if (!v) return home();
  const form = h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      const notes = form.notes.value.trim();
      const leave = () => location.replace(`#/visit/${id}`);
      if (notes === (v.notes || "")) return leave();
      if (changedSince(v)) return;
      if (attempt(() => store.put({ ...v, notes, ...(wasFar(v) && { far: true }) }))) leave();
    },
  }, notesField(v.notes), h("button", { class: "main" }, "Save"));
  return [back(`#/visit/${id}`), h("h1", {}, v.doctorName), h("p", { class: "under" }, longDate(v.date), h("br"), niceTime(v.time)), form];
}

const reasonField = (value = "", oninput) => h("label", {}, "Reason for visit", optional(), h("input", { name: "reason", autocomplete: "off", autocapitalize: "sentences", maxlength: 80, value, oninput }));
/** Changes who a saved visit is for, or its reason. Both are in the calendar event, and neither is anything new for the front desk. `onlyHere` is for words that are in neither. */
function wordsPage(id, key, field, also, onlyHere = false) {
  const v = store.get(id);
  if (!v) return home();
  const form = h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      const value = form[key].value.trim();
      if (value === (v[key] || "")) return location.replace(`#/visit/${id}`);
      if (changedSince(v)) return;
      const saved = attempt(() => { also?.(value); return store.put({ ...v, [key]: value, ...(wasFar(v) && { far: true }) }); });
      if (saved && onlyHere) location.replace(`#/visit/${id}`);
      else if (saved) afterSaving(saved, false);
    },
  }, field(v), h("button", { class: "main" }, "Save"));
  return [back(`#/visit/${id}`), h("h1", {}, v.doctorName), form];
}
const namePage = (id) => wordsPage(id, "patient",
  (v) => h("label", {}, "Who is this visit for?", h("input", { name: "patient", autocomplete: "off", autocapitalize: "words", value: v.patient ?? usualPatient() })),
  (patient) => {
    if (patient && !store.listFor(patient)) saveSettings({ patient });
    if (toldOf(id)) setStep({ id }, { toldFor: patient }); // a later email about this ride uses the new name
  });
const reasonPage = (id) => wordsPage(id, "reason", (v) => reasonField(v.reason));
const driverPage = (id) => wordsPage(id, "driver", (v) => driverField(v.driver), undefined, true);

function cancelPage(id) {
  const v = store.get(id);
  if (!v) return home();
  return [
    h("h1", {}, "Cancel this visit?"),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
      h("p", {}, h("strong", {}, v.doctorName), h("span", { class: "kind" }, v.specialty))),
    h("p", {}, "Also call the doctor's office."),
    h("button", { class: "stop", type: "button", onclick: () => cancelVisit(v) }, "Yes, Cancel It"),
    h("a", { class: "btn", href: `#/visit/${id}` }, "No, Keep It"),
  ];
}

// ---- Doctors ----

/** The usual office is the first one. */
async function makeUsual(id, officeId) {
  const d = store.get(id);
  if (d && !(await beingEdited(d))) {
    const now = store.get(id) || d;
    const usual = now.offices.find((o) => o.id === officeId);
    if (usual) attempt(() => store.put({ ...now, offices: [usual, ...now.offices.filter((o) => o !== usual)] }));
  }
  if (route()[0] === "doctors") render(true);
}

function doctors() {
  const list = store.doctors();
  const lab = labsToAdd(bus().id, list);
  return [
    h("h1", {}, "My doctors"),
    (store.canAdd() || !cloud.shared()) && [
      h("a", { class: "btn main", href: "#/find" }, "Find a Doctor"),
      h("a", { class: "btn", href: "#/doctor/new" }, "Add Doctor Myself"),
      h("a", { class: "btn", href: "#/import" }, "Add from a File")],
    doctorList((d) => `#/doctors/${d.id}`),
    !list.length && h("p", { class: "kind" }, "No doctors yet."),
    lab && h("button", { type: "button", onclick: () => { if (attempt(() => store.put(lab))) render(true); } }, "Add Nearby Quest Labs"),
  ];
}

// ---- Finding providers ----

const NEAR = "dr.near"; // where this phone last looked: { zip, miles, specialty, words }. It stays on this phone.
let found = null; // { key, list, error } for the search on screen
let showing = 20;
const areaIn = (address) => areaFromAddress(areasOf(bus()), address);
/** Everyone in the national registry near a ZIP code. They are apart from the family's own doctors until someone adds one. */
function findPage() {
  let last = {};
  try { last = JSON.parse(localStorage.getItem(NEAR)) || {}; } catch { /* the first time */ }
  const mine = new Map(store.doctors().filter((d) => d.npi).map((d) => [d.npi, d]));
  const kinds = h("select", { name: "specialty" }, h("option", { value: "" }, "Any kind"));
  specialties().then((all) => { kinds.append(...all.map((x) => h("option", { value: x, selected: x === last.specialty }, x))); }).catch(() => { /* a name still works */ });
  const problem = h("p", { class: "error", role: "alert" }, found?.error);
  const button = h("button", { class: "main" }, "Search");
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const want = { zip: form.zip.value.trim(), miles: Number(form.miles.value), specialty: kinds.value, words: form.words.value.trim() };
      if (!want.specialty && want.words.length < 2) { problem.textContent = "Choose a kind of doctor or type a name."; return; }
      attempt(() => { localStorage.setItem(NEAR, JSON.stringify(want)); return true; });
      button.disabled = true;
      button.textContent = "Searching…";
      showing = 20;
      try { found = { list: await findProviders(want), made: await month() }; } catch (err) { found = { error: navigator.onLine ? err.message : "There is no internet right now.", list: [] }; }
      if (route()[0] !== "find") return;
      render(true);
      document.getElementById("found")?.scrollIntoView({ behavior: "smooth" });
    },
  },
    h("div", { class: "pair" },
      h("label", {}, "ZIP code", h("input", { name: "zip", inputmode: "numeric", pattern: "\\d{5}", maxlength: 5, required: true, autocomplete: "postal-code", value: last.zip || "" })),
      h("label", {}, "Miles", h("select", { name: "miles" }, [2, 5, 10, 15, 20, 30, 50].map((n) => h("option", { value: n, selected: n === (last.miles || 10) }, n))))),
    h("label", {}, "Kind of doctor", kinds),
    h("label", {}, "Name", optional(), h("input", { name: "words", autocomplete: "off", autocapitalize: "words", value: last.words || "" })),
    problem, button);
  const add = (p) => {
    const d = asDoctor(p, { areaOf: areaIn, newId, known: store.doctors().map((x) => x.specialty), made: found.made });
    if (attempt(() => store.put(d))) go(`#/doctors/${d.id}`);
  };
  const noBusHere = bus().id === NO_BUS.id;
  const card = (p) => {
    const [o, ...more] = p.offices;
    const area = areaIn(`${o.town}, FL ${o.zip}`);
    return h("section", { class: "card" },
      h("strong", {}, p.name),
      h("span", { class: "kind" }, p.specialties[0]),
      h("p", { class: "address" }, `${o.street}\n${o.town}, FL ${o.zip}`),
      h("p", { class: "kind" }, `${o.miles < 1 ? "Less than 1 mile" : `About ${Math.round(o.miles)} mile${Math.round(o.miles) === 1 ? "" : "s"}`}`),
      more.length > 0 && h("p", {}, `${more.length} more office${more.length === 1 ? "" : "s"} nearby`),
      !noBusHere && h("p", { class: area ? "ready" : "kind note" }, area ? `The bus goes to ${area}` : "The bus doesn't go there"),
      numberButton(o.phone, p.name),
      mine.has(p.npi) ? h("a", { class: "btn", href: `#/doctors/${mine.get(p.npi).id}` }, "In Your List") : h("button", { class: "main", type: "button", "aria-label": `Add ${p.name}`, onclick: () => add(p) }, "Add"));
  };
  const list = found?.list || [];
  const served = bus().offices || [];
  return [
    back("#/doctors", "Doctors"),
    h("h1", {}, "Find a doctor"),
    form,
    found && !found.error && h("h2", { id: "found" }, list.length ? `${list.length.toLocaleString("en-US")} found, nearest first` : "Nobody found. Try more miles or another word."),
    list.slice(0, showing).map(card),
    list.length > showing && h("button", { type: "button", onclick: () => { showing += 20; render(true); } }, "Show More"),
    list.length > 0 && h("p", {}, "From the national provider list. Call to check the address and that they take new patients."),
    !found && served.length > 0 && [h("h2", {}, `Places the ${bus().name} bus goes`), served.map((o) => h("section", { class: "card" },
      h("strong", {}, o.name), o.specialty && h("span", { class: "kind" }, o.specialty), o.address && h("p", { class: "address" }, o.address), numberButton(o.phone, o.name),
      store.doctors().some((d) => sameDoctor(d, { name: o.name })) ? h("p", { class: "kind" }, "In your list") : h("button", { class: "main", type: "button", "aria-label": `Add ${o.name}`, onclick: () => {
        const d = { id: newId(), kind: "doctor", name: "", practice: o.name, specialty: o.specialty || "", others: "", offices: [{ id: newId(), address: o.address || "", area: areaIn(o.address || "") || "none", phone: o.phone || "", phone2: "" }] };
        if (attempt(() => store.put(d))) go(`#/doctors/${d.id}`);
      } }, "Add")))],
    h("a", { class: "btn", href: "#/doctor/new" }, "Add Doctor Myself"),
  ];
}
/** Says when the national list has something new about a doctor. Nothing changes unless this person says so. */
function newsCard(d) {
  const box = h("div", {});
  if (!d.npi || !store.canEdit(d.id)) return box;
  registryNews(d).then((news) => {
    if (!news || !box.isConnected) return;
    const words = { name: "Name", phone: "Phone", address: "Address" };
    box.append(h("section", { class: "card current" },
      h("p", { class: "when" }, "The national list has something new"),
      news.changes.map((c) => h("p", {}, h("b", {}, words[c.field]), h("span", { class: "address kind" }, c.to))),
      h("button", { class: "main", type: "button", onclick: () => { const now = store.get(d.id); saveDoctor(withNews(now, news, areaIn), now, () => render(true)); } }, "Use New"),
      h("button", { type: "button", onclick: () => { attempt(() => store.put({ ...store.get(d.id), registry: news.now })); render(true); } }, "Keep Mine")));
  }).catch(() => { /* no connection: another time */ });
  return box;
}

let incoming = null; // { doctors, fixes, offices, removals, visits } read from a file, while someone picks which to add
/** Adds doctors from a contacts file, or everything in a prepared list. Nothing is saved until it is picked. */
function importPage(from) {
  const problem = h("p", { class: "error", role: "alert" });
  const file = h("input", {
    type: "file", accept: ".vcf,text/vcard,text/x-vcard,.json,application/json", hidden: true, onchange: async () => {
      const text = await file.files[0].text();
      const read = additionsIn(text) || { doctors: doctorsIn(text, (city) => areaFromAddress(areasOf(bus()), city)), fixes: [], offices: [], removals: [], visits: [], pharmacies: [], lists: [] };
      if (!Object.values(read).some((list) => list.length)) { problem.textContent = "There is nothing to add in that file."; return; }
      incoming = read;
      render();
    },
  });
  const top = [from === "rx" ? back("#/rx", CONFIG.prescriptions ? "Prescriptions" : "Pharmacies") : back("#/doctors", "Doctors"), h("h1", {}, "Add from a file")];
  if (!incoming) {
    return [...top, from !== "rx" && h("p", {}, "In Contacts, share the doctors and choose Save to Files. Then pick that file here."),
      problem, h("button", { class: "main", type: "button", onclick: () => file.click() }, "Choose the File"), file];
  }
  const buttons = [h("button", { class: "main" }), h("button", { class: "main" })];
  const doctorRows = [];
  const visitRows = [];
  const fixRows = [];
  const officeRows = [];
  const removalRows = [];
  const pharmacyRows = [];
  const rxRows = [];
  const goneRows = [];
  const picked = (rows) => rows.filter((r) => r.box.checked);
  const count = () => {
    for (const [who, field] of names) field.required = !!who && (picked(visitRows).some((r) => r.v.who === who) || picked(pharmacyRows).some((r) => (r.next || r.p).who?.includes(who)));
    const words = [[doctorRows, "Doctor"], [visitRows, "Visit"], [officeRows, "Office"], [fixRows, "Correction"], [pharmacyRows.filter((r) => r.p), "Pharmacy"], [pharmacyRows.filter((r) => r.next), "Pharmacy Update"], [rxRows, "Prescription"], [[...removalRows, ...goneRows], "Removal"]].map(([rows, one]) => [picked(rows).length, one]).filter(([n]) => n).map(([n, one]) => `${n} ${n === 1 ? one : one === "Pharmacy" ? "Pharmacies" : `${one}s`}`);
    for (const b of buttons) { b.textContent = words.length ? `${picked([...removalRows, ...goneRows, ...rxRows]).length ? "Save" : "Add"} ${and(words)}` : "Nothing to Add"; b.disabled = !words.length; }
  };
  const row = (rows, item, title, lines, checked = true, more = null, show = () => {}) => {
    const box = h("input", { type: "checkbox", checked, onchange: () => { show(box.checked); count(); } });
    show(checked);
    rows.push({ ...item, box });
    return h("div", { class: "card" }, h("label", { class: "choose" }, box, h("span", { class: "box", "aria-hidden": "true" }, "✓"), title),
      h("p", { class: "address" }, lines.filter(Boolean).join("\n")), more);
  };
  const doctorRow = (d) => {
    const specialty = h("input", { autocomplete: "off", autocapitalize: "words", value: d.specialty });
    const more = h("label", {}, "Specialty", specialty);
    return row(doctorRows, { d, specialty }, titleOf(d), [practiceOf(d), ...d.offices.map((o) => o.address), ...phonesOf(d.offices[0])], d.current, more,
      (on) => { more.hidden = !on; specialty.required = on; });
  };
  const near = (d) => d.offices.some((o) => o.area !== "none");
  const group = (title, list) => list.length > 0 && [h("h2", {}, title), list];
  const fresh = incoming.doctors.filter((d) => !store.doctors().some((x) => sameDoctor(x, d))).sort(inOrder);
  const past = fresh.filter((d) => !d.current);
  const known = incoming.doctors.length - fresh.length;
  const visits = newVisits(incoming.visits, store.visits()).filter((v) => !isPast(v));
  // A visit in the file may say who it is for, as "Dad". Each of them gets a field for the name.
  const pharmacies = newPharmacies(incoming.pharmacies, store.pharmacies());
  const fills = pharmacyFills(incoming.pharmacies, store.pharmacies());
  const names = new Map([...visits.map((v) => [v.who || "", null]), ...[...pharmacies, ...fills.map((x) => x.next)].flatMap((p) => (p.who || []).map((who) => [who, null]))]);
  for (const who of names.keys()) names.set(who, h("input", { autocomplete: "off", autocapitalize: "words", list: "people", required: !!who, value: who ? "" : usualPatient() }));
  const withPeople = ({ who, ...p }) => ({ ...p, ...(who && { people: and(who.map((w) => names.get(w).value.trim())) }) });
  const addDoctor = (d, specialty = d.specialty) => store.put({
    id: d.id || newId(), kind: "doctor", name: d.name, practice: d.practice, specialty: specialty.trim(), offices: d.offices.map((o) => ({ id: newId(), ...o })),
  });
  const addVisit = ({ id, doctor, area, date, time, who = "", alternate }) => {
    const named = (x) => sameDoctor(x, { name: doctor });
    const d = store.doctors().find(named) || addDoctor(incoming.doctors.find(named));
    const o = d.offices.find((x) => x.area === area) || d.offices[0];
    store.put({ id, kind: "visit", doctorId: d.id, doctorName: titleOf(d), practice: practiceOf(d), specialty: d.specialty, address: o.address, phone: o.phone, date, time, patient: names.get(who).value.trim(), ...(alternate && { alternate }), ...(!atHome(o) && !busCanMake(o.area, { date, time }) && { special: true }) });
  };
  // A coming visit goes by its office's address, so that address waits until the visit is over.
  const fixes = fixesFor(incoming.fixes, store.doctors()).filter((fix) => fix.field !== "address" || !store.visits().some((v) => v.doctorId === fix.doctor.id && v.address === fix.from && !isPast(v)));
  const removals = incoming.removals.flatMap(({ doctor, into, ...r }) => {
    const [d, to] = [doctor, into].map((name) => name && store.doctors().find((x) => sameDoctor(x, { name })));
    const busy = d && store.visits().some((v) => v.doctorId === d.id && !isPast(v));
    return d && (into ? to : !busy) ? [{ d, to, ...r }] : [];
  });
  /** Only the doctor changes: the day, time, address and code stay, so the calendar and the front desk have nothing new. */
  const moveVisits = (from, to) => {
    for (const v of store.visits().filter((x) => x.doctorId === from.id)) {
      store.put({ ...v, doctorId: to.id, doctorName: titleOf(to), practice: practiceOf(to), specialty: to.specialty });
    }
  };
  const fixRow = (fix) => row(fixRows, { fix }, titleOf(fix.doctor), [{ phone2: "Second phone", others: "Other providers" }[fix.field], ...[fix.from, fix.from && "changes to", fix.to].map((x) => (/^phone/.test(fix.field) ? phoneText(x) : x))], !fix.ask);
  // The doctor in a pharmacy's list is a name; here it is the doctor on this list, when there is one.
  const lists = (CONFIG.prescriptions ? incoming.lists : []).map((l) => ({ ...l, person: personHere(l.person, [...store.visits().map((v) => v.patient), ...store.medicines().map((m) => m.person)]), medicines: l.medicines.map(({ doctor, ...m }) => {
    const d = doctor && store.doctors().find((x) => sameDoctor(x, { name: doctor }));
    return { ...m, ...(d && { doctorId: d.id }) };
  }) }));
  const rx = listChanges(lists, store.medicines(), store.pharmacies());
  const rxLines = (m) => {
    const status = m.status && STATUSES[m.status];
    return [m.person, status && [status, m.expected && DATED[m.status] && `${DATED[m.status].toLowerCase()} ${longDate(m.expected)}`].filter(Boolean).join(", "),
      !status && refillFrom(m) && `Refill ${longDate(refillFrom(m))}`];
  };
  const form = h("form", {
    class: "unsaved",
    onsubmit: (e) => {
      e.preventDefault();
      if (!filledIn(form)) return;
      const saved = attempt(() => {
        for (const { fix } of picked(fixRows)) store.put(fixed(store.get(fix.doctor.id), fix));
        for (const { doctor, office } of picked(officeRows)) { const d = store.get(doctor.id); store.put({ ...d, offices: [...d.offices, office] }); }
        for (const { d, to } of picked(removalRows)) {
          if (to) moveVisits(d, store.get(to.id));
          store.remove(d.id);
        }
        for (const { d, specialty } of picked(doctorRows)) addDoctor(d, specialty.value);
        for (const { v } of picked(visitRows)) addVisit(v);
        for (const { pharmacy, next } of picked(pharmacyRows)) if (next) store.put({ ...store.get(pharmacy.id), ...withPeople(next) });
        for (const { p } of picked(pharmacyRows)) if (p) store.put({ ...withPeople(p), website: webAddress(p.website || ""), id: newId(), kind: "pharmacy" });
        for (const { pharmacy, medicine, next } of picked(rxRows)) {
          if (next) { store.put({ ...store.get(medicine.id), ...next }); continue; }
          if (newPharmacies([{ name: pharmacy }], store.pharmacies()).length) store.put({ id: newId(), kind: "pharmacy", name: pharmacy });
          const at = store.pharmacies().find((p) => !newPharmacies([{ name: pharmacy }], [p]).length);
          store.put({ status: "", ...medicine, id: newId(), kind: "medicine", pharmacyId: at.id });
        }
        for (const { m } of picked(goneRows)) store.remove(m.id);
        return true;
      });
      if (saved) { incoming = null; go(picked(visitRows).length ? "#/" : picked([...pharmacyRows, ...rxRows, ...goneRows]).length ? "#/rx" : "#/doctors"); }
    },
  },
    buttons[0],
    group("Visits", visits.map((v) => row(visitRows, { v }, `${longDate(v.date)}, ${niceTime(v.time)}`, [v.who && `For ${v.who}`, v.doctor, v.area, v.alternate && "Alternate transportation"]))),
    [...names].map(([who, field]) => h("label", {}, who ? `${who}'s name` : "Who are these visits for?", field)),
    peopleList(),
    group("Pharmacies", pharmacies.map((p) => row(pharmacyRows, { p }, p.name, [p.who && `For ${and(p.who)}`, p.address, phoneText(p.phone), p.hours]))),
    group("Pharmacy details", fills.map((x) => row(pharmacyRows, x, x.pharmacy.name, [x.next.who && `For ${and(x.next.who)}`, x.next.address, phoneText(x.next.phone), x.next.hours, x.next.website && "Website"]))),
    group("New prescriptions", rx.adds.map((x) => row(rxRows, x, x.medicine.name, [x.pharmacy, ...rxLines(x.medicine)]))),
    group("Changed prescriptions", rx.updates.map((x) => row(rxRows, x, x.medicine.name, rxLines({ ...x.medicine, ...x.next })))),
    group("No longer at the pharmacy", rx.gone.map((m) => row(goneRows, { m }, m.name, [m.person]))),
    group("Missing details", fixes.filter((fix) => !fix.ask).map(fixRow)),
    group("More offices", newOffices(incoming.offices, store.doctors()).map((x) => row(officeRows, x, titleOf(x.doctor), [x.office.address, phoneText(x.office.phone)]))),
    group("Take off the list", removals.map(({ d, to, ask, why }) => row(removalRows, { d, to }, titleOf(d), [practiceOf(d), why], !ask))),
    group("Different from your list", fixes.filter((fix) => fix.ask).map(fixRow)),
    group("On the bus schedule", fresh.filter((d) => d.current && near(d)).map(doctorRow)),
    group("Where the bus doesn't go", fresh.filter((d) => d.current && !near(d)).map(doctorRow)),
    past.length > 0 && h("details", {}, h("summary", { class: "back" }, `Noted as Not Current (${past.length})`), past.map(doctorRow)),
    buttons[1]);
  count();
  return [...top, h("p", {}, "Check the ones to add."), known > 0 && h("p", { class: "note" }, `${known} already in your list ${known === 1 ? "is" : "are"} left out.`), form];
}

/** Everything about one doctor. */
function doctorDetails(id) {
  const d = store.get(id);
  if (!d) return doctors();
  const visits = store.visits().filter((v) => v.doctorId === id);
  const past = visits.filter(isPast).reverse();
  const visitList = (list) => h("nav", { class: "card list", "aria-label": `Visits with ${titleOf(d)}` }, list.map((v) => h("a", { href: `#/visit/${v.id}` },
    h("strong", {}, longDate(v.date)), h("span", { class: "kind" }, niceTime(v.time)), v.patient && h("span", { class: "kind" }, `For ${v.patient}`))));
  return [
    back("#/doctors", "Doctors"),
    h("h1", {}, titleOf(d)),
    d.others && h("p", { class: "others" }, providersInOrder(d.others)),
    h("p", { class: "under" }, d.specialty),
    h("section", { class: "card" },
      practiceOf(d) && h("p", { class: "kind" }, practiceOf(d)),
      d.offices.map((o, i) => h("div", { class: "place" },
        h("p", { class: "address" }, o.address),
        phonesOf(o).map((phone) => h("a", { class: "tel", href: telLink(phone) }, phone)),
        d.offices.length > 1 && store.canEdit(d.id) && checkRow(`usual-${d.id}`, !i, i ? "Make usual office" : "Usual office", () => makeUsual(d.id, o.id)))),
      store.canEdit(d.id) && h("a", { class: "btn", href: `#/doctor/${d.id}` }, "Edit")),
    newsCard(d),
    visits.length > past.length && [h("h2", { class: "group" }, "Coming up"), visitList(visits.filter((v) => !isPast(v)))],
    (store.canAdd() || !cloud.shared()) && h("a", { class: "btn main", href: officeHref(d, d.offices[0]) }, "New Visit"),
    pastVisits(past),
  ];
}

const placeOf = (isHome, address, area) => (isHome ? { address: [AT_HOME, address].filter(Boolean).join("\n"), area: "home" } : { address, area });
const readOffice = (f) => ({
  id: f.dataset.office, ...placeOf(f.querySelector("[name=home]").checked, f.querySelector("[name=address]").value.trim(), f.querySelector("[name=area]").value), phone: f.querySelector("[name=phone]").value.trim(), phone2: f.querySelector("[name=phone2]").value.trim(),
});
/** The browser checks for empty boxes; this also catches ones holding only spaces. */
function filledIn(form) {
  const blank = [...form.querySelectorAll("input[required], textarea[required]")].find((el) => !el.value.trim());
  if (blank) { blank.value = ""; blank.reportValidity(); }
  return !blank;
}

function officeFields(o, n, title = n ? townOf(o) || "Another office" : "Usual office") {
  if (atHome(o)) return officeFields({ id: o.id, phone: o.phone, phone2: o.phone2, address: streetOf(o), home: true }, n, title);
  const areas = areasOf(bus());
  const gone = o.area && o.area !== "none" && !areas.includes(o.area); // set up under another schedule
  const area = h("select", { name: "area", required: true },
    h("option", { value: "" }, "Choose the area"), areas.map((a) => h("option", { value: a }, a)),
    gone && h("option", { value: o.area }, `${o.area} (not on this schedule)`), h("option", { value: "none" }, "Somewhere else"));
  area.value = o.area || "";
  let chosen = !!o.area;
  area.addEventListener("change", () => { chosen = !!area.value; });
  const address = h("textarea", {
    name: "address", rows: 3, required: true, autocomplete: "off",
    oninput: () => { if (!chosen) area.value = areaFromAddress(areas, address.value); },
  });
  address.value = o.address || "";
  const optional = h("small", {}, "You can leave this empty");
  const areaRow = h("label", {}, "Area on the bus schedule", h("small", {}, "This decides which days the bus can go."), area);
  const isHome = h("input", { type: "checkbox", name: "home", checked: !!o.home, onchange: () => showHome() });
  const showHome = () => { areaRow.hidden = isHome.checked; optional.hidden = !isHome.checked; address.required = area.required = !isHome.checked; };
  showHome();
  const box = h("fieldset", { "data-office": o.id || newId() },
    h("legend", {}, title),
    h("label", { class: "choose" }, isHome, h("span", { class: "box", "aria-hidden": "true" }, "✓"), "Visits are at home"),
    h("label", {}, "Address", optional, address),
    areaRow,
    h("label", {}, "Phone", h("input", { name: "phone", type: "tel", required: true, autocomplete: "off", value: phoneText(o.phone) })),
    h("label", {}, "Second phone", h("small", {}, "You can leave this empty"), h("input", { name: "phone2", type: "tel", autocomplete: "off", value: phoneText(o.phone2) })),
    n > 0 && h("button", {
      type: "button", onclick: () => {
        const first = box.parentElement.firstElementChild;
        first.replaceWith(officeFields(readOffice(first), 1));
        box.parentElement.prepend(officeFields(readOffice(box), 0));
        box.remove();
        scrollTo({ top: 0, behavior: "smooth" });
      },
    }, "Make This the Usual Office"),
    n > 0 && h("button", { type: "button", class: "stop", onclick: () => box.remove() }, "Remove This Office"));
  return box;
}

/** Saves a doctor. An address decides about the bus, so visits only follow a new one if this person says so. */
function saveDoctor(record, d, leave) {
  if (!attempt(() => store.put(record))) return;
  const moves = store.visits().filter((v) => v.doctorId === d.id && !isPast(v) && store.canEdit(v.id)).flatMap((v) => {
    const o = record.offices.find((x) => x.id === d.offices.find((y) => y.address === v.address)?.id);
    return o && o.address !== v.address ? [{ v, o }] : [];
  });
  if (!moves.length) { leave(); return; }
  askYes(`Move ${moves.length === 1 ? "the coming visit" : `${moves.length} coming visits`} to the new address?`, () => {
    attempt(() => {
      for (const { v, o } of moves) store.put({ ...v, address: o.address, phone: o.phone, ...(atHome(o) ? { special: false, alternate: false } : { special: !noBus({ ...v, address: o.address }) && (v.special || !busCanMake(areaFor(o, v.patient), v)) }) });
      return true;
    });
    leave();
  }, "No", leave);
}

function doctorPage(id) {
  const d = id === "new" ? { offices: [{}] } : store.get(id);
  if (!d) return doctors();
  const offices = h("div", {}, d.offices.map((o, i) => officeFields(o, i)));
  const others = h("textarea", { name: "others", rows: 2, autocomplete: "off", autocapitalize: "words" });
  others.value = providersInOrder(d.others);
  const known = [...new Set(store.doctors().map((x) => x.specialty))];
  const form = h("form", {
    oninput: () => form.doctor.setCustomValidity(""),
    onsubmit: (e) => {
      e.preventDefault();
      if (!filledIn(form)) return;
      if (!form.doctor.value.trim() && !form.practice.value.trim()) {
        form.doctor.setCustomValidity("Enter the doctor's name or the practice name.");
        form.doctor.reportValidity();
        return;
      }
      if (changedSince(d)) return;
      const record = {
        id: d.id || newId(), kind: "doctor", ...(d.labs && { labs: d.labs }), ...(d.npi && { npi: d.npi, registry: d.registry }), specialty: form.specialty.value.trim(), name: form.doctor.value.trim(), practice: form.practice.value.trim(),
        others: providersInOrder(form.others.value),
        offices: [...offices.children].map(readOffice),
      };
      saveDoctor(record, d, () => go(d.id ? `#/doctors/${d.id}` : "#/doctors"));
    },
  },
    h("label", {}, "Specialty", h("small", {}, "For example: Heart, Eyes, Skin"),
      h("input", { name: "specialty", required: true, list: "known", autocomplete: "off", autocapitalize: "words", value: d.specialty || "" })),
    h("datalist", { id: "known" }, known.map((k) => h("option", { value: k }))),
    h("label", {}, "Doctor's name", h("small", {}, "Leave blank to use the practice name"), h("input", { name: "doctor", autocomplete: "off", autocapitalize: "words", value: d.name || "" })),
    h("label", {}, "Practice Name", h("input", { name: "practice", autocomplete: "off", autocapitalize: "words", value: d.practice || "" })),
    h("label", {}, "Other Providers", h("small", {}, "Others you see at this practice, one on each line"), others),
    offices,
    h("button", { type: "button", onclick: () => offices.append(officeFields({}, 1)) }, "Add Another Office for This Doctor"),
    h("button", { class: "main" }, "Save Doctor"));
  return [
    d.id ? back(`#/doctors/${d.id}`) : back("#/doctors", "Doctors"),
    h("h1", {}, d.id ? titleOf(d) : "Add Doctor"),
    d.id && h("a", { class: "btn", href: mapSearch(d), target: "_blank", rel: "noopener" }, "Look for Offices on the Map"),
    form,
    d.id && h("button", {
      class: "stop", type: "button",
      onclick: () => { if (confirm(`Remove ${titleOf(d)}? Visits you already scheduled stay.`) && attempt(() => { store.remove(id); return true; })) go("#/doctors"); },
    }, "Remove This Doctor"),
  ];
}
const hoursOf = (s) => areasOf(s).map((a) => h("p", {}, h("b", {}, a), rideGroups(versionOn(s, toYmd(new Date())), a).map((g) => [h("br"), `${and(g.days.map((d) => `${d}s`))}, ${g.hours}`])));
/** Everything about one facility: its front desk and its bus schedule. */
function facilitySection(s) {
  const isCurrent = s.id === bus().id;
  if (s.id === NO_BUS.id) return [h("h2", {}, "Bus"), h("section", { class: "card" }, h("p", { class: "kind" }, "No bus schedule."), h("a", { class: "btn", href: "#/facilities" }, "Choose a Facility"))];
  const desk = store.frontDesk(s.id);
  const who = store.people().filter((p) => bus(p.name).id === s.id).map((p) => p.name);
  return [
    h("h2", {}, s.name),
    newHoursCard(s),
    h("section", { class: "card" },
      !isCurrent && who.length > 0 && h("p", { class: "kind" }, `For ${and(who)}`),
      s.pending && h("p", { class: "warn" }, "These hours may be changing. Call the front desk."),
      s.note && h("p", { class: "note" }, s.note),
      saveForm(`desk-${s.id}`, [
        h("label", {}, "Front desk phone", h("input", { name: "desk", type: "tel", autocomplete: "off", value: phoneText(desk.phone) })),
        h("label", {}, "Front desk email", h("input", { name: "email", type: "email", autocomplete: "off", value: desk.email })),
        riderField((ownPlace(s.id) ? store.settings().rider : desk.rider) || ""),
      ], (f) => {
        saveFrontDesk(s.id, { phone: f.desk.value.trim(), email: f.email.value.trim() });
        saveRider(s.id, f.rider.value.trim());
      }),
      h("details", {}, h("summary", { class: "btn" }, "Bus Schedule"), hoursOf(s), s.rules && h("p", { class: "address" }, s.rules)),
      h("a", { class: "btn", href: "#/schedules" }, "Change Bus Schedule")),
  ];
}
/** Every facility someone could choose: the family's own, and the ones that publish their hours. */
const allFacilities = () => [...new Map([DEFAULT_SCHEDULE, ...published.all(), ...store.schedules()].map((s) => [s.id, s])).values()].sort((a, b) => a.name.localeCompare(b.name));
function facilitiesPage() {
  const now = bus().id;
  const row = (s) => checkRow("facility", s.id === now, s.name, () => { attempt(() => { useSchedule(s.id); return true; }); go("#/settings"); });
  return [back("#/settings", "Settings"), h("h1", {}, "Whose bus do you use?"), h("section", { class: "card" }, allFacilities().map(row), row({ ...NO_BUS, name: "No bus" })), h("a", { class: "btn", href: "#/schedules/new" }, "Add Another Facility")];
}

// ---- People ----

const personHref = (name) => `#/person/${encodeURIComponent(name)}`;
function peopleCard() {
  const people = store.people();
  return [h("h2", {}, "People"),
    people.length > 0 && h("nav", { class: "card list", "aria-label": "People" }, people.map((p) => h("a", { href: personHref(p.name) }, h("strong", {}, p.name), p.shared && h("span", { class: "kind" }, p.canEdit ? "Has their own list" : "View only")))),
    (store.canAdd() || !cloud.shared()) && h("a", { class: "btn", href: "#/person" }, "Add a Person")];
}
const facilitySelect = (value) => h("label", {}, "Whose bus do they use?", h("select", { name: "facility" }, [...allFacilities(), NO_BUS].map((s) => h("option", { value: s.id, selected: s.id === value }, s.name))));
function personPage(name) {
  const p = name && store.person(name);
  if (!p) {
    const form = h("form", {
      onsubmit: (e) => {
        e.preventDefault();
        if (!filledIn(form)) return;
        const typed = form.person.value.trim();
        if (attempt(() => store.savePerson(typed, { facilityId: form.facility.value }))) location.replace(personHref(typed));
      },
    }, h("label", {}, "Name", h("input", { name: "person", required: true, autocomplete: "off", autocapitalize: "words", maxlength: 60 })), facilitySelect(bus().id), h("button", { class: "main" }, "Save"));
    return [back("#/settings", "Settings"), h("h1", {}, "Add a person"), form];
  }
  const list = store.lists().find((l) => l.id === p.list);
  const top = [back("#/settings", "Settings"), h("h1", {}, p.name)];
  if (!p.canEdit) return [...top, h("p", { class: "kind" }, "You can look at these visits but not change them."), leaveButton(list)];
  const problem = h("p", { class: "error", role: "alert" }, message);
  const split = h("button", {
    type: "button", onclick: () => askYes(`Give ${p.name} a list of their own? Your family still sees it. Anyone else you invite to it sees only ${p.name}.`, async () => {
      split.disabled = true;
      split.textContent = "Making the List…";
      message = "";
      try {
        const { id, missed } = await cloud.separate(p.name);
        if (missed.length) message = `Invite ${and(missed)} here again. That did not go through.`;
        go(`#/access/${id}`);
      } catch (e) { message = e.auth ? "Sign in again in Settings first." : e.message; render(true); }
    }),
  }, `Share Only ${p.name}`);
  return [...top,
    h("section", { class: "card" },
      saveForm("person", [h("label", {}, "Name", h("input", { name: "person", required: true, autocomplete: "off", autocapitalize: "words", maxlength: 60, value: p.name })), facilitySelect(bus(p.name).id)], (f) => {
        const typed = f.person.value.trim();
        if (!typed) return false;
        const other = store.person(typed);
        const rename = () => { attempt(() => { store.renamePerson(p.name, typed); return true; }); location.replace(personHref(typed)); };
        if (f.facility.value !== bus(p.name).id) store.savePerson(p.name, { facilityId: f.facility.value });
        if (typed === p.name) return true;
        if (!other || samePerson(typed, p.name)) { rename(); return true; }
        if (other.list !== p.list) { alert(`There is already someone called ${other.name}.`); return false; }
        askYes(`${other.name} is already here. Is this the same person?`, rename, "No");
        return false;
      })),
    h("h2", {}, `Who can see ${p.name}`),
    problem,
    p.shared ? h("a", { class: "btn main", href: `#/access/${p.list}` }, "See Who and Invite")
      : !cloud.folder() ? [h("p", { class: "kind" }, "Only this phone."), cloud.available() && h("button", { type: "button", onclick: async () => { try { await cloud.connect(undefined, personHref(p.name)); } catch (e) { problem.textContent = e.message; } } }, "Sign In to Share")]
        : [h("p", { class: "kind" }, "Everyone on your family's list."), split],
  ];
}

const leaveButton = (l) => l?.folder && h("button", {
  class: "stop", type: "button", onclick: () => askFirst(`Take ${l.name || "this list"} off your phones? Everyone else keeps it.`, "Keep It", "Remove", async () => { await cloud.leave(l.id); go("#/settings"); }),
}, "Remove From My Phones");
const MAIN = "family"; // the family's own list in an address
/** Who can open a list, straight from OneDrive, which is what decides it. */
function accessPage(id) {
  const l = store.lists().find((x) => x.id === (id === MAIN ? "" : id));
  if (!l?.folder) return settings();
  const title = l.name ? `Who can see ${l.name}` : "Who can see your list";
  const top = [back(l.name ? personHref(l.name) : "#/settings", l.name || "Settings"), h("h1", {}, title), message && h("p", { class: "note", role: "status" }, message)];
  if (!l.folder.mine) return [...top, h("p", { class: "kind" }, "Ask the person who started this list to add or remove someone."), leaveButton(l)];
  const box = h("section", { class: "card", "aria-live": "polite" }, h("p", {}, "Looking…"));
  const ROLES = { owner: "Started this list", write: "Can see and change", read: "Can only look" };
  const load = () => cloud.access(l.id).then((people) => {
    box.replaceChildren(...people.map((p) => h("div", { class: "place" },
      h("strong", {}, p.name || p.email), p.name && p.email && h("p", {}, p.email), h("p", { class: "kind" }, ROLES[p.role]),
      p.role !== "owner" && h("button", {
        class: "stop", type: "button", "aria-label": `Remove ${p.name || p.email}`,
        onclick: () => askFirst(`Stop ${p.name || p.email} from seeing ${l.name || "your list"}?`, "Keep Them", "Remove", async () => {
          try { await cloud.endAccess(l.id, p.id); await load(); } catch { box.prepend(h("p", { class: "error" }, "That did not go through. Try again.")); }
        }),
      }, "Remove"))));
  }).catch((e) => { box.replaceChildren(h("p", { class: "error" }, e.auth ? "Please sign in again in Settings." : "This needs the internet. Try again later.")); });
  load();
  return [...top, box,
    h("h2", {}, "Invite someone"),
    h("section", { class: "card" }, inviteForm(l)),
    l.folder.url && h("a", { class: "btn", href: l.folder.url, target: "_blank", rel: "noopener" }, "Open in OneDrive"),
    l.id && h("button", {
      class: "stop", type: "button", onclick: () => askFirst(`Delete all of ${l.name}'s visits for everyone?`, "Keep Them", "Delete for Everyone", async () => {
        try { await cloud.deleteList(l.id); go("#/settings"); } catch { box.prepend(h("p", { class: "error" }, "That did not go through. Try again.")); }
      }),
    }, `Delete ${l.name}'s List`)];
}

// ---- Pharmacies and medicines ----

const DATED = { ordered: "Ships", shipped: "Arrives" }; // what the date means while a refill is on its way
/** Where a refill stands: the status someone set, or else when it can be refilled. */
function refillLine(m) {
  const when = m.expected && DATED[m.status] && `${DATED[m.status]} ${longDate(m.expected)}`;
  if (m.status === "ready") return h("p", { class: "ready" }, "Ready to pick up");
  if (m.status) return [jobLine(true, STATUSES[m.status]), when && h("span", { class: "kind" }, when)];
  if (refillDue(m)) return h("p", { class: "ready" }, "Time to refill");
  return refillFrom(m) && h("span", { class: "kind" }, `Refill ${longDate(refillFrom(m))}`);
}
const medicineLinks = (list, label) => h("nav", { class: "card list", "aria-label": label }, list.map((m) => h("a", { href: `#/rx/medicine/${m.id}` },
  h("strong", {}, m.name), store.get(m.pharmacyId) && h("span", {}, store.get(m.pharmacyId).name), refillLine(m))));

const pharmaciesPage = (pharmacies) => [
  h("h1", {}, "Pharmacies"),
  h("a", { class: "btn main", href: "#/pharmacy/new" }, "Add Pharmacy"),
  h("a", { class: "btn", href: "#/import/rx" }, "Add from a File"),
  pharmacies.map((p) => h("section", { class: "card big" }, h("strong", {}, p.name), p.people && h("p", { class: "kind who" }, p.people), p.address && h("p", { class: "address" }, p.address), hoursLines(p), pharmacyButtons(p),
    h("a", { class: "btn", href: `#/pharmacy/${p.id}`, "aria-label": `Edit ${p.name}` }, "Edit"))),
  !pharmacies.length && h("p", { class: "kind" }, "No pharmacies yet."),
];
const PERSON = "dr.person"; // whose prescriptions this phone shows
const showPerson = (name) => attempt(() => { localStorage.setItem(PERSON, name.trim().toLowerCase()); return true; });
/** One person's prescriptions at a time, in order of their next date. */
function rxPage() {
  const pharmacies = store.pharmacies();
  if (!CONFIG.prescriptions) return pharmaciesPage(pharmacies);
  const people = byPerson(store.medicines());
  const g = people.find((x) => x.person.toLowerCase() === localStorage.getItem(PERSON)) || people[0];
  return [
    h("h1", {}, "Prescriptions"),
    people.length > 1 && h("div", { class: "people", role: "group", "aria-label": "Whose prescriptions" }, people.map((x) => h("button", {
      type: "button", "aria-pressed": String(x === g), onclick: () => { showPerson(x.person); render(true); },
    }, x.person))),
    g && [people.length === 1 && h("h2", { class: "group" }, g.person), medicineLinks(g.medicines, g.person)],
    pharmacies.length > 0 && h("a", { class: "btn main", href: "#/medicine/new" }, "Add Prescription"),
    pharmacies.length > 0 && [h("h2", { class: "group" }, "Pharmacies"),
      h("nav", { class: "card list", "aria-label": "Pharmacies" }, pharmacies.map((p) => h("a", { href: `#/rx/pharmacy/${p.id}` }, h("strong", {}, p.name))))],
    h("a", { class: `btn ${pharmacies.length ? "" : "main"}`, href: "#/pharmacy/new" }, "Add Pharmacy"),
    h("a", { class: "btn", href: "#/import/rx" }, "Add from a File"),
  ];
}

const hoursLines = (p) => openHours(p.hours).map(({ days, times }) => h("p", { class: "open-hours" }, days && h("b", {}, days),
  times.map((t) => h("span", { class: /^closed/i.test(t) ? "closed" : null }, t))));
const pharmacyButtons = (p) => [
  p.website && h("a", { class: "btn main", href: p.website, target: "_blank", rel: "noopener", "aria-label": `${p.name} website` }, "Website"),
  numberButton(p.phone, p.name),
];
function pharmacyDetails(id) {
  const p = store.get(id);
  if (!p) return rxPage();
  const list = medicinesInOrder(store.medicines().filter((m) => m.pharmacyId === id));
  return [
    back("#/rx", "Prescriptions"),
    h("h1", {}, p.name),
    h("section", { class: "card" }, p.address && h("p", { class: "address" }, p.address), hoursLines(p), pharmacyButtons(p),
      h("a", { class: "btn", href: `#/pharmacy/${id}` }, "Edit")),
    byPerson(list).map((g) => [h("h2", { class: "group" }, g.person), medicineLinks(g.medicines, g.person)]),
    h("a", { class: "btn main", href: `#/medicine/new/${id}` }, "Add Prescription"),
  ];
}

function medicineDetails(id) {
  const m = store.get(id);
  if (!m) return rxPage();
  const p = store.get(m.pharmacyId);
  const d = store.get(m.doctorId);
  const change = (next) => async () => {
    if (await beingEdited(m)) return render(true);
    const now = store.get(id);
    if (now) attempt(() => store.put(next(now)));
    render(true);
  };
  const fact = (label, value) => value && h("p", {}, h("b", {}, label), h("span", { class: "kind" }, value));
  return [
    back("#/rx", "Prescriptions"),
    h("h1", {}, m.name),
    h("p", { class: "under" }, m.person),
    h("section", { class: "card" },
      !m.status && refillLine(m),
      Object.entries(STATUSES).map(([key, words]) => checkRow("status", (m.status || "") === key, words, change((now) => ({ ...now, status: key, ...(key !== (now.status || "") && { expected: "" }) })))),
      DATED[m.status] && h("label", {}, `${DATED[m.status]} on`, h("input", {
        type: "date", value: m.expected || "", onchange: (e) => { const expected = e.target.value; change((now) => ({ ...now, expected }))(); },
      })),
      h("button", { class: m.status ? "main" : "", type: "button", onclick: () => askYes("Do you have the refill now?", change((now) => gotRefill(now))) }, "Got the Refill")),
    h("section", { class: "card" },
      fact("Prescribed by", d && titleOf(d)),
      fact("Last filled", m.filled && longDate(m.filled)),
      fact("Runs out", runsOut(m) && longDate(runsOut(m))),
      fact("Refills left", Number.isInteger(m.refills) && String(m.refills)),
      h("a", { class: "btn", href: `#/medicine/${id}` }, "Edit")),
    p && h("section", { class: "card" }, h("p", { class: "when" }, p.name), pharmacyButtons(p)),
  ];
}

/** A pharmacy's or medicine's own editor. `save(form)` returns the record's fields, or nothing when something is wrong. */
function rxEditor({ record, isNew, leave, title, fields, save, noun, warning = "", top = null, already = () => null }) {
  const form = h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      if (!filledIn(form)) return;
      const next = save(form);
      if (!next || changedSince(isNew ? null : record)) return;
      const put = (r, change = next) => { const saved = attempt(() => store.put({ ...r, ...change })); if (saved) go(leave(saved.id)); };
      const old = isNew && already(next);
      if (!old) return put(record);
      askYes(`${old.name} is already on the list. Update it?`, async () => { if (!(await beingEdited(old))) put({ ...store.get(old.id), status: "", expected: "", refill: "" }, Object.fromEntries(Object.entries(next).filter(([, v]) => v !== "" && v !== null))); }, "No, Add Another", () => put(record));
    },
  }, top, fields, h("button", { class: "main" }, `Save ${noun}`));
  return [
    isNew ? back("#/rx", CONFIG.prescriptions ? "Prescriptions" : "Pharmacies") : back(leave(record.id)),
    h("h1", {}, title),
    form,
    !isNew && h("button", {
      class: "stop", type: "button",
      onclick: () => askFirst(`Remove ${record.name}?${warning}`, "Keep It", "Remove", () => { if (attempt(() => { store.remove(record.id); return true; })) go("#/rx"); }),
    }, `Remove This ${noun}`),
  ];
}
const optional = () => h("small", {}, "You can leave this empty");

function pharmacyPage(id) {
  const isNew = id === "new";
  const p = isNew ? { id: newId(), kind: "pharmacy", name: "" } : store.get(id);
  if (!p) return rxPage();
  const website = h("input", { name: "website", type: "text", inputmode: "url", autocomplete: "off", autocapitalize: "off", spellcheck: "false", value: p.website || "", oninput: () => website.setCustomValidity("") });
  return rxEditor({
    record: p, isNew, noun: "Pharmacy", title: isNew ? "Add Pharmacy" : p.name, leave: (x) => (CONFIG.prescriptions ? `#/rx/pharmacy/${x}` : "#/rx"), warning: CONFIG.prescriptions ? " Its prescriptions stay on the list." : "",
    fields: [
      h("label", {}, "Pharmacy name", h("input", { name: "pharmacy", required: true, list: "pharmacies", autocomplete: "off", autocapitalize: "words", value: p.name, oninput: (e) => {
        const known = KNOWN.find((k) => k.name.toLowerCase() === e.target.value.trim().toLowerCase());
        const { phone, hours } = e.target.form;
        if (known) { phone.value ||= phoneText(known.phone); hours.value ||= known.hours || ""; website.value ||= known.website; }
      } })),
      h("datalist", { id: "pharmacies" }, KNOWN.map((k) => h("option", { value: k.name }))),
      h("label", {}, "Who uses it?", optional(), h("input", { name: "people", list: "people", autocomplete: "off", autocapitalize: "words", value: p.people || "" })),
      peopleList(),
      h("label", {}, "Phone", optional(), h("input", { name: "phone", type: "tel", autocomplete: "off", value: phoneText(p.phone) })),
      h("label", {}, "Hours", h("small", {}, "One line for each set of days. For example: Sunday: 10:00 AM to 6:00 PM"), h("textarea", { name: "hours", rows: 3, autocomplete: "off", value: p.hours || "" })),
      h("label", {}, "Website where you sign in", optional(), website),
      h("label", {}, "Address", optional(), h("textarea", { name: "address", rows: 3, autocomplete: "off", value: p.address || "" })),
    ],
    save: (f) => {
      if (website.value.trim() && !webAddress(website.value)) {
        website.setCustomValidity("Enter a web address, for example cvs.com.");
        website.reportValidity();
        return null;
      }
      return { name: f.pharmacy.value.trim(), people: f.people.value.trim(), phone: f.phone.value.trim(), hours: f.hours.value.trim(), website: webAddress(website.value), address: f.address.value.trim() };
    },
  });
}

/** Types what a picture of the bottle says into the form. The other side of the bottle can go in a second picture. */
function bottleButton(people) {
  const words = "Take a Picture of the Bottle";
  const said = h("p", { class: "note", role: "status", hidden: true });
  const say = (text) => { said.textContent = text; said.hidden = !text; };
  const button = h("button", { class: "main", type: "button", onclick: () => file.click() }, words);
  const file = h("input", {
    type: "file", accept: "image/*", hidden: true, onchange: async () => {
      if (!file.files[0]) return;
      const { form } = file;
      button.disabled = true;
      button.textContent = "Reading the Label…";
      say("");
      try {
        const got = readLabel(await wordsIn(file.files[0]), { people, pharmacies: store.pharmacies(), doctors: store.doctors() });
        const fields = { medicine: got.name, person: got.person, pharmacy: got.pharmacyId, doctor: got.doctorId, filled: got.filled, days: got.days, refills: got.refills };
        const found = Object.entries(fields).filter(([, value]) => value !== undefined);
        for (const [name, value] of found) form[name].value = value;
        if (found.length) form.classList.add("unsaved");
        say(found.length ? "Check each line below. If some are empty, turn the bottle and take another picture." : "The label could not be read. Try again closer, in bright light.");
      } catch { say("The picture could not be read. Check the internet connection and try again."); }
      file.value = "";
      button.disabled = false;
      button.textContent = words;
    },
  });
  return [button, file, said];
}

function medicinePage(id, pharmacyId) {
  const isNew = id === "new";
  const m = isNew ? { id: newId(), kind: "medicine", name: "", person: "", pharmacyId } : store.get(id);
  if (!m) return rxPage();
  const pharmacies = store.pharmacies();
  const select = (name, list, value, none) => h("select", { name }, h("option", { value: "" }, none),
    list.map((x) => h("option", { value: x.id, selected: x.id === value }, titleOf(x))));
  const people = [...new Set([...store.medicines().map((x) => x.person), ...store.visits().map((v) => v.patient)].filter(Boolean))].sort();
  const number = (name, value, max) => h("input", { name, type: "number", inputmode: "numeric", min: name === "days" ? 1 : 0, max, value: value ?? "" });
  return rxEditor({
    record: m, isNew, noun: "Prescription", top: bottleButton(people),
    already: (next) => { const key = (x) => `${x.name}|${x.person}`.toLowerCase(); return store.medicines().find((x) => key(x) === key(next)); }, title: isNew ? "Add Prescription" : m.name, leave: (x) => `#/rx/medicine/${x}`,
    fields: [
      h("label", {}, "Medicine", h("input", { name: "medicine", required: true, autocomplete: "off", autocapitalize: "words", value: m.name })),
      h("label", {}, "Who takes it?", h("input", { name: "person", required: true, list: "people", autocomplete: "off", autocapitalize: "words", value: m.person })),
      h("datalist", { id: "people" }, people.map((x) => h("option", { value: x }))),
      h("label", {}, "Pharmacy", select("pharmacy", pharmacies, m.pharmacyId || (pharmacies.length === 1 && isNew ? pharmacies[0].id : ""), "Choose the pharmacy")),
      h("label", {}, "Prescribed by", select("doctor", store.doctors(), m.doctorId, "Choose the doctor")),
      h("label", {}, "Last filled", h("input", { name: "filled", type: "date", value: m.filled || "" })),
      h("label", {}, "How many days it lasts", h("small", {}, "For example: 30 or 90"), number("days", m.days, 365)),
      h("label", {}, "Refills left", optional(), number("refills", m.refills, 99)),
      h("label", {}, "Can be refilled on", h("small", {}, "If the pharmacy shows a date"), h("input", { name: "refill", type: "date", value: m.refill || "" })),
    ],
    save: (f) => showPerson(f.person.value) && ({
      name: f.medicine.value.trim(), person: f.person.value.trim(), pharmacyId: f.pharmacy.value, doctorId: f.doctor.value, filled: f.filled.value,
      days: f.days.value ? Number(f.days.value) : null, refills: f.refills.value ? Number(f.refills.value) : null, refill: f.refill.value,
    }),
  });
}

// ---- Settings ----

const CLOUD_STATUS = {
  saving: "Saving…", saved: "Up to date.", offline: "No internet right now. It will catch up later.",
  partly: "Up to date, except for one list. See the first page.",
  noaccess: "The shared folder could not be opened. Ask whoever started the list to check that it is still shared with you.",
  signin: "Please sign in again to keep sharing.", error: "The last update did not go through. It will try again.",
};
let invited = null; // { list, email, address } once someone was invited, to send them the text
/** For the person who started the list. Only the invited Microsoft account can use the invitation. */
function inviteForm(l) {
  if (invited?.list === l.id) {
    const text = `${l.name ? `See ${l.name}'s doctor visits.` : "Join our Doctor Visits list."} Sign in with ${invited.email}: ${invited.address}`;
    return [h("p", {}, h("b", {}, `${invited.email} can now join.`), " Send them the invitation."),
      h("a", { class: "btn main", href: `sms:?&body=${encodeURIComponent(text)}` }, "Text the Invitation"),
      h("button", { type: "button", onclick: () => { invited = null; render(true); } }, "Invite Someone Else")];
  }
  const problem = h("p", { class: "error", role: "alert" });
  const button = h("button", { class: "main" }, "Invite Someone");
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const email = form.email.value.trim();
      problem.textContent = "";
      button.disabled = true;
      button.textContent = "Inviting…";
      try { invited = { list: l.id, email, address: await cloud.invite(l.id, email, form.role.value) }; render(true); } catch (err) {
        problem.textContent = err.message;
        button.disabled = false;
        button.textContent = "Invite Someone";
      }
    },
  }, h("label", {}, "Email of their Microsoft account", h("input", { name: "email", type: "email", required: true, autocomplete: "off" })),
    h("label", {}, "What can they do?", h("select", { name: "role" }, h("option", { value: "write" }, "See and change"), h("option", { value: "read" }, "Only look"))), problem, button);
  return form;
}

/**
 * Where an invitation leads. Signing in right here, in Safari too, is enough: this person's OneDrive then knows the list, and
 * the app on the Home Screen finds it with nothing to paste.
 */
function joinPage(code) {
  const invite = code && findInvite(location.hash);
  const top = [back("#/", "Visits"), h("h1", {}, invite?.n ? `See ${invite.n}'s visits` : "Join a shared list")];
  const problem = h("p", { class: "error", role: "alert" }, message);
  const join = async (text) => { problem.textContent = ""; try { await cloud.connect(text); } catch (e) { problem.textContent = e.message; } };
  if (invite) return [...top, h("p", { class: "kind" }, "Sign in with the Microsoft account that was invited."), problem, h("button", { class: "main", type: "button", onclick: () => join(location.hash) }, "Sign In")];
  const text = h("textarea", { rows: 3, autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  return [...top,
    h("p", { class: "kind" }, "Tap the link in the invitation you were sent. Or copy the message and paste it here."),
    problem,
    navigator.clipboard?.readText && h("button", { class: "main", type: "button", onclick: async () => {
      try { text.value = await navigator.clipboard.readText(); } catch { problem.textContent = "Touch and hold the box below, then tap Paste."; return; }
      join(text.value);
    } }, "Paste Invitation"),
    h("label", {}, "Or paste it in this box", text),
    h("button", { type: "button", onclick: () => join(text.value) }, "Join")];
}

let message = "";

/** For a phone that is lost, sold or passed on. What is in OneDrive stays. */
async function erase() {
  try { await cloud.disconnect(); } catch { /* the rest still goes */ }
  for (const s of [localStorage, sessionStorage]) for (const key of Object.keys(s)) if (/^(dr|msal)\b/.test(key) || key.includes("login.windows") || key.includes("login.microsoftonline")) s.removeItem(key);
  location.replace(location.pathname);
}

function settings() {
  const s = store.settings();
  const leave = (start) => async () => {
    message = "";
    try { await start(); } catch (e) { message = e.message; render(true); scrollTo(0, 0); }
  };
  const folder = cloud.folder();
  const file = h("input", {
    type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
      try {
        const text = await file.files[0].text();
        if (additionsIn(text)) { go("#/import"); incoming = additionsIn(text); return; }
        const left = store.importAll(text);
        message = left.length ? `Copy loaded, without ${and(left)}. Open that list first.` : "Copy loaded.";
      } catch (e) { message = e.message; }
      cloud.sync();
      render(true);
    },
  });
  return [
    h("h1", {}, "Settings"),
    message && h("p", { class: "note", role: "status" }, message),
    peopleCard(),
    facilitySection(bus()),
    store.schedules().filter((x) => x.id !== bus().id).map(facilitySection),
    bus().id !== NO_BUS.id && h("a", { class: "btn", href: "#/facilities" }, "Change Facility"),
    h("h2", {}, "Apple Calendar"),
    h("section", { class: "card" },
      saveForm("minutes", [h("label", {}, "How long visits last on the calendar", h("select", { name: "minutes" },
        [[30, "30 minutes"], [60, "1 hour"], [90, "1 and a half hours"], [120, "2 hours"]].map(([n, t]) => h("option", { value: n, selected: n === s.visitMinutes }, t))))],
      (f) => saveSettings({ visitMinutes: Number(f.minutes.value) })),
      CONFIG.shortcutUrl
        ? [!hasShortcut() && h("p", {}, oldShortcut() ? "The calendar shortcut has a fix. Please update it on this iPhone." : "Do this once on each iPhone. The first time you use it, tap Allow."),
          shortcutButton(),
          !hasShortcut() && h("button", { type: "button", onclick: () => { attempt(() => { localStorage.setItem(SHORTCUT, SHORTCUT_ADDED); return true; }); render(true); } }, "I Added It")]
        : h("p", {}, "The calendar shortcut is not ready yet. Until it is, use “It didn't work” on a visit to add it from a calendar file.")),
    h("h2", {}, "Sharing and backup"),
    h("section", { class: "card" },
      cloud.shared()
        ? [cloud.account() && h("p", {}, `Signed in as ${cloud.account()}.`),
          folder && h("p", {}, folder.mine ? "Your list is in your OneDrive." : "You joined a list shared from another OneDrive."),
          h("p", { role: "status" }, CLOUD_STATUS[cloud.status()] || ""),
          saveForm("me", [
            h("label", {}, "Your name", h("small", {}, "Shown to the other person while you edit"),
              h("input", { name: "me", autocomplete: "off", autocapitalize: "words", maxlength: 30, value: localStorage.getItem(NAME) || "" })),
            phoneField(),
          ], (f) => { localStorage.setItem(NAME, f.me.value.trim()); savePhone(f); }),
          cloud.status() === "signin" && h("button", { class: "main", type: "button", onclick: leave(() => cloud.signInAgain()) }, "Sign In Again"),
          folder && h("a", { class: "btn main", href: `#/access/${MAIN}` }, "See Who and Invite"),
          h("button", { type: "button", onclick: async () => { await cloud.disconnect(); render(true); } }, "Stop Sharing on This Phone")]
        : [h("p", {}, "Everything is saved on this device only."),
          cloud.available() && [
            h("p", {}, "Sign in to use your list on other phones and share it. Each person uses their own Microsoft account."),
            h("button", { type: "button", onclick: leave(() => cloud.connect(undefined, "#/settings")) }, "Sign In"),
            h("a", { class: "btn", href: "#/join" }, "I Have an Invitation")]],
      h("button", { type: "button", onclick: () => download(`doctor-visits-${toYmd(new Date())}.json`, "application/json", store.exportAll()) }, "Save a Copy to a File"),
      h("button", { type: "button", onclick: () => file.click() }, "Load a Copy from a File"), file),
    h("button", { class: "stop", type: "button", onclick: () => askFirst(cloud.shared() ? "Erase everything on this phone? Your list stays in OneDrive." : "Erase everything on this phone? There is no other copy.", "Keep It", "Erase This Phone", erase) }, "Erase This Phone"),
    h("p", {}, h("a", { href: "privacy.html" }, "Privacy"), " · ", h("a", { href: "terms.html" }, "Terms")),
    h("p", { class: "soft" }, `Version ${CONFIG.version}`),
  ];
}

// ---- Bus schedules ----

const useSchedule = (id) => store.saveSettings({ scheduleId: id });

const hoursName = (v) => (v.until === v.from ? shortDate(v.from) : `${shortDate(v.from)} to ${shortDate(v.until)}`);
function scheduleCard(s, isCurrent) {
  const today = toYmd(new Date());
  const one = s.versions.length === 1;
  const name = (v) => (v.until ? `Special hours: ${hoursName(v)}` : v.from > today ? `From ${shortDate(v.from)}` : "Regular hours");
  return h("section", { class: `card ${isCurrent ? "current" : ""}` },
    h("p", { class: "when" }, s.name),
    checkRow("current", isCurrent, isCurrent ? "Current schedule" : "Use this schedule", () => { attempt(() => { useSchedule(s.id); return true; }); render(); }),
    s.versions.map((v, i) => [
      !one && h("p", { class: "hours-name" }, name(v)),
      h("a", { class: "btn", href: `#/schedules/${s.id}/${i}`, "aria-label": one ? null : `Edit ${name(v)}` }, "Edit")]),
    h("a", { class: "btn", href: `#/schedules/${s.id}/new` }, "Add Special Hours"));
}

function schedules() {
  const current = bus();
  const others = store.schedules().filter((s) => s.id !== current.id);
  return [
    back("#/settings", "Settings"),
    h("h1", {}, "Bus schedules"),
    current.id !== NO_BUS.id && scheduleCard(current, true),
    others.length > 0 && h("h2", {}, "Other schedules"),
    others.map((s) => scheduleCard(s, false)),
    h("a", { class: "btn main", href: "#/schedules/new" }, "Add New"),
  ];
}

function rideFields(r) {
  const box = h("fieldset", { class: "ride" },
    h("legend", {}, "Rides"),
    h("div", { class: "days", role: "group", "aria-label": "Days" }, DAY_NAMES.map((name, i) =>
      h("label", {}, h("input", { type: "checkbox", value: i, checked: r.days.includes(i), "aria-label": name }), h("span", { "aria-hidden": "true" }, name.slice(0, 3))))),
    h("div", { class: "pair" },
      h("label", {}, "First appointment", h("input", { type: "time", name: "first", required: true, value: r.first })),
      h("label", {}, "Last appointment", h("input", { type: "time", name: "last", required: true, value: r.last }))),
    h("label", {}, "Areas", h("small", {}, "One on each line"), h("textarea", { name: "areas", rows: Math.max(3, r.areas.length + 1), required: true, value: r.areas.join("\n") })),
    h("button", { type: "button", class: "stop", onclick: () => box.remove() }, "Remove These Rides"));
  return box;
}

/** Edits one version of a schedule. id "new" starts a schedule; index "new" adds hours that begin on a later date. */
function schedulePage(id, index) {
  const isNew = id === "new";
  const s = isNew ? { name: "", notice: 24, wait: 60, versions: [] } : store.schedules().find((x) => x.id === id);
  const adding = isNew || index === "new";
  const version = isNew ? { from: toYmd(new Date()), rides: [] } : adding ? { from: "", rides: s?.versions.at(-1).rides } : s?.versions[index];
  if (!version) return schedules();
  const special = !isNew && version !== s.versions[0]; // the first hours are the regular ones, which have no last day
  const rides = h("div", {}, (isNew ? [{ days: [], first: "09:00", last: "15:00", areas: [] }] : version.rides).map(rideFields));
  const problem = h("p", { class: "error", role: "alert" });
  const read = () => [...rides.children].map((f) => ({
    days: [...f.querySelectorAll("[type=checkbox]:checked")].map((c) => Number(c.value)),
    first: f.querySelector("[name=first]").value, last: f.querySelector("[name=last]").value,
    areas: [...new Set(f.querySelector("[name=areas]").value.split("\n").map((a) => a.trim()).filter(Boolean))],
  }));
  const form = h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      if (!filledIn(form)) return;
      const next = { from: form.from.value, ...(form.until?.value && { until: form.until.value }), rides: read() };
      const others = s.versions.filter((v) => v !== version);
      problem.textContent = next.until && next.until < next.from ? "The last day must be after the first day."
        : !next.rides.length && !next.until ? "Add at least one set of rides."
        : next.rides.some((r) => !r.days.length) ? "Choose the days for each set of rides."
          : next.rides.some((r) => r.first > r.last) ? "The first appointment must be before the last one."
            : others.some((v) => v.from === next.from) ? "There are already hours that start on that date."
              : special && next.from < s.versions[0].from ? "The first day must be after the regular hours start."
                : !special && others.some((v) => v.from < next.from) ? "The regular hours must start before the special ones." : "";
      if (problem.textContent || changedSince(s)) return;
      const record = {
        id: s.id || newId(), kind: "schedule", ...(published.find(s.id) && { base: published.find(s.id).updated }), ...(s.rules && { rules: s.rules }), name: form.place.value.trim(), notice: Number(form.notice.value), wait: Number(form.wait.value),
        versions: [...others, next].sort((a, b) => a.from.localeCompare(b.from)),
      };
      if (attempt(() => { store.put(record); if (isNew && bus().id === NO_BUS.id) useSchedule(record.id); saveFrontDesk(record.id, { phone: form.desk.value.trim(), email: form.email.value.trim() }); return true; })) go("#/schedules");
    },
  },
    h("label", {}, "Name of the place", h("input", { name: "place", required: true, autocomplete: "off", value: s.name })),
    h("label", {}, "Front desk phone", h("input", { name: "desk", type: "tel", autocomplete: "off", value: isNew ? "" : phoneText(store.frontDesk(s.id).phone) })),
    h("label", {}, "Front desk email", h("input", { name: "email", type: "email", autocomplete: "off", value: isNew ? "" : store.frontDesk(s.id).email })),
    h("label", {}, special ? "First day" : "These hours start on", h("input", { name: "from", type: "date", required: true, value: version.from })),
    special && h("label", {}, "Last day", h("small", {}, "Leave empty if these hours are here to stay"), h("input", { name: "until", type: "date", value: version.until || "" })),
    special && h("p", {}, "If there are no rides on these days, remove all the rides below."),
    h("div", { class: "pair" },
      h("label", {}, "Hours of notice", h("input", { name: "notice", type: "number", inputmode: "numeric", min: 0, max: 336, required: true, value: s.notice })),
      h("label", {}, "Minutes to be ready before", h("input", { name: "wait", type: "number", inputmode: "numeric", min: 0, max: 240, required: true, value: s.wait }))),
    rides,
    h("button", { type: "button", onclick: () => rides.append(rideFields({ days: [], first: "09:00", last: "15:00", areas: [] })) }, "Add More Rides"),
    problem,
    h("button", { class: "main" }, "Save Schedule"));
  const removeVersion = !adding && special;
  const removeAll = !adding && !special && s.id !== DEFAULT_SCHEDULE.id && s.id !== bus().id;
  return [
    back("#/schedules", "Bus Schedules"),
    h("h1", {}, isNew ? "Add a schedule" : special ? "Special hours" : s.name),
    form,
    (removeVersion || removeAll) && h("button", {
      class: "stop", type: "button", onclick: () => {
        if (!confirm(removeVersion ? "Remove these hours?" : `Remove the ${s.name} schedule?`)) return;
        if (attempt(() => { if (removeAll) { store.remove(s.id); store.remove(`desk-${s.id}`); } else store.put({ ...s, versions: s.versions.filter((v) => v !== version) }); return true; })) go("#/schedules");
      },
    }, removeVersion ? "Remove These Hours" : "Remove This Schedule"),
  ];
}

// ---- Start ----

/** What the current page edits: { id, label }, or null for pages that only show things. */
function editing([a, b, c, d, e]) {
  const visitId = a === "cancel" || a === "name" || a === "reason" || a === "driver" || a === "notes" ? b : a === "schedule" ? (b === "doctor" ? e : b === "offices" ? d : "") : "";
  const r = visitId ? store.get(visitId)
    : ["doctor", "medicine", "pharmacy"].includes(a) && b !== "new" ? store.get(b) : a === "schedules" && b && b !== "new" ? store.schedules().find((s) => s.id === b) : null;
  return r ? { id: r.id, label: r.kind === "visit" ? `the ${r.doctorName} visit` : titleOf(r) } : null;
}
const gateName = (by) => by || "Someone else";

let gate = null; // { id, label, state: "checking" | "open" | "busy", by, changed }: whether this phone may edit what is on screen
/** What this person asked to be told about: { id, label, by, hash }. Kept on the phone, so closing the app does not lose it. */
let waiting = null;
try { waiting = JSON.parse(localStorage.getItem(WAITING)); } catch { /* start with nothing */ }
function setWaiting(w) {
  if (!w && !waiting) return;
  waiting = w;
  try { if (w) localStorage.setItem(WAITING, JSON.stringify(w)); else localStorage.removeItem(WAITING); } catch { /* storage is full; it still works until the app closes */ }
  edits.wait(w?.id, localStorage.getItem(PHONE) || "");
}
const phoneField = () => h("label", {}, "Your mobile number", h("small", {}, "So the other person can text you when they're done"),
  h("input", { name: "mobile", type: "tel", autocomplete: "tel", maxlength: 25, value: phoneText(localStorage.getItem(PHONE)) }));
function savePhone(form) {
  localStorage.setItem(PHONE, form.mobile.value.trim());
  if (waiting) setWaiting(waiting); // passes the new number on
}

let holdingLabel = ""; // what this phone is editing, in words

let turn = Promise.resolve(); // taking and giving up a turn both need OneDrive, so they happen one after the other
const typing = () => view.querySelector("form.unsaved, dialog") || view.contains(document.activeElement?.closest("input, select, textarea"));

/**
 * Returns a page to show instead of the editor, or null when it is fine to edit. OneDrive takes a few seconds to say
 * whether someone else is editing, so the editor shows at once and only makes way if they are. A change that comes in
 * meanwhile is shown, unless something is being typed: then saving says so (changedSince).
 */
function holdEditor(target) {
  if (gate?.id !== target.id) {
    const mine = (gate = { ...target, state: "checking" });
    turn = turn.then(async () => {
      if (gate !== mine) return;
      if (edits.holding() && edits.holding() !== target.id) await finish();
      if (gate !== mine) return;
      const r = await edits.start(target.id);
      if (r.ok) holdingLabel = target.label;
      if (gate !== mine) return; // they have left, and letGo or the next editor gives up this turn
      gate.state = r.ok ? "open" : "busy";
      gate.by = r.by;
      if (r.ok && waiting?.id === target.id) setWaiting(null);
      if (!r.ok) render();
      else if (mine.changed && !typing()) render(true);
    });
  }
  if (gate.state !== "busy") return null;
  const asked = waiting?.id === target.id;
  return [
    h("h1", {}, `${gateName(gate.by)} is editing ${gate.label} right now`),
    asked
      ? [h("p", { class: "ready", role: "status" }, "We'll tell you here when it's ready."), saveForm("mobile", [phoneField()], savePhone)]
      : h("button", { class: "main", type: "button", onclick: () => { setWaiting({ id: gate.id, label: gate.label, by: gate.by, hash: location.hash }); checkWaiting(); render(true); } }, "Tell Me When They're Done"),
    h("button", { type: "button", onclick: () => history.back() }, "Go Back"),
  ];
}
/** Gives up this phone's turn, then offers to text anyone who asked to be told. */
async function finish() {
  const label = holdingLabel;
  for (const w of await edits.stop()) showText(w, label);
}
function letGo() {
  gate = null;
  turn = turn.then(() => (edits.holding() && edits.holding() !== gate?.id ? finish() : null));
}

const bar = document.getElementById("bar");
/** A message that stays on every page until it is answered. `buttons` gets a function that closes it. */
function notice(text, buttons) {
  const box = h("div", {}, h("p", {}, text));
  box.append(...buttons(() => box.remove()));
  bar.append(box);
}
const showReady = (w) => notice(`${gateName(w.by)} is done. You can edit ${w.label} now.`, (close) => [
  h("button", { type: "button", onclick: () => { close(); gate = null; if (location.hash === w.hash) render(); else go(w.hash); } }, "Edit Now"),
  h("button", { type: "button", onclick: close }, "Not Now")]);
/** Opens Messages with the text written. Nothing goes out until the person taps Send there. */
const showText = (w, label) => notice(`${gateName(w.name)} is waiting to edit ${label}.`, (close) => [
  h("a", { class: "btn", href: `sms:${w.phone}?&body=${encodeURIComponent(`I'm done with ${label} in Doctor Visits. You can edit it now.`)}`, onclick: () => setTimeout(close) }, "Text Them I'm Done"),
  h("button", { type: "button", onclick: close }, "Not Now")]);
let asking = false;
async function checkWaiting() {
  if (!waiting || asking || document.hidden) return;
  asking = true;
  const w = waiting;
  const free = await edits.isFree(w.id);
  asking = false;
  if (free && waiting === w) { setWaiting(null); showReady(w); }
}

/** What to ask before leaving a page with something unfinished: [note, button to stay, button to leave], or null. */
function unfinished() {
  if (route()[0] === "cancel") return ["This visit is not cancelled yet.", "Go Back", "Keep the Visit"];
  return pick.time || view.querySelector("form.unsaved") ? ["You're not finished yet.", "Keep Going", "Don't Save"] : null;
}
function done() {
  const ask = unfinished();
  if (!ask) return go("#/");
  askFirst(...ask, () => go("#/"));
}
/** Asks before something that would lose work or a reminder. `then` runs only if the person taps `leave`. */
function askFirst(note, stay, leave, then) {
  const box = h("dialog", { onclose: () => box.remove() }, h("p", {}, note),
    h("button", { class: "main", type: "button", onclick: () => box.close() }, stay),
    h("button", { class: "stop", type: "button", onclick: () => { box.close(); then(); } }, leave));
  view.append(box);
  box.showModal();
}
const doneButton = () => h("button", { class: "done", type: "button", onclick: done }, "Done");

let shown = []; // the page on screen before this one
history.scrollRestoration = "manual"; // the app sets the place itself
function render(stay = false) {
  const invitation = route()[0] === "join" && findInvite(location.hash);
  if (invitation && store.lists().some((l) => l.folder && l.folder.itemId === invitation.i && l.role === (invitation.r || "write"))) history.replaceState(null, "", "#/"); // already joined, and an app on the Home Screen may always open with its invitation
  const at = route();
  const [a = "", b = "", c = "", d = "", e = ""] = at;
  if (a !== "schedule") pick = {};
  if (a !== "import") incoming = null;
  if (!["settings", "join", "access", "person"].includes(a) && !isNewPhone()) message = "";
  if (a !== "access") invited = null;
  if (a !== "find" && a !== "doctors") found = null;
  if (a) confirmed = null;
  const target = cloud.shared() ? editing(at) : null;
  if (target && !store.canEdit(target.id)) { location.replace(a === "doctor" ? `#/doctors/${target.id}` : "#/"); return; }
  if (!target && gate) letGo();
  const page = (target && holdEditor(target)) || (a === "schedule" ? (b === "doctor" ? chooseTime(c, d, e) : b === "offices" ? chooseOffice(c, d) : whichDoctor())
    : a === "visit" ? visitPage(b) : a === "doctors" ? (b ? doctorDetails(b) : doctors()) : a === "import" ? importPage(b) : a === "find" ? findPage() : a === "person" ? personPage(b) : a === "access" ? accessPage(b) : a === "facilities" ? facilitiesPage() : a === "doctor" ? doctorPage(b) : a === "settings" ? settings() : a === "join" ? joinPage(b)
      : a === "schedules" ? (b ? schedulePage(b, c) : schedules()) : a === "finish" ? finishPage(b) : a === "rx" ? (!CONFIG.prescriptions ? rxPage() : b === "medicine" ? medicineDetails(c) : b === "pharmacy" ? pharmacyDetails(c) : rxPage()) : a === "medicine" ? (CONFIG.prescriptions ? medicinePage(b, c) : rxPage()) : a === "pharmacy" ? pharmacyPage(b) : a === "desk" ? deskPage(b) : a === "cancel" ? cancelPage(b) : a === "name" ? namePage(b) : a === "reason" ? reasonPage(b) : a === "driver" ? driverPage(b) : a === "notes" ? notesPage(b) : home());
  view.replaceChildren(...page.flat(Infinity).filter(Boolean), ...(a ? [doneButton()] : []));
  const tab = a === "import" && b === "rx" ? "#/rx" : ["doctors", "doctor", "import", "find"].includes(a) ? "#/doctors" : ["rx", "medicine", "pharmacy"].includes(a) ? "#/rx" : ["settings", "join", "schedules", "person", "access", "facilities"].includes(a) ? "#/settings" : "#/";
  document.querySelectorAll("#tabs a").forEach((el) => (el.getAttribute("href") === tab ? el.setAttribute("aria-current", "page") : el.removeAttribute("aria-current")));
  const backToList = !b && ((a === "doctors" && shown[0] === "doctor") || (["doctors", "schedule"].includes(a) && shown[0] === a && shown[1]));
  if (!stay) { view.focus({ preventScroll: true }); window.scrollTo(0, backToList ? listAt : 0); }
  shown = at;
}

/** Redraws without throwing away anything being typed. */
const refresh = () => { if (!view.querySelector("form.unsaved") && !["doctor", "medicine", "pharmacy", "find", "access"].includes(route()[0]) && !(route()[0] === "schedules" && route()[1]) && route()[1] !== "offices" && !view.contains(document.activeElement?.closest("input, select, textarea"))) render(true); };

view.addEventListener("focusout", (e) => { if (e.target.matches("input[type=tel]")) e.target.value = phoneText(e.target.value); });
const unsaved = (e) => e.target.closest("form")?.classList.add("unsaved");
view.addEventListener("input", unsaved);
view.addEventListener("click", (e) => { if (e.target.closest("form button[type=button]")) unsaved(e); }, true); // adds, moves or removes a part of the form

message = await cloud.finishSignIn();
addEventListener("hashchange", () => { pastOpen = false; render(); });
addEventListener("storage", (e) => { if (/^dr\.(records|lists|folder)/.test(e.key)) { store.reload(); refresh(); } });
addEventListener("online", () => cloud.sync());
document.addEventListener("visibilitychange", () => { if (!document.hidden) { cloud.open(isBusy); published.refresh().then((changed) => { if (changed) refresh(); }); refresh(); stillEditing(); checkWaiting(); } });
/** Keeps this phone's turn. If the other person took it while this phone was asleep, shows that instead of the editor. */
async function stillEditing() {
  if (document.hidden || !edits.holding() || (await edits.touch()) || !gate) return;
  gate = null;
  render();
}
/** True while someone is in the middle of something that leaving the page would lose. */
function isBusy() {
  const [a, b] = route();
  return a === "schedule" || a === "doctor" || a === "medicine" || a === "pharmacy" || a === "cancel" || a === "import" || (a === "schedules" && b) || edits.holding() || gate?.state === "checking" || bar.childElementCount
    || view.querySelector("dialog, form.unsaved, details[open]") || view.contains(document.activeElement?.closest("input, select, textarea"));
}
setInterval(stillEditing, TOUCH_MS);
setInterval(checkWaiting, 10e3);
store.onChange((local) => { if (local) return; if (gate) gate.changed = true; refresh(); });
render();
cloud.open(isBusy);
published.refresh().then((changed) => { if (changed) refresh(); });
navigator.storage?.persist?.();

// ---- New versions ----

let newVersion = false;
/** Moves to the new version once nobody is in the middle of something here. */
function updateIfIdle() {
  if (newVersion && !isBusy()) location.reload();
}
if ("serviceWorker" in navigator) {
  const sw = navigator.serviceWorker;
  let had = !!sw.controller; // the first visit ever also gets a controller, and is already the newest
  sw.addEventListener("controllerchange", () => { newVersion = had; had = true; updateIfIdle(); });
  sw.register("sw.js", { updateViaCache: "none" }).then((reg) => {
    const look = () => { if (!document.hidden) reg.update().catch(() => { /* no connection */ }); };
    look();
    document.addEventListener("visibilitychange", look); // an iPhone keeps the old page when the app is reopened
    setInterval(look, 10 * 60e3);
  }).catch(() => { /* the app works without it */ });
  setInterval(updateIfIdle, 20e3);
}
