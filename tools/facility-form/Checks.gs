/**
 * The automatic checks for a facility's change. Plain functions, so that the app's own tests run them too (tests/facility-form.test.js).
 * An error sends the form back. Something unusual is not wrong, but a person looks at it before it is published.
 */
var DAY = /^\d{4}-\d\d-\d\d$/;
var TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
var FORBIDDEN = [
  [/https?:|www\.|\.(com|net|org|biz|info)\b/i, 'a web address'],
  [/@/, 'an email address'],
  [/\d{3}[\s.)-]*\d{3}[\s.-]*\d{4}/, 'a phone number'],
  [/\$|\bdiscount|\bcoupon|\bfree trial|\bsale\b|\bspecial offer|\bpromo/i, 'advertising'],
  [/\bpatient\b|\bdiagnos|\bresident (?:of|in) (?:room|apartment|unit)|\bapt\.?\s*\d|\broom\s*\d/i, 'something about one person'],
];

function forbiddenIn(text) {
  for (var i = 0; i < FORBIDDEN.length; i++) if (FORBIDDEN[i][0].test(text || '')) return FORBIDDEN[i][1];
  return '';
}
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
function areasIn(version) { var all = {}; version.rides.forEach(function (r) { r.areas.forEach(function (a) { all[a] = true; }); }); return Object.keys(all); }

/**
 * current: the facility as it is published. change: { from, until, rides, notice, wait, note, rules, offices }.
 * today: "YYYY-MM-DD". recent: how many changes this facility made in the last seven days.
 * Returns { errors: [words], unusual: [words], next: the facility with the change made }.
 */
function checkChange(current, change, today, recent) {
  var errors = [], unusual = [];
  var c = { from: String(change.from || ''), until: String(change.until || ''), rides: change.rides || [], notice: Number(change.notice), wait: Number(change.wait), note: String(change.note || '').trim(), rules: String(change.rules || '').trim(), offices: change.offices || [] };
  if (!DAY.test(c.from)) errors.push('Enter the day these hours start.');
  else if (daysBetween(today, c.from) < 0) errors.push('The hours must start today or later.');
  else if (daysBetween(today, c.from) > 366) errors.push('The hours start more than a year from now.');
  if (c.until && (!DAY.test(c.until) || c.until < c.from)) errors.push('The last day must be after the first day.');
  if (!(c.notice >= 0 && c.notice <= 336 && c.notice % 1 === 0)) errors.push('Hours of notice must be from 0 to 336.');
  if (!(c.wait >= 0 && c.wait <= 240 && c.wait % 1 === 0)) errors.push('Minutes to be ready must be from 0 to 240.');
  if (!c.rides.length && !c.until) errors.push('Add at least one set of rides, or give a last day if the bus is only stopping for a while.');
  if (c.rides.length > 40) errors.push('There are too many sets of rides.');
  var rides = c.rides.map(function (r) {
    var areas = (r.areas || []).map(function (a) { return String(a).trim(); }).filter(Boolean);
    var days = (r.days || []).map(Number).filter(function (d, i, all) { return d >= 0 && d <= 6 && d % 1 === 0 && all.indexOf(d) === i; }).sort();
    if (!days.length) errors.push('Choose the days for each set of rides.');
    if (!areas.length) errors.push('Enter the towns for each set of rides.');
    if (!TIME.test(r.first) || !TIME.test(r.last)) errors.push('Enter the first and last appointment times.');
    else if (r.first > r.last) errors.push('The first appointment must be before the last one.');
    else if (r.first < '06:00' || r.last > '19:00') unusual.push('Appointments before 6:00 AM or after 7:00 PM');
    if (days.indexOf(0) >= 0) unusual.push('Rides on Sundays');
    areas.forEach(function (a) { if (a.length > 60 || !/^[A-Za-z .'\/&-]+$/.test(a)) errors.push('"' + a.slice(0, 60) + '" does not look like a town.'); });
    return { days: days, first: r.first, last: r.last, areas: areas };
  });
  [['note', 300], ['rules', 1500]].forEach(function (x) {
    if (c[x[0]].length > x[1]) errors.push('The ' + x[0] + ' can have at most ' + x[1] + ' letters.');
    var bad = forbiddenIn(c[x[0]]);
    if (bad) errors.push('Please take ' + bad + ' out of the ' + x[0] + '. The app shows the front desk another way.');
  });
  if (c.offices.length > 300) errors.push('There are too many medical offices.');
  errors = errors.filter(function (e, i) { return errors.indexOf(e) === i; });
  if (errors.length) return { errors: errors, unusual: [], next: null };

  // What the schedule says on the day the change starts, to compare it with.
  var before = null;
  current.versions.forEach(function (v) { if (v.from <= c.from && (!v.until || v.until >= c.from)) before = v; });
  before = before || current.versions[0];
  var version = { from: c.from, rides: rides };
  if (c.until) version.until = c.until;
  var had = areasIn(before), has = areasIn(version);
  var lost = had.filter(function (a) { return has.indexOf(a) < 0; });
  if (had.length && lost.length > had.length / 2) unusual.push('More than half of the towns are gone: ' + lost.join(', '));
  var sameRides = JSON.stringify(before.rides) === JSON.stringify(rides);
  if (!sameRides && daysBetween(today, c.from) < 2) unusual.push('The new hours start within two days');
  if (!rides.length) unusual.push('No rides at all');
  if (recent >= 3) unusual.push('The fourth change in a week');

  // Later hours that were already planned stay. Old special hours are left out once they are over.
  var versions = current.versions.filter(function (v) { return v.from !== c.from && !(v.until && v.until < today); });
  if (!sameRides || c.until) versions.push(version);
  else versions = current.versions.filter(function (v) { return !(v.until && v.until < today); });
  versions.sort(function (a, b) { return a.from < b.from ? -1 : 1; });
  // The first hours are the regular ones and can't be special.
  while (versions.length > 1 && versions[0].until) versions.shift();
  if (versions[0].until) return { errors: ['Enter the regular hours first.'], unusual: [], next: null };
  var next = JSON.parse(JSON.stringify(current));
  next.versions = versions;
  next.notice = c.notice;
  next.wait = c.wait;
  next.note = c.note;
  next.rules = c.rules;
  next.offices = c.offices;
  next.updated = today;
  delete next.pending;
  return { errors: [], unusual: unusual.filter(function (e, i) { return unusual.indexOf(e) === i; }), next: next };
}

/** The change in words, for the emails. */
function describe(facility) {
  var names = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
  var clock = function (t) { var h = Number(t.slice(0, 2)); return (h % 12 || 12) + t.slice(2) + (h < 12 ? ' AM' : ' PM'); };
  var lines = [facility.name];
  facility.versions.forEach(function (v) {
    lines.push('', 'From ' + v.from + (v.until ? ' to ' + v.until : '') + (v.rides.length ? ':' : ': no rides'));
    v.rides.forEach(function (r) { lines.push('  ' + r.days.map(function (d) { return names[d]; }).join(', ') + ', appointments ' + clock(r.first) + ' to ' + clock(r.last) + ': ' + r.areas.join(', ')); });
  });
  lines.push('', 'Notice needed: ' + facility.notice + ' hours. Be ready ' + facility.wait + ' minutes before the appointment.');
  if (facility.note) lines.push('Note: ' + facility.note);
  if (facility.rules) lines.push('Ride rules: ' + facility.rules);
  if ((facility.offices || []).length) lines.push('Medical offices: ' + facility.offices.map(function (o) { return o.name; }).join('; '));
  return lines.join('\n');
}
