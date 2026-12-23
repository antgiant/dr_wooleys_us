import { CONFIG } from "./config.js";
import {
  DAY_NAMES, DEFAULT_SCHEDULE, areaFromAddress, areasOf, firstRideDay, holidayOn, readyBy, ridesFor, timesOn, toDate, toTime, toYmd, versionOn,
} from "./schedule.js";
import { createStore, exportText, newId, parseExport } from "./store.js";
import { createCalendarLog, eventFor, icsFor, niceTime, removeLink, setLink } from "./calendar.js";
import { createCloud } from "./cloud.js";

const store = createStore(localStorage);
const cloud = createCloud(store, () => { if (["", "settings"].includes(route()[0])) refresh(); });
const calendar = createCalendarLog(localStorage);
/** The bus schedule in use. */
const bus = () => store.schedule();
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
const go = (hash) => { location.hash = hash; };
const route = () => location.hash.replace(/^#\/?/, "").split("/").map((p) => { try { return decodeURIComponent(p); } catch { return ""; } });
/** The year is left out while the date is close enough that it could not be mistaken. */
const longDate = (ymd) => toDate(ymd).toLocaleDateString("en-US", {
  weekday: "long", month: "long", day: "numeric", year: Math.abs(toDate(ymd) - Date.now()) > 300 * 864e5 ? "numeric" : undefined,
});
const shortDate = (ymd) => toDate(ymd).toLocaleDateString("en-US", { month: "long", day: "numeric" });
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

function visitCard(v) {
  return h("a", { class: "card", href: `#/visit/${v.id}` },
    h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
    h("p", {}, v.doctorName, h("br"), h("span", { class: "soft" }, v.specialty)),
    !isPast(v) && h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(readyBy(bus(), v.date, v.time)))}`),
    stranded(v) && strandedNote(),
    !isPast(v) && (!(v.calendarAt && v.deskTold) || calendar.state(v) === "old") && h("p", { class: "note" }, "This visit still has a step to finish."));
}

let removing = ""; // the cancelled visit whose calendar event was just sent for removal
function leftoverCard(e) {
  const tapped = removing === e.id;
  return h("section", { class: "card" },
    h("p", { class: "when" }, "Cancelled visit"),
    h("p", {}, e.title, h("br"), `${longDate(e.date)}, ${niceTime(e.time)}`),
    h("a", {
      class: `btn ${tapped ? "" : "main"}`, href: removeLink(CONFIG.shortcutName, e.id),
      onclick: () => setTimeout(() => { removing = e.id; render(true); }, 800),
    }, tapped ? "Try again" : "Remove from Apple Calendar"),
    h("button", { class: tapped ? "main" : "", type: "button", onclick: () => { attempt(() => calendar.forget(e.id)); removing = ""; render(true); } }, "It's off my calendar"));
}

function home() {
  const visits = store.visits();
  const next = visits.filter((v) => !isPast(v));
  const past = visits.filter(isPast).reverse();
  const hasDoctors = store.doctors().length > 0;
  return [
    h("h1", {}, "Doctor visits"),
    cloud.folder() && cloud.status() === "signin" && h("a", { class: "card note", href: "#/settings" }, "Sharing is paused. Tap here to sign in again."),
    calendar.leftovers((id) => !!store.get(id)).map(leftoverCard),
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

/** The first office in a doctor's list is the usual one. With a visit, choosing a time changes that visit instead of adding one. */
const officeHref = (d, o, visitId) => `#/schedule/doctor/${d.id}/${o.id}${visitId ? `/${visitId}` : ""}`;
const officesHref = (d, visitId) => `#/schedule/offices/${d.id}${visitId ? `/${visitId}` : ""}`;
const mapSearch = (d) => `https://maps.apple.com/search?query=${encodeURIComponent(`${d.name} ${d.specialty}`)}`;
/** True for a coming visit the bus no longer covers, because the schedule changed after it was saved. */
const stranded = (v) => {
  const area = store.get(v.doctorId)?.offices.find((o) => o.address === v.address)?.area;
  return !isPast(v) && !!area && area !== "none" && !busCanMake(area, v);
};
const strandedNote = () => h("p", { class: "note" }, h("b", {}, "The bus schedule changed. "), "The bus may not go at this day and time.");
/** True if the bus can make this day and time at an area, whatever the notice. */
const busCanMake = (area, v) => timesOn(bus(), v.date, area, new Date(0)).includes(v.time);

function specialties() {
  const groups = bySpecialty();
  return [
    back("#/", "Visits"),
    h("h1", {}, "What kind of doctor?"),
    groups.map((g) => {
      const only = g.doctors.length === 1 && g.doctors[0];
      const href = only ? officeHref(only, only.offices[0]) : `#/schedule/kind/${encodeURIComponent(g.key)}`;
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
    h("h1", {}, "Which doctor?"),
    g.doctors.map((d) => h("a", { class: "card", href: officeHref(d, d.offices[0]) },
      h("strong", {}, d.name), h("span", { class: "soft address" }, d.offices[0].address))),
  ];
}

/** Choose another of the doctor's offices, for a new visit or for one already saved. */
function chooseOffice(docId, visitId) {
  const d = store.get(docId);
  const v = visitId && store.get(visitId);
  if (!d || (visitId && !v)) return home();
  const current = v ? d.offices.find((o) => o.address === v.address)?.id : pick.office;
  const choose = (o) => {
    if (!v) return go(officeHref(d, o));
    if (!busCanMake(o.area, v)) return go(officeHref(d, o, v.id));
    if (o.id !== current && !attempt(() => store.put({ ...v, address: o.address, phone: o.phone, calendarAt: 0, deskTold: false, moved: !!(v.deskTold || v.moved) }))) return undefined;
    return location.replace(`#/visit/${v.id}`);
  };
  const fields = officeFields({}, 0, "New office");
  const form = h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      if (!filledIn(form)) return;
      const o = readOffice(fields);
      if (attempt(() => store.put({ ...store.get(d.id), offices: [...store.get(d.id).offices, o] }))) choose(o);
    },
  }, fields, h("button", { class: "main" }, "Save and use this office"));
  return [
    back(v ? `#/visit/${v.id}` : officeHref(d, d.offices.find((o) => o.id === current) || d.offices[0])),
    h("h1", {}, `Which ${d.name} office?`),
    d.offices.map((o, i) => h("button", { type: "button", class: "card office", "aria-pressed": String(o.id === current), onclick: () => choose(o) },
      h("strong", {}, i ? o.area === "none" ? "Another office" : o.area : "Usual office"),
      h("span", { class: "address" }, o.address),
      o.id === current && h("span", { class: "ready" }, "Chosen now"),
      v && o.id !== current && !busCanMake(o.area, v) && h("span", { class: "note" }, "The bus can't go there at this visit's day and time. You would pick a new time."))),
    h("details", {}, h("summary", { class: "back" }, "Use an office that isn't listed"),
      h("p", {}, "Ask the doctor's office for the address and phone number, or look for them on the map. It is saved here for next time."),
      h("a", { class: "btn", href: mapSearch(d), target: "_blank", rel: "noopener" }, "Look on the map"),
      form),
  ];
}

let pick = {}; // the day and time being chosen, kept while on one office's page

function chooseTime(docId, officeId, visitId) {
  const d = store.get(docId);
  const v = visitId && store.get(visitId);
  const o = d?.offices.find((x) => x.id === officeId);
  if (!o || (visitId && !v)) return specialties();
  const key = `${docId}/${officeId}/${visitId}`;
  if (pick.key !== key) pick = { key, month: (firstRideDay(bus(), o.area) || toYmd(new Date())).slice(0, 7), day: "", time: "", office: officeId };
  if (pick.time) return confirmVisit(d, o, v);

  const head = [
    v ? back(`#/visit/${v.id}`) : back("#/schedule"),
    h("h1", {}, d.name),
    h("p", { class: "under" }, d.specialty),
    v && h("p", { class: "note" }, `Pick a new time. Your visit stays ${longDate(v.date)} at ${niceTime(v.time)} until you save the new one.`),
    h("div", { class: "card" }, h("p", {}, h("b", {}, o === d.offices[0] ? "Usual office" : "Different office"), h("br"), h("span", { class: "address" }, o.address)),
      h("a", { class: "btn", href: officesHref(d, v?.id) }, "Change office")),
  ];
  if (!bus().versions.some((x) => ridesFor(x, o.area).length)) {
    return [...head, h("div", { class: "card note" }, h("p", {}, "The bus schedule does not list this office's area, so there are no ride times to show."),
      h("p", {}, "Call the front desk to ask about a ride.")),
      callButton(store.settings().frontDesk, "Call the front desk"),
      h("a", { class: "btn", href: `#/doctor/${d.id}` }, "Change the office's area")];
  }
  return [
    ...head,
    callButton(o.phone, [h("span", {}, "Call Office"), h("span", { class: "number" }, o.phone)], "main call"),
    ridesBox(o.area),
    monthView(o.area),
    pick.day && timesView(o.area),
  ];
}

/** Bus days and hours for the month on screen. If they change during it, both sets show, each with its dates. */
function ridesBox(area) {
  const [y, m] = pick.month.split("-").map(Number);
  const first = toYmd(new Date(Math.max(new Date(y, m - 1, 1, 12), new Date())));
  const last = toYmd(new Date(y, m, 0, 12));
  const now = versionOn(bus(), first);
  const shown = bus().versions.filter((v) => v === now || (v.from > first && v.from <= last));
  return h("section", { class: "rides", "aria-label": "Bus days and times" }, shown.map((v) => [
    shown.length > 1 && h("p", { class: "from" }, v === now ? `Before ${shortDate(shown[1].from)}` : `From ${shortDate(v.from)}`),
    rideGroups(v, area).map((g) => h("p", {}, g.days.map((d) => h("span", { class: "day" }, d)), h("span", { class: "hours" }, g.hours))),
    !ridesFor(v, area).length && h("p", {}, "No rides to this area")]));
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
    cells.push(timesOn(bus(), ymd, area).length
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
    h("div", { class: "cal" }, ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((n) => h("span", { class: "dow", "aria-hidden": "true" }, n)), cells));
}

function timesView(area) {
  const times = timesOn(bus(), pick.day, area);
  const button = (t) => h("button", { type: "button", "aria-label": niceTime(t), onclick: () => { pick.time = t; render(); } }, niceTime(t).slice(0, -3));
  const am = times.filter((t) => t < "12:00"), pm = times.filter((t) => t >= "12:00");
  const holiday = holidayOn(pick.day);
  const same = store.visits().filter((v) => v.date === pick.day && !pick.key.endsWith(`/${v.id}`));
  return h("section", { class: "card", id: "times" },
    h("h2", {}, longDate(pick.day)),
    holiday && h("p", { class: "note" }, `This is ${holiday}. Check that the bus is running and the office is open.`),
    same.length > 0 && h("p", { class: "note" }, `You already have a visit this day: ${and(same.map((v) => `${v.doctorName} at ${niceTime(v.time)}`))}.`),
    h("div", { class: "times" }, am.length > 0 && h("h3", {}, "Morning"), am.map(button), pm.length > 0 && h("h3", {}, "Afternoon"), pm.map(button)));
}

function confirmVisit(d, o, old) {
  const undo = () => { pick.time = ""; render(); };
  return [
    h("h1", {}, "Is this right?"),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(pick.day), h("br"), niceTime(pick.time)),
      h("p", {}, h("b", {}, d.name), h("br"), d.specialty),
      h("p", { class: "address" }, o.address),
      h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(readyBy(bus(), pick.day, pick.time)))}`)),
    h("button", {
      class: "main", type: "button", onclick: () => attempt(() => {
        const v = store.put({
          id: old?.id || newId(), moved: !!(old?.deskTold || old?.moved), kind: "visit", doctorId: d.id, doctorName: d.name, specialty: d.specialty, address: o.address, phone: o.phone,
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
  const ev = eventFor(v, bus(), s.visitMinutes);
  const mark = (change) => attempt(() => store.put({ ...store.get(id), ...change }));
  const past = isPast(v);
  const inCalendar = calendar.state(v);
  const sent = () => { attempt(() => calendar.sent(v)); mark({ calendarAt: Date.now() }); };
  const d = store.get(v.doctorId);
  const office = d?.offices.find((o) => o.address === v.address);
  const changeTime = office && { d, o: office };
  return [
    back("#/", "Visits"),
    h("h1", {}, v.doctorName),
    h("p", { class: "under" }, v.specialty),
    h("div", { class: "card" },
      h("p", { class: "when" }, longDate(v.date), h("br"), niceTime(v.time)),
      h("p", { class: "address" }, v.address),
      !past && h("p", { class: "ready" }, `Be downstairs by ${niceTime(toTime(readyBy(bus(), v.date, v.time)))}`),
      stranded(v) && strandedNote(),
      callButton(v.phone, "Call the doctor's office")),
    !past && h("section", { class: `card step ${inCalendar === "current" ? "done" : ""}` },
      h("span", { class: "num" }, inCalendar === "current" ? "✓" : "1"),
      h("div", {},
        h("h2", {}, { none: "Put it on your calendar", current: "Sent to your calendar", old: "Update your calendar" }[inCalendar]),
        inCalendar === "old" && h("p", {}, "This visit changed. If the phone asks to remove the old one, tap Remove."),
        h("a", {
          class: `btn ${inCalendar === "current" ? "" : "main"}`, href: setLink(CONFIG.shortcutName, ev),
          onclick: () => setTimeout(() => { sent(); render(true); }, 800),
        }, { none: "Add to Apple Calendar", current: "Send it again", old: "Update Apple Calendar" }[inCalendar]),
        h("details", {}, h("summary", { class: "back" }, "It didn't work"),
          h("p", {}, "The calendar button needs a shortcut that is added once on this phone. ", h("a", { href: "#/settings" }, "Set it up in Settings"), "."),
          h("p", {}, "Or add this visit from a calendar file:"),
          h("button", { type: "button", onclick: () => { download("doctor-visit.ics", "text/calendar", icsFor(v, ev)); sent(); } }, "Open a calendar file")))),
    !past && h("section", { class: `card step ${v.deskTold ? "done" : ""}` },
      h("span", { class: "num" }, v.deskTold ? "✓" : "2"),
      h("div", {},
        h("h2", {}, v.deskTold ? "The front desk knows" : "Tell the front desk"),
        v.moved && !v.deskTold && h("p", {}, h("b", {}, "Tell them this visit changed.")),
        !v.deskTold && h("p", {}, `Give them the day, time and address so the bus is saved for you. They need at least ${bus().notice} hours' notice.`),
        !v.deskTold && callButton(s.frontDesk, "Call the front desk", "main"),
        h("button", { type: "button", onclick: () => { mark({ deskTold: !v.deskTold }); render(true); } }, v.deskTold ? "Not yet, undo this" : "I told them"))),
    !past && store.get(v.doctorId) && h("a", { class: "btn", href: officesHref(store.get(v.doctorId), v.id) }, "Change office"),
    !past && changeTime && h("a", { class: "btn", href: officeHref(changeTime.d, changeTime.o, v.id) }, "Change day or time"),
    h("button", {
      class: "stop", type: "button", onclick: () => {
        const text = past ? "Remove this visit from the list?" : "Cancel this visit? Also call the doctor's office and the front desk.";
        if (confirm(text) && attempt(() => { store.remove(id); if (past) calendar.forget(id); return true; })) location.replace("#/");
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

const readOffice = (f) => ({
  id: f.dataset.office, address: f.querySelector("[name=address]").value.trim(),
  area: f.querySelector("[name=area]").value, phone: f.querySelector("[name=phone]").value.trim(),
});
/** The browser checks for empty boxes; this also catches ones holding only spaces. */
function filledIn(form) {
  const blank = [...form.querySelectorAll("input[required], textarea[required]")].find((el) => !el.value.trim());
  if (blank) { blank.value = ""; blank.reportValidity(); }
  return !blank;
}

function officeFields(o, n, title = n ? "Another office" : "Usual office") {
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
  const box = h("fieldset", { "data-office": o.id || newId() },
    h("legend", {}, title),
    h("label", {}, "Address", address),
    h("label", {}, "Area on the bus schedule", h("small", {}, "This decides which days the bus can go."), area),
    h("label", {}, "Phone", h("input", { name: "phone", type: "tel", required: true, autocomplete: "off", value: o.phone || "" })),
    n > 0 && h("button", {
      type: "button", onclick: () => {
        const first = box.parentElement.firstElementChild;
        first.replaceWith(officeFields(readOffice(first), 1));
        box.parentElement.prepend(officeFields(readOffice(box), 0));
        box.remove();
        scrollTo({ top: 0, behavior: "smooth" });
      },
    }, "Make this the usual office"),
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
      if (!filledIn(form)) return;
      const record = {
        id: d.id || newId(), kind: "doctor", specialty: form.specialty.value.trim(), name: form.doctor.value.trim(),
        offices: [...offices.children].map(readOffice),
      };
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
    d.id && h("a", { class: "btn", href: mapSearch(d), target: "_blank", rel: "noopener" }, "Look for offices on the map"),
    form,
    d.id && h("button", {
      class: "stop", type: "button",
      onclick: () => { if (confirm(`Remove ${d.name}? Visits you already scheduled stay.`) && attempt(() => { store.remove(id); return true; })) go("#/doctors"); },
    }, "Remove this doctor"),
  ];
}

// ---- Settings ----

const CLOUD_STATUS = {
  saving: "Saving…", saved: "Up to date.", offline: "No internet right now. It will catch up later.",
  noaccess: "The shared folder could not be opened. Ask whoever started the list to check that it is still shared with you.",
  signin: "Please sign in again to keep sharing.", error: "The last update did not go through. It will try again.",
};
let message = "";

function settings() {
  const s = store.settings();
  const change = (key, value) => attempt(() => store.put({ ...store.settings(), id: "settings", kind: "settings", [key]: value }));
  const leave = (start) => async () => {
    message = "";
    try { await start(); } catch (e) { message = e.message; render(true); scrollTo(0, 0); }
  };
  const folder = cloud.folder();
  const link = h("textarea", { rows: 2, autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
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
    h("h2", {}, "Sharing and backup"),
    h("section", { class: "card" },
      folder
        ? [h("p", {}, folder.mine ? "This list is shared through your OneDrive." : "You joined a list shared from another OneDrive."),
          h("p", { role: "status" }, CLOUD_STATUS[cloud.status()] || ""),
          cloud.status() === "signin" && h("button", { class: "main", type: "button", onclick: leave(cloud.signInAgain) }, "Sign in again"),
          folder.mine && h("p", {}, "To invite someone: open the folder, tap Share, enter the email of their OneDrive account and allow editing. Copy the link and send it to them. They paste it here in their own app."),
          folder.mine && h("a", { class: "btn", href: folder.url, target: "_blank", rel: "noopener" }, "Open the folder in OneDrive"),
          h("button", { type: "button", onclick: async () => { await cloud.disconnect(); render(true); } }, "Stop sharing on this phone")]
        : [h("p", {}, "Everything is saved on this device only."),
          cloud.available() && [
            h("p", {}, "To share one list, one person starts it and the other joins. Each uses their own OneDrive."),
            h("button", { type: "button", onclick: leave(() => cloud.connect()) }, "Start a shared list"),
            h("details", {}, h("summary", { class: "back" }, "Join a list someone shared"),
              h("label", {}, "Paste the link they sent", link),
              h("button", { class: "main", type: "button", onclick: leave(() => cloud.connect(link.value)) }, "Join the list"))]],
      h("button", { type: "button", onclick: () => download(`doctor-visits-${toYmd(new Date())}.json`, "application/json", exportText(store)) }, "Save a copy to a file"),
      h("button", { type: "button", onclick: () => file.click() }, "Load a copy from a file"), file),
    h("h2", {}, "Bus schedule"),
    h("section", { class: "card" },
      currentLabel(),
      h("p", { class: "when" }, bus().name),
      h("a", { class: "btn", href: "#/schedules" }, "Change or add a schedule"),
      areasOf(bus()).map((a) => h("p", {}, h("b", {}, a), rideGroups(versionOn(bus(), toYmd(new Date())), a).map((g) => [h("br"), `${and(g.days.map((d) => `${d}s`))}, ${g.hours}`])))),
  ];
}

// ---- Bus schedules ----

const useSchedule = (id) => store.put({ ...store.settings(), id: "settings", kind: "settings", scheduleId: id });

const currentLabel = () => h("p", { class: "ready" }, "✓ Current schedule");
function scheduleCard(s, isCurrent) {
  const now = versionOn(s, toYmd(new Date()));
  return h("section", { class: `card ${isCurrent ? "current" : ""}` },
    isCurrent && currentLabel(),
    h("p", { class: "when" }, s.name),
    !isCurrent && h("button", { type: "button", class: "main", onclick: () => { attempt(() => useSchedule(s.id)); render(); } }, "Use this schedule"),
    s.versions.map((v, i) => h("a", { class: "btn", href: `#/schedules/${s.id}/${i}` },
      s.versions.length === 1 ? "Edit" : v === now ? "Edit the hours used now" : `Edit hours ${v.from > now.from ? "starting" : "from before"} ${shortDate(v.from > now.from ? v.from : now.from)}`)),
    h("a", { class: "btn", href: `#/schedules/${s.id}/new` }, "Add new hours for a later date"));
}

function schedules() {
  const current = bus();
  const others = store.schedules().filter((s) => s.id !== current.id);
  return [
    back("#/settings", "Settings"),
    h("h1", {}, "Bus schedules"),
    scheduleCard(current, true),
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
    h("button", { type: "button", class: "stop", onclick: () => box.remove() }, "Remove these rides"));
  return box;
}

/** Edits one version of a schedule. id "new" starts a schedule; index "new" adds hours that begin on a later date. */
function schedulePage(id, index) {
  const isNew = id === "new";
  const s = isNew ? { name: "", notice: 24, wait: 60, versions: [] } : store.schedules().find((x) => x.id === id);
  const adding = isNew || index === "new";
  const version = isNew ? { from: toYmd(new Date()), rides: [] } : adding ? { from: "", rides: s?.versions.at(-1).rides } : s?.versions[index];
  if (!version) return schedules();
  const rides = h("div", {}, (version.rides.length ? version.rides : [{ days: [], first: "09:00", last: "15:00", areas: [] }]).map(rideFields));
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
      const next = { from: form.from.value, rides: read() };
      const others = s.versions.filter((v) => v !== version);
      problem.textContent = !next.rides.length ? "Add at least one set of rides."
        : next.rides.some((r) => !r.days.length) ? "Choose the days for each set of rides."
          : next.rides.some((r) => r.first > r.last) ? "The first appointment must be before the last one."
            : others.some((v) => v.from === next.from) ? "There are already hours that start on that date." : "";
      if (problem.textContent) return;
      const record = {
        id: s.id || newId(), kind: "schedule", name: form.place.value.trim(), notice: Number(form.notice.value), wait: Number(form.wait.value),
        versions: [...others, next].sort((a, b) => a.from.localeCompare(b.from)),
      };
      if (attempt(() => store.put(record))) go("#/schedules");
    },
  },
    h("label", {}, "Name of the place", h("input", { name: "place", required: true, autocomplete: "off", value: s.name })),
    h("label", {}, "These hours start on", h("input", { name: "from", type: "date", required: true, value: version.from })),
    h("div", { class: "pair" },
      h("label", {}, "Hours of notice", h("input", { name: "notice", type: "number", inputmode: "numeric", min: 0, max: 336, required: true, value: s.notice })),
      h("label", {}, "Minutes to be ready before", h("input", { name: "wait", type: "number", inputmode: "numeric", min: 0, max: 240, required: true, value: s.wait }))),
    rides,
    h("button", { type: "button", onclick: () => rides.append(rideFields({ days: [], first: "09:00", last: "15:00", areas: [] })) }, "Add more rides"),
    problem,
    h("button", { class: "main" }, "Save schedule"));
  const removeVersion = !adding && s.versions.length > 1;
  const removeAll = !adding && !removeVersion && s.id !== DEFAULT_SCHEDULE.id && s.id !== bus().id;
  return [
    back("#/schedules", "Bus schedules"),
    h("h1", {}, isNew ? "Add a schedule" : adding ? "New hours" : s.name),
    form,
    (removeVersion || removeAll) && h("button", {
      class: "stop", type: "button", onclick: () => {
        if (!confirm(removeVersion ? "Remove these hours?" : `Remove the ${s.name} schedule?`)) return;
        if (attempt(() => { if (removeAll) store.remove(s.id); else store.put({ ...s, versions: s.versions.filter((v) => v !== version) }); return true; })) go("#/schedules");
      },
    }, removeVersion ? "Remove these hours" : "Remove this schedule"),
  ];
}

// ---- Start ----

function render(stay = false) {
  const [a = "", b = "", c = "", d = "", e = ""] = route();
  if (a !== "schedule") pick = {};
  if (a !== "settings") message = "";
  const page = a === "schedule" ? (b === "kind" ? chooseDoctor(c) : b === "doctor" ? chooseTime(c, d, e) : b === "offices" ? chooseOffice(c, d) : specialties())
    : a === "visit" ? visitPage(b) : a === "doctors" ? doctors() : a === "doctor" ? doctorPage(b) : a === "settings" ? settings()
      : a === "schedules" ? (b ? schedulePage(b, c) : schedules()) : home();
  view.replaceChildren(...page.flat(Infinity).filter(Boolean));
  const tab = a === "doctors" || a === "doctor" ? "#/doctors" : a === "settings" || a === "schedules" ? "#/settings" : "#/";
  document.querySelectorAll("#tabs a").forEach((el) => (el.getAttribute("href") === tab ? el.setAttribute("aria-current", "page") : el.removeAttribute("aria-current")));
  if (!stay) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
}

/** Redraws without throwing away anything being typed. */
const refresh = () => { if (route()[0] !== "doctor" && !(route()[0] === "schedules" && route()[1]) && route()[1] !== "offices" && !view.contains(document.activeElement?.closest("input, select, textarea"))) render(true); };

message = await cloud.finishSignIn();
addEventListener("hashchange", () => render());
addEventListener("storage", (e) => { if (e.key === "dr.records") { store.reload(); refresh(); } });
addEventListener("online", () => cloud.sync());
document.addEventListener("visibilitychange", () => { if (!document.hidden) { cloud.sync(); refresh(); } });
store.onChange((local) => { if (!local) refresh(); });
render();
cloud.start();
navigator.storage?.persist?.();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
