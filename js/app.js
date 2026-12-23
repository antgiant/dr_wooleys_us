import { CONFIG } from "./config.js";
import {
  AREAS, DAY_NAMES, EFFECTIVE, areaFromAddress, firstRideDay, holidayOn, readyBy, ridesFor, timesOn, toDate, toTime, toYmd,
} from "./schedule.js";
import { createStore, exportText, newId, parseExport } from "./store.js";
import { eventFor, icsFor, niceTime, shortcutLink } from "./calendar.js";
import { createCloud } from "./cloud.js";

const store = createStore(localStorage);
const cloud = createCloud(store, () => { if (["", "settings"].includes(route()[0])) refresh(); });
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
  el.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
  return el;
}
const go = (hash) => { location.hash = hash; };
const route = () => location.hash.replace(/^#\/?/, "").split("/").map((p) => { try { return decodeURIComponent(p); } catch { return ""; } });
/** The year is left out while the date is close enough that it could not be mistaken. */
const longDate = (ymd) => toDate(ymd).toLocaleDateString("en-US", {
  weekday: "long", month: "long", day: "numeric", year: Math.abs(toDate(ymd) - Date.now()) > 300 * 864e5 ? "numeric" : undefined,
});
const telLink = (phone) => `tel:${phone.replace(/[^\d+,;#*]/g, "")}`;
const callButton = (phone, label, cls = "") => phone && h("a", { class: `btn ${cls}`, href: telLink(phone) }, label);
const back = (href, text = "Back") => h("a", { class: "back", href }, `‹ ${text}`);
const and = (list) => new Intl.ListFormat("en", { type: "conjunction" }).format(list);
const isPast = (v) => toDate(v.date, v.time).getTime() + 3600e3 * 3 < Date.now();
const bySpecialty = () => {
  const groups = new Map();
  for (const d of store.doctors()) {
    const key = d.specialty.toLowerCase();
    if (!groups.has(key)) groups.set(key, { key, name: d.specialty, doctors: [] });
    groups.get(key).doctors.push(d);
  }
  return [...groups.values()];
};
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

/** "Mondays, Wednesdays and Thursdays, 9:00 AM to 3:00 PM", one line for each different set of hours. */
function rideLines(area) {
  const groups = new Map();
  for (const r of ridesFor(area)) {
    const hours = `${niceTime(r.first)} to ${niceTime(r.last)}`;
    groups.set(hours, [...(groups.get(hours) || []), `${DAY_NAMES[r.day]}s`]);
  }
  return [...groups].map(([hours, days]) => `${and(days)}, ${hours}`);
}

// ---- Visits (home) ----

function visitCard(v) {
  return h("a", { class: "card", href: `#/visit/${v.id}` },
    h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
    h("p", {}, v.doctorName, h("br"), h("span", { class: "soft" }, v.specialty)),
    !isPast(v) && h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(readyBy(v.date, v.time)))}`),
    !isPast(v) && !(v.calendarAt && v.deskTold) && h("p", { class: "note" }, "This visit still has a step to finish."));
}

function home() {
  const visits = store.visits();
  const next = visits.filter((v) => !isPast(v));
  const past = visits.filter(isPast).reverse();
  const hasDoctors = store.doctors().length > 0;
  return [
    h("h1", {}, "Doctor visits"),
    cloud.choice() && cloud.status() === "signin" && h("a", { class: "card note", href: "#/settings" }, "Backup is paused. Tap here to sign in again."),
    hasDoctors
      ? h("a", { class: "btn main", href: "#/schedule" }, "Schedule a visit")
      : h("div", { class: "card" }, h("p", {}, "Start by adding a doctor. Then this app can show the days the bus goes to that office."),
        h("a", { class: "btn main", href: "#/doctor/new" }, "Add a doctor")),
    hasDoctors && h("h2", {}, "Coming up"),
    hasDoctors && (next.length ? next.map(visitCard) : h("p", { class: "soft" }, "No visits scheduled.")),
    past.length > 0 && h("details", {}, h("summary", { class: "back" }, `Past visits (${past.length})`), past.map(visitCard)),
  ];
}

// ---- Scheduling ----

const officeHref = (d, o) => `#/schedule/doctor/${d.id}/${o.id}`;

function specialties() {
  const groups = bySpecialty();
  return [
    back("#/", "Visits"),
    h("h1", {}, "What kind of doctor?"),
    groups.map((g) => {
      const only = g.doctors.length === 1 && g.doctors[0];
      const href = only && only.offices.length === 1 ? officeHref(only, only.offices[0]) : `#/schedule/kind/${encodeURIComponent(g.key)}`;
      return h("a", { class: "card", href }, h("strong", {}, g.name), h("span", { class: "soft" }, and(g.doctors.map((d) => d.name))));
    }),
    !groups.length && h("a", { class: "btn main", href: "#/doctor/new" }, "Add a doctor"),
  ];
}

function chooseDoctor(key) {
  const g = bySpecialty().find((x) => x.key === key);
  if (!g) return specialties();
  return [
    back("#/schedule"),
    h("h1", {}, "Which doctor and office?"),
    g.doctors.flatMap((d) => d.offices.map((o) => h("a", { class: "card", href: officeHref(d, o) },
      h("strong", {}, d.name), h("span", { class: "soft address" }, o.address)))),
  ];
}

let pick = {}; // the day and time being chosen, kept while on one office's page

function chooseTime(docId, officeId) {
  const d = store.get(docId);
  const o = d?.offices.find((x) => x.id === officeId);
  if (!o) return specialties();
  const key = `${docId}/${officeId}`;
  if (pick.key !== key) pick = { key, month: (firstRideDay(o.area) || toYmd(new Date())).slice(0, 7), day: "", time: "" };
  if (pick.time) return confirmVisit(d, o);

  const head = [back("#/schedule"), h("h1", {}, d.name), h("p", { class: "soft address" }, `${d.specialty}\n${o.address}`)];
  if (!ridesFor(o.area).length) {
    return [...head, h("div", { class: "card note" }, h("p", {}, "The bus schedule does not list this office's area, so there are no ride times to show."),
      h("p", {}, "Call the front desk to ask about a ride.")),
      callButton(store.settings().frontDesk, "Call the front desk"),
      h("a", { class: "btn", href: `#/doctor/${d.id}` }, "Change the office's area")];
  }
  return [
    ...head,
    h("div", { class: "card" },
      h("p", {}, `The bus goes to ${o.area} for appointments on:`),
      rideLines(o.area).map((l) => h("p", {}, h("b", {}, l))),
      h("p", {}, "Call the office and ask for a day and time shown below. Then tap it here."),
      callButton(o.phone, `Call ${o.phone}`)),
    monthView(o.area),
    pick.day && timesView(o.area),
  ];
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
    cells.push(timesOn(ymd, area).length
      ? h("button", {
        type: "button", "aria-pressed": String(pick.day === ymd), "aria-label": longDate(ymd),
        onclick: () => { pick.day = ymd; render(true); document.getElementById("times").scrollIntoView({ behavior: "smooth" }); },
      }, String(i))
      : h("span", { class: "off" }, String(i)));
  }
  return h("section", { class: "card", "aria-label": "Days the bus can take you" },
    h("div", { class: "month" },
      h("button", { type: "button", "aria-label": "Month before", disabled: pick.month <= thisMonth, onclick: shift(-1) }, "‹"),
      h("h2", {}, new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })),
      h("button", { type: "button", "aria-label": "Month after", disabled: pick.month >= lastMonth, onclick: shift(1) }, "›")),
    h("div", { class: "cal" }, ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((n) => h("span", { class: "dow", "aria-hidden": "true" }, n)), cells),
    h("p", { class: "soft" }, "Days with a box are days the bus can take you."));
}

function timesView(area) {
  const times = timesOn(pick.day, area);
  const button = (t) => h("button", { type: "button", "aria-label": niceTime(t), onclick: () => { pick.time = t; render(); } }, niceTime(t).slice(0, -3));
  const am = times.filter((t) => t < "12:00"), pm = times.filter((t) => t >= "12:00");
  const holiday = holidayOn(pick.day);
  const same = store.visits().filter((v) => v.date === pick.day);
  return h("section", { class: "card", id: "times" },
    h("h2", {}, longDate(pick.day)),
    holiday && h("p", { class: "note" }, `This is ${holiday}. Check that the bus is running and the office is open.`),
    same.length > 0 && h("p", { class: "note" }, `You already have a visit this day: ${and(same.map((v) => `${v.doctorName} at ${niceTime(v.time)}`))}.`),
    h("div", { class: "times" }, am.length > 0 && h("h3", {}, "Morning"), am.map(button), pm.length > 0 && h("h3", {}, "Afternoon"), pm.map(button)));
}

function confirmVisit(d, o) {
  const undo = () => { pick.time = ""; render(); };
  return [
    h("h1", {}, "Is this right?"),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(pick.day), h("br"), niceTime(pick.time)),
      h("p", {}, h("b", {}, d.name), h("br"), d.specialty),
      h("p", { class: "address" }, o.address),
      h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(readyBy(pick.day, pick.time)))}`)),
    h("button", {
      class: "main", type: "button", onclick: () => attempt(() => {
        const v = store.put({
          id: newId(), kind: "visit", doctorId: d.id, doctorName: d.name, specialty: d.specialty, address: o.address, phone: o.phone,
          date: pick.day, time: pick.time,
        });
        pick = {};
        location.replace(`#/visit/${v.id}`);
      }),
    }, "Yes, save this visit"),
    h("button", { type: "button", onclick: undo }, "No, pick another time"),
  ];
}

// ---- One visit ----

function visitPage(id) {
  const v = store.get(id);
  if (!v) return home();
  const s = store.settings();
  const ev = eventFor(v, s.visitMinutes);
  const mark = (change) => attempt(() => store.put({ ...store.get(id), ...change }));
  const past = isPast(v);
  return [
    back("#/", "Visits"),
    h("h1", {}, v.doctorName),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
      h("p", {}, v.specialty),
      h("p", { class: "address" }, v.address),
      !past && h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(readyBy(v.date, v.time)))}`),
      callButton(v.phone, "Call the doctor's office")),
    !past && h("section", { class: `card step ${v.calendarAt ? "done" : ""}` },
      h("span", { class: "num" }, v.calendarAt ? "✓" : "1"),
      h("div", {},
        h("h2", {}, v.calendarAt ? "Sent to your calendar" : "Put it on your calendar"),
        h("a", {
          class: `btn ${v.calendarAt ? "" : "main"}`, href: shortcutLink(CONFIG.shortcutName, ev),
          onclick: () => setTimeout(() => { mark({ calendarAt: Date.now() }); render(true); }, 800),
        }, v.calendarAt ? "Send it again" : "Add to Apple Calendar"),
        h("details", {}, h("summary", { class: "back" }, "It didn't work"),
          h("p", {}, "The calendar button needs a shortcut that is added once on this phone. ", h("a", { href: "#/settings" }, "Set it up in Settings"), "."),
          h("p", {}, "Or add this visit from a calendar file:"),
          h("button", { type: "button", onclick: () => { download("doctor-visit.ics", "text/calendar", icsFor(v, ev)); mark({ calendarAt: Date.now() }); } }, "Open a calendar file")))),
    !past && h("section", { class: `card step ${v.deskTold ? "done" : ""}` },
      h("span", { class: "num" }, v.deskTold ? "✓" : "2"),
      h("div", {},
        h("h2", {}, v.deskTold ? "The front desk knows" : "Tell the front desk"),
        !v.deskTold && h("p", {}, "Give them the day, time and address so the bus is saved for you. They need at least 24 hours' notice."),
        !v.deskTold && callButton(s.frontDesk, "Call the front desk", "main"),
        h("button", { type: "button", onclick: () => { mark({ deskTold: !v.deskTold }); render(true); } }, v.deskTold ? "Not yet, undo this" : "I told them"))),
    h("button", {
      class: "stop", type: "button", onclick: () => {
        const text = past ? "Remove this visit from the list?" : "Cancel this visit? Also call the doctor's office and the front desk, and delete it from your calendar.";
        if (confirm(text) && attempt(() => { store.remove(id); return true; })) location.replace("#/");
      },
    }, past ? "Remove from list" : "Cancel this visit"),
  ];
}

// ---- Doctors ----

function doctors() {
  const list = store.doctors();
  return [
    h("h1", {}, "My doctors"),
    h("a", { class: "btn main", href: "#/doctor/new" }, "Add a doctor"),
    list.map((d) => h("a", { class: "card", href: `#/doctor/${d.id}` },
      h("strong", {}, d.name), h("span", { class: "soft" }, d.specialty),
      d.offices.map((o) => h("p", { class: "address" }, [o.address, o.phone].filter(Boolean).join("\n"))))),
    !list.length && h("p", { class: "soft" }, "No doctors yet."),
  ];
}

function officeFields(o, n) {
  const area = h("select", { name: "area", required: true },
    h("option", { value: "" }, "Choose the area"), AREAS.map((a) => h("option", { value: a }, a)), h("option", { value: "none" }, "Somewhere else"));
  area.value = o.area || "";
  let chosen = !!o.area;
  area.addEventListener("change", () => { chosen = !!area.value; });
  const address = h("textarea", {
    name: "address", rows: 3, required: true, autocomplete: "off",
    oninput: () => { if (!chosen) area.value = areaFromAddress(address.value); },
  });
  address.value = o.address || "";
  const box = h("fieldset", { "data-office": o.id || newId() },
    h("legend", {}, n ? "Another office" : "Office"),
    h("label", {}, "Address", address),
    h("label", {}, "Area on the bus schedule", h("small", {}, "This decides which days the bus can go."), area),
    h("label", {}, "Phone", h("input", { name: "phone", type: "tel", required: true, autocomplete: "off", value: o.phone || "" })),
    n > 0 && h("button", { type: "button", class: "stop", onclick: () => box.remove() }, "Remove this office"));
  return box;
}

function doctorPage(id) {
  const d = id === "new" ? { offices: [{}] } : store.get(id);
  if (!d) return doctors();
  const offices = h("div", {}, d.offices.map(officeFields));
  const known = [...new Set(store.doctors().map((x) => x.specialty))];
  const form = h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      const record = {
        id: d.id || newId(), kind: "doctor", specialty: form.specialty.value.trim(), name: form.doctor.value.trim(),
        offices: [...offices.children].map((f) => ({
          id: f.dataset.office, address: f.querySelector("[name=address]").value.trim(),
          area: f.querySelector("[name=area]").value, phone: f.querySelector("[name=phone]").value.trim(),
        })),
      };
      const blank = [form.specialty, form.doctor, ...form.querySelectorAll("textarea, [type=tel]")].find((el) => !el.value.trim());
      if (blank) { blank.value = ""; blank.reportValidity(); return; }
      if (attempt(() => store.put(record))) go("#/doctors");
    },
  },
    h("label", {}, "Specialty", h("small", {}, "For example: Heart, Eyes, Skin"),
      h("input", { name: "specialty", required: true, list: "known", autocomplete: "off", autocapitalize: "words", value: d.specialty || "" })),
    h("datalist", { id: "known" }, known.map((k) => h("option", { value: k }))),
    h("label", {}, "Doctor's name", h("input", { name: "doctor", required: true, autocomplete: "off", autocapitalize: "words", value: d.name || "" })),
    offices,
    h("button", { type: "button", onclick: () => offices.append(officeFields({}, 1)) }, "Add another office for this doctor"),
    h("button", { class: "main" }, "Save doctor"));
  return [
    back("#/doctors", "Doctors"),
    h("h1", {}, d.id ? d.name : "Add a doctor"),
    form,
    d.id && h("button", {
      class: "stop", type: "button",
      onclick: () => { if (confirm(`Remove ${d.name}? Visits you already scheduled stay.`) && attempt(() => { store.remove(id); return true; })) go("#/doctors"); },
    }, "Remove this doctor"),
  ];
}

// ---- Settings ----

const CLOUD_NAMES = { microsoft: "OneDrive", google: "Google Drive" };
const CLOUD_STATUS = {
  saving: "Saving…", saved: "Everything is backed up.", offline: "No internet right now. It will catch up later.",
  signin: "Please sign in again to keep backing up.", error: "The last backup did not work. It will try again.",
};
let message = "";

function settings() {
  const s = store.settings();
  const change = (key, value) => attempt(() => store.put({ ...store.settings(), id: "settings", kind: "settings", [key]: value }));
  const connect = (which) => async () => {
    message = "";
    try { await cloud.connect(which); } catch (e) { message = e.message; }
    render(true);
  };
  const offered = cloud.offered(), chosen = cloud.choice();
  const file = h("input", {
    type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
      try {
        store.merge(parseExport(await file.files[0].text()));
        message = "Copy loaded.";
      } catch (e) { message = e.message; }
      cloud.sync();
      render(true);
    },
  });
  return [
    h("h1", {}, "Settings"),
    message && h("p", { class: "note", role: "status" }, message),
    h("section", { class: "card" },
      h("label", {}, "Front desk phone", h("input", { type: "tel", autocomplete: "off", value: s.frontDesk, onchange: (e) => change("frontDesk", e.target.value.trim()) })),
      h("label", {}, "How long visits last on the calendar",
        h("select", { onchange: (e) => change("visitMinutes", Number(e.target.value)), value: "" },
          [[30, "30 minutes"], [60, "1 hour"], [90, "1 and a half hours"], [120, "2 hours"]].map(([n, t]) => h("option", { value: n, selected: n === s.visitMinutes }, t))))),
    h("h2", {}, "Apple Calendar"),
    h("section", { class: "card" },
      CONFIG.shortcutUrl
        ? [h("p", {}, "Do this once on each iPhone. Tap the button, then tap Add Shortcut. The first time you use it, tap Allow."),
          h("a", { class: "btn main", href: CONFIG.shortcutUrl }, "Get the calendar shortcut")]
        : h("p", {}, "The calendar shortcut is not ready yet. Until it is, use “It didn't work” on a visit to add it from a calendar file.")),
    h("h2", {}, "Backup"),
    h("section", { class: "card" },
      h("p", {}, chosen ? `Saved on this device and in your ${CLOUD_NAMES[chosen]}.` : "Everything is saved on this device only."),
      chosen && h("p", { role: "status" }, CLOUD_STATUS[cloud.status()] || ""),
      chosen && cloud.status() === "signin" && h("button", { class: "main", type: "button", onclick: connect(chosen) }, "Sign in again"),
      chosen && h("button", { type: "button", onclick: async () => { await cloud.disconnect(); render(true); } }, `Stop using ${CLOUD_NAMES[chosen]}`),
      !chosen && offered.map((c) => h("button", { type: "button", onclick: connect(c) }, `Back up to ${CLOUD_NAMES[c]}`)),
      h("button", { type: "button", onclick: () => download(`doctor-visits-${toYmd(new Date())}.json`, "application/json", exportText(store)) }, "Save a copy to a file"),
      h("button", { type: "button", onclick: () => file.click() }, "Load a copy from a file"), file),
    h("h2", {}, "Bus schedule"),
    h("section", { class: "card" },
      h("p", { class: "soft" }, `From the schedule effective ${toDate(EFFECTIVE).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.`),
      AREAS.map((a) => h("p", {}, h("b", {}, a), rideLines(a).map((l) => [h("br"), l])))),
  ];
}

// ---- Start ----

function render(stay = false) {
  const [a = "", b = "", c = "", d = ""] = route();
  if (a !== "schedule") pick = {};
  if (a !== "settings") message = "";
  const page = a === "schedule" ? (b === "kind" ? chooseDoctor(c) : b === "doctor" ? chooseTime(c, d) : specialties())
    : a === "visit" ? visitPage(b) : a === "doctors" ? doctors() : a === "doctor" ? doctorPage(b) : a === "settings" ? settings() : home();
  view.replaceChildren(...page.flat(Infinity).filter(Boolean));
  const tab = a === "doctors" || a === "doctor" ? "#/doctors" : a === "settings" ? "#/settings" : "#/";
  document.querySelectorAll("#tabs a").forEach((el) => (el.getAttribute("href") === tab ? el.setAttribute("aria-current", "page") : el.removeAttribute("aria-current")));
  if (!stay) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
}

/** Redraws without throwing away anything being typed. */
const refresh = () => { if (route()[0] !== "doctor" && !view.contains(document.activeElement?.closest("input, select, textarea"))) render(true); };

await cloud.finishSignIn();
addEventListener("hashchange", () => render());
addEventListener("storage", (e) => { if (e.key === "dr.records") { store.reload(); refresh(); } });
addEventListener("online", () => cloud.sync());
document.addEventListener("visibilitychange", () => { if (!document.hidden) { cloud.sync(); refresh(); } });
store.onChange((local) => { if (!local) refresh(); });
render();
cloud.sync();
navigator.storage?.persist?.();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
