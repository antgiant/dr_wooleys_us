/**
 * The form where a facility keeps its own bus schedule up to date. It runs in the app owner's Google account (see README.md).
 *
 * A change is published only after someone taps Confirm in an email to the address on record for that facility. That address was
 * given over the phone, is kept in the private sheet, and is never on the form. What is unusual waits for the owner.
 * Nothing about any family is here: the form only knows what the public file says.
 *
 * Anyone who opens the page can run every function here whose name doesn't end in _, so only the page's own ones may lack it.
 */
var FILE = 'facilities.json';
var KEEP_DAYS = 7;

function setting_(name) { return PropertiesService.getScriptProperties().getProperty(name) || ''; }
function owner_() { return setting_('OWNER_EMAIL') || Session.getEffectiveUser().getEmail(); }
function today_() { return Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd'); }
function sheet_(name) { return SpreadsheetApp.getActive().getSheetByName(name); }

/** Run this once, from the editor. */
function setUp() {
  var book = SpreadsheetApp.getActive();
  if (!sheet_('Facilities')) book.insertSheet('Facilities').appendRow(['Facility id', 'Work email that confirms changes', 'Given by phone on', 'Paused? (yes)']);
  if (!sheet_('Changes')) { var s = book.insertSheet('Changes'); s.appendRow(['Code', 'When', 'Facility id', 'State', 'Kind', 'Unusual', 'Before', 'After']); s.getRange('A:H').setNumberFormat('@'); }
}

// ---- pages ----

function doGet(e) {
  var p = (e && e.parameter) || {};
  var t = HtmlService.createTemplateFromFile('Form');
  t.task = JSON.stringify({ code: String(p.code || '').slice(0, 60), act: ['confirm', 'approve', 'refuse', 'undo'].indexOf(p.act) >= 0 ? p.act : '' }).replace(/</g, '\\u003c');
  return t.evaluate().setTitle('Bus Schedule Update').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
/** What the form starts with: only what is public already. */
function getFacilities() { return readFile_().data.facilities; }

// ---- sending a change ----

function sendChange(id, change) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var current = find_(readFile_().data, id);
    var contact = contactFor_(id);
    var recent = changesFor_(id, KEEP_DAYS);
    if (changesFor_(id, 1, true).length >= 6) return { errors: ['There were many changes today. Please try again tomorrow.'] };
    change.offices = (change.offices || []).slice(0, 300).map(function (o) { return officeFor_(String(o.npi || ''), current); }).filter(Boolean);
    var r = checkChange(current, change, today_(), recent.length);
    if (r.errors.length) return { errors: r.errors };
    // The answer is the same with and without an address on record, so that nobody can find out which ones there are.
    if (contact) {
      var code = log_(id, 'waiting', r.unusual, current, r.next);
      mail_(contact, 'Confirm the new bus schedule for ' + r.next.name, ['Someone sent this change to your bus schedule in the Doctor Visits app.', describe(r.next), 'If it is right, open this page and tap Confirm:', link_('confirm', code), 'If you did not expect this, do nothing. It will not be used.']);
    } else {
      mail_(owner_(), 'A change for ' + current.name + ', which has no email on record', [describe(r.next), 'Call the front desk, ask for the work email that may confirm changes, and put it in the sheet.']);
    }
    return { sent: true };
  } finally { lock.releaseLock(); }
}

/** What a page opened from an email shows before anyone taps the button. Opening it does nothing, as email scanners open links too. */
function look(act, code) {
  var c = entry_(code);
  if (!c || !allowed_(act, c)) return { gone: true };
  return { name: c.after.name, words: describe(act === 'undo' ? c.before : c.after), unusual: act === 'approve' ? c.unusual : '' };
}
function allowed_(act, c) {
  var fresh = Date.now() - new Date(c.when).getTime() < KEEP_DAYS * 864e5;
  return fresh && { confirm: c.state === 'waiting', approve: c.state === 'asked', refuse: c.state === 'asked', undo: c.state === 'published' }[act];
}
function act(what, code) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var c = entry_(code);
    if (!c || !allowed_(what, c)) return { words: 'This link was already used or is too old.' };
    if (what === 'refuse') { setState_(c, 'refused'); publish_(c.id, function (f) { delete f.pending; return f; }, 'No longer waiting'); return { words: 'It will not be used.' }; }
    if (what === 'undo') {
      publish_(c.id, function () { var b = c.before; b.updated = today_(); return b; }, 'Undo a change');
      setState_(c, 'undone');
      mail_(owner_(), c.after.name + ' took back a change', [describe(c.before)]);
      return { words: 'The old schedule is back.' };
    }
    // Everything waits for the owner until they set REVIEW_ALL to "no", after the first month.
    if (what === 'confirm' && (c.unusual || setting_('REVIEW_ALL') !== 'no')) {
      setState_(c, 'asked');
      publish_(c.id, function (f) { f.pending = true; return f; }, 'A change is waiting');
      var approval = newCode_(c);
      mail_(owner_(), 'Look at the new bus schedule for ' + c.after.name, [c.unusual ? 'Unusual: ' + c.unusual : 'Nothing unusual.', describe(c.after), 'Publish it: ' + link_('approve', approval), 'Do not use it: ' + link_('refuse', approval)]);
      return { words: 'Thank you. We look at it before it is used, usually within a day.' };
    }
    return publishChange_(c);
  } finally { lock.releaseLock(); }
}
function publishChange_(c) {
  // Another change may have been published since this one was sent.
  var now = find_(readFile_().data, c.id);
  if (now.updated !== c.before.updated || JSON.stringify(now.versions) !== JSON.stringify(c.before.versions)) { setState_(c, 'old'); return { words: 'The schedule changed since this was sent. Please send it again.' }; }
  publish_(c.id, function () { c.after.updated = today_(); return c.after; }, 'New bus schedule');
  setState_(c, 'published');
  var undo = newCode_(c);
  var words = ['This is in the Doctor Visits app now.', describe(c.after), 'To take it back within ' + KEEP_DAYS + ' days:', link_('undo', undo)];
  var contact = contactFor_(c.id);
  if (contact) mail_(contact, 'The new bus schedule for ' + c.after.name + ' is out', words);
  mail_(owner_(), 'Published: ' + c.after.name, words);
  return { words: 'Thank you. The new schedule is out.' };
}

// ---- medical offices, from the national registry only ----

function findOffices(words, zip) {
  var q = String(words || '').replace(/[^A-Za-z0-9 &'-]/g, '').trim();
  if (q.length < 3) return [];
  var place = /^\d{5}$/.test(zip) ? '&postal_code=' + zip : '';
  var out = [];
  ['organization_name=', 'last_name='].forEach(function (field) { out = out.concat(registry_(field + encodeURIComponent(q + '*') + place)); });
  return out.slice(0, 30);
}
function officeFor_(npi, current) {
  if (!/^\d{10}$/.test(npi)) return null;
  var had = (current.offices || []).filter(function (o) { return o.npi === npi; })[0];
  return had || registry_('number=' + npi)[0] || null;
}
function registry_(query) {
  var res = UrlFetchApp.fetch('https://npiregistry.cms.hhs.gov/api/?version=2.1&limit=20&state=FL&' + query, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return [];
  return (JSON.parse(res.getContentText()).results || []).map(function (r) {
    var b = r.basic || {}, a = (r.addresses || []).filter(function (x) { return x.address_purpose === 'LOCATION'; })[0];
    var kind = (r.taxonomies || []).filter(function (t) { return t.primary; })[0] || (r.taxonomies || [])[0];
    if (!a) return null;
    return { npi: String(r.number), name: title_(b.organization_name || [b.first_name, b.last_name].join(' ') + (b.credential ? ', ' + b.credential : '')).slice(0, 120), specialty: kind ? String(kind.desc || '').split(',')[0].slice(0, 80) : '',
      address: (title_([a.address_1, a.address_2].filter(Boolean).join(', ')) + '\n' + title_(a.city) + ', ' + a.state + ' ' + String(a.postal_code).slice(0, 5)).slice(0, 200), phone: String(a.telephone_number || '').slice(0, 30) };
  }).filter(Boolean);
}
function title_(s) { return String(s || '').toLowerCase().replace(/(^|[\s\-'\/.(&])([a-z])/g, function (_, a, b) { return a + b.toUpperCase(); }); }

// ---- the public file ----

function github_(method, body) {
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + setting_('REPO') + '/contents/' + FILE, {
    method: method, contentType: 'application/json', muteHttpExceptions: true, payload: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: 'Bearer ' + setting_('GITHUB_TOKEN'), Accept: 'application/vnd.github+json' },
  });
  if (res.getResponseCode() >= 300) throw new Error('The schedule could not be ' + (body ? 'saved' : 'read') + ' (' + res.getResponseCode() + ').');
  return JSON.parse(res.getContentText());
}
function readFile_() {
  var f = github_('get');
  return { sha: f.sha, data: JSON.parse(Utilities.newBlob(Utilities.base64Decode(f.content.replace(/\s/g, ''))).getDataAsString('UTF-8')) };
}
function find_(data, id) {
  var f = data.facilities.filter(function (x) { return x.id === id; })[0];
  if (!f) throw new Error('That facility is not on the list.');
  return f;
}
function publish_(id, change, words) {
  var file = readFile_();
  file.data.facilities = file.data.facilities.map(function (f) { return f.id === id ? change(f) : f; });
  github_('put', { message: words + ': ' + id, sha: file.sha, content: Utilities.base64Encode(JSON.stringify(file.data, null, 1) + '\n', Utilities.Charset.UTF_8) });
}

// ---- the private sheet ----

function contactFor_(id) {
  var row = sheet_('Facilities').getDataRange().getValues().filter(function (r) { return r[0] === id; })[0];
  return row && !/^y/i.test(String(row[3])) ? String(row[1]).trim() : '';
}
function rows_() { return sheet_('Changes').getDataRange().getValues(); }
function changesFor_(id, days, all) { return rows_().slice(1).filter(function (r) { return r[2] === id && (all || r[3] === 'published') && Date.now() - new Date(r[1]).getTime() < days * 864e5; }); }
function log_(id, state, unusual, before, after) {
  var code = Utilities.getUuid();
  sheet_('Changes').appendRow([code, new Date().toISOString(), id, state, '', unusual.join('. '), JSON.stringify(before), JSON.stringify(after)]);
  return code;
}
function entry_(code) {
  if (!/^[0-9a-f-]{36}$/.test(code)) return null;
  var all = rows_();
  for (var i = 1; i < all.length; i++) if (all[i][0] === code) return { row: i + 1, code: code, when: all[i][1], id: all[i][2], state: all[i][3], unusual: all[i][5], before: JSON.parse(all[i][6]), after: JSON.parse(all[i][7]) };
  return null;
}
function setState_(c, state) { sheet_('Changes').getRange(c.row, 4).setValue(state); c.state = state; }
/** Each email gets a code of its own, so that the facility's Confirm link can't be used to approve. */
function newCode_(c) { var code = Utilities.getUuid(); sheet_('Changes').getRange(c.row, 1).setValue(code); return code; }

function link_(what, code) { return ScriptApp.getService().getUrl() + '?act=' + what + '&code=' + code; }
function mail_(to, subject, parts) { MailApp.sendEmail({ to: to, subject: subject, body: parts.join('\n\n'), name: 'Doctor Visits' }); }
