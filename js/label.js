/**
 * Fills in a prescription from a picture of its bottle. The words are read on the phone itself: the picture goes nowhere
 * and is not kept. A round bottle and small print can be misread, so what was found is only typed into the form, to check.
 */
import { filedUnder } from "./store.js";
import { toYmd } from "./schedule.js";

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, half: .5 };
const count = (word) => NUMBERS[word?.toLowerCase()] ?? Number(word);
const N = "(\\d+(?:\\.\\d+)?|one|two|three|four)";
const STRENGTH = /\d[\d.,]*(?:\s?-\s?\d[\d.]*)?\s?(?:mg|mcg|ml|gm?|units?|iu|meq|%)(?=[^a-z]|$)(?:\s?\/\s?\w+)?/i;
const NOT_A_NAME = /\b(?:take|give|inject|qty|quantity|generic|substitut|compare|refills?|daily|mouth|day|store|caution)\b/i;

/** Dates on a label as YYYY-MM-DD, with the words before each. */
function datesIn(line) {
  return [...line.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/g)].flatMap((m) => {
    const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3].slice(-2)) + 2000];
    return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? [{ date: toYmd(new Date(year, month - 1, day, 12)), before: line.slice(0, m.index) }] : [];
  });
}
/** The day it was filled. Without that word, the newest date that has passed and isn't said to be something else. */
function filledOn(lines, today) {
  const all = lines.flatMap(datesIn).filter((d) => d.date <= today);
  const said = all.filter((d) => /(?:fill(?:ed)?|dispensed|disp|dt)\W*(?:date|on)?\W*$/i.test(d.before) && !/refill\w*\W*$/i.test(d.before));
  const plain = all.filter((d) => !/(?:exp\w*|discard\w*|use|before|after|by|until|orig\w*|written|birth|dob|born)\W*(?:date|on)?\W*$/i.test(d.before));
  return (said.length ? said : plain).map((d) => d.date).sort().at(-1) || "";
}
function refillsIn(text) {
  if (/\bno\s+(?:more\s+)?refills?\b/i.test(text)) return 0;
  const m = text.match(/\brefills?(?:\s*(?:left|remaining|remain))?\s*[:#=-]?\s*(\d{1,2})\b(?![/-]\d)/i) || text.match(/\b(\d{1,2})\s+refills?\b/i);
  return m ? Number(m[1]) : null;
}
/** How long it lasts, when the label says so or its directions and quantity work out to a whole number of days. */
function daysIn(text) {
  const said = text.match(/\b(\d{1,3})\s*-?\s*days?\W+supply\b/i) || text.match(/\bdays?\W+supply\W*(\d{1,3})\b/i);
  if (said) return Number(said[1]);
  const quantity = Number(text.match(/\b(?:qty|quantity)\b\W*(\d{1,4})\b/i)?.[1]);
  const dose = text.match(new RegExp(`\\btake\\s+${N}\\s+(?:tab|cap|pill|soft)`, "i"));
  if (!quantity || !dose || /as needed|if needed/i.test(text)) return null;
  const hours = text.match(/\bevery\s+(\d{1,2})\s+hours/i);
  const times = text.match(new RegExp(`\\b${N}\\s+times\\s+(?:a|per|each|every)?\\s*da(?:y|ily)`, "i"));
  const perDay = hours ? 24 / Number(hours[1]) : times ? count(times[1]) : /\btwice\b/i.test(text) ? 2
    : /\bevery\s+other\s+day|\bweek/i.test(text) ? 0 : /\bonce\b|\bdaily\b|\b(?:every|a|each)\s+(?:day|morning|evening|night)\b|\bbedtime\b/i.test(text) ? 1 : 0;
  const days = quantity / (count(dose[1]) * perDay);
  return Number.isInteger(days) && days > 0 && days <= 365 ? days : null;
}
function nameIn(lines) {
  for (const line of lines) {
    const m = line.match(STRENGTH);
    const before = m && line.slice(0, m.index).replace(/^[^a-z]+/i, "").trim();
    if (!before || !/[a-z]{4}/i.test(before) || NOT_A_NAME.test(before)) continue;
    const form = line.slice(m.index + m[0].length).match(/^\W*((?:er|xr|dr|ec|hcl)\b\W*)?(tab|cap)\w*/i);
    const words = before.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (x) => x.toUpperCase());
    return `${words} ${m[0].toLowerCase().replace(/\s/g, "").replace(/([a-z%])/, " $1")}${form?.[1] ? ` ${form[1].trim().toUpperCase()}` : ""}`;
  }
  return "";
}
const wordsOf = (text) => new Set(text.toLowerCase().split(/[^a-z']+/).filter(Boolean));
/** The one item whose words are all on the label. With two that fit, neither is picked. */
function onLabel(list, words, wanted) {
  const found = list.filter((x) => { const need = wanted(x).filter((w) => w.length > 1); return need.length && need.every((w) => words.has(w)); });
  return found.length === 1 ? found[0] : undefined;
}

/** What a label says: { name, person, pharmacyId, doctorId, filled, days, refills }, with only what was found. */
export function readLabel(text, { people = [], pharmacies = [], doctors = [] } = {}, today = toYmd(new Date())) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const whole = lines.join(" ");
  const words = wordsOf(whole);
  const person = onLabel(people, words, (p) => p.toLowerCase().split(/[^a-z']+/));
  // The person's own last name may also be a doctor's, so lines that name the person say nothing about the doctor.
  const own = person ? wordsOf(person) : new Set();
  const others = wordsOf(lines.filter((l) => !person || ![...own].every((w) => wordsOf(l).has(w))).join(" "));
  const found = {
    name: nameIn(lines), person,
    pharmacyId: onLabel(pharmacies, words, (p) => [p.name.toLowerCase().split(/[^a-z']+/)[0]])?.id,
    doctorId: onLabel(doctors.filter((d) => d.name), others, (d) => [filedUnder(d).split(" ")[0]])?.id,
    filled: filledOn(lines, today), days: daysIn(whole), refills: refillsIn(whole),
  };
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

// ---- reading the picture (browser only) ----

let loading = null;
/** The reader is a few megabytes, so it is fetched the first time someone uses it. */
function reader() {
  return (loading ??= (async () => {
    await new Promise((ok, fail) => {
      const s = Object.assign(document.createElement("script"), { src: "vendor/ocr/tesseract.min.js", onload: ok, onerror: fail });
      document.head.append(s);
    });
    const at = new URL("vendor/ocr/", document.baseURI).href;
    return window.Tesseract.createWorker("eng", 1, {
      workerPath: `${at}worker.min.js`, corePath: `${at}tesseract-core-simd-lstm.wasm.js`, langPath: at.slice(0, -1), workerBlobURL: false,
    });
  })().catch((e) => { loading = null; throw e; }));
}
/** The words in a picture. */
export async function wordsIn(file) {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 2200 / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return (await (await reader()).recognize(canvas)).data.text;
}
