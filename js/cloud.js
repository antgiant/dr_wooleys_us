/**
 * Optional sharing through a OneDrive folder. Nothing goes to any other server.
 *
 * One person starts the list, which makes a "Doctor Visits" folder in their OneDrive, and invites the other by the email of
 * their Microsoft account. The invitation says where the folder is and is of no use to anyone else. The other person signs in
 * to their own OneDrive with it, or with a sharing link copied from OneDrive. Microsoft no longer lets an app list the
 * folders shared with a personal account, so there is nothing to pick from.
 *
 * Someone whose visits are shared with other people has a folder of their own (see lists.js), so that OneDrive itself keeps
 * everyone else's visits from them. A person's own OneDrive also has a small file that says which lists they use, which is how
 * a new phone finds them all after signing in.
 *
 * Every device writes one file of its own (visits-<device>.json) and reads everyone else's, then merges them
 * record by record. Two devices can never overwrite each other's file.
 */
import { CONFIG } from "./config.js";
import { exportText, parseExport, slug } from "./store.js";
import { listIdOf, sameFolder } from "./lists.js";

const PENDING = "dr.pending"; // what to do once a sign-in finishes: { link } or { invite } to join a folder, { offered: id } for one the family has, {} to find or start one
const AUTO = "dr.autoSignIn"; // when an automatic sign-in was last tried, so a failure cannot loop
const AUTO_MS = 600e3;
const ACCOUNT = "dr.account"; // the address this phone signs in with, so that signing back in needs no typing
const KEY_COOKIE = "msal.cache.encryption";
const KEY_KEPT = "dr.signInKey";
const RETURN = "dr.returnTo";
const HANDOFF = "dr.signIn"; // the sign-in's own notes, kept while Microsoft's page is open
const POLL_MS = 60e3;
const GRAPH = "https://graph.microsoft.com/v1.0";
const FOLDER = "Doctor Visits";
const MY_LISTS = "Doctor Visits Settings/my-lists.json";
const isOurs = (name) => /^visits-[a-z0-9]+\.json$/.test(name);

export const authError = () => Object.assign(new Error("Please sign in again."), { auth: true });

async function call(fetchFn, token, url, init = {}) {
  const res = await fetchFn(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw authError();
  if (!res.ok) throw Object.assign(new Error(`Storage answered ${res.status}.`), { status: res.status });
  return res;
}

const JSON_TYPE = { "Content-Type": "application/json" };

export function oneDriveFiles(fetchFn, getToken, folder) {
  const base = `${GRAPH}/drives/${encodeURIComponent(folder.driveId)}/items/${encodeURIComponent(folder.itemId)}`;
  const content = (name) => `${base}:/${encodeURIComponent(name)}:/content`;
  return {
    async list() {
      const out = [];
      let url = `${base}/children?$select=id,name,lastModifiedDateTime,cTag&$top=200`;
      while (url) {
        const page = await (await call(fetchFn, await getToken(), url)).json();
        out.push(...page.value.map((f) => ({ name: f.name, modified: Date.parse(f.lastModifiedDateTime), tag: f.cTag })));
        url = page["@odata.nextLink"];
      }
      return out;
    },
    read: async (f) => (await call(fetchFn, await getToken(), content(f.name))).text(),
    async write(name, text) {
      const item = await (await call(fetchFn, await getToken(), content(name), { method: "PUT", headers: JSON_TYPE, body: text })).json();
      return { modified: Date.parse(item.lastModifiedDateTime), tag: item.cTag };
    },
  };
}

const itemUrl = (folder) => `${GRAPH}/drives/${encodeURIComponent(folder.driveId)}/items/${encodeURIComponent(folder.itemId)}`;
const asFolder = (item, mine) => ({ driveId: item.parentReference.driveId, itemId: item.id, url: item.webUrl, mine });

/** Makes a folder in this person's own OneDrive. */
async function makeFolder(fetchFn, token, name, conflict) {
  const made = await call(fetchFn, token, `${GRAPH}/me/drive/root/children`, {
    method: "POST", headers: JSON_TYPE, body: JSON.stringify({ name, folder: {}, "@microsoft.graph.conflictBehavior": conflict }),
  });
  return asFolder(await made.json(), true);
}
/** Finds this person's own Doctor Visits folder, or makes it. `isNew` says that it was made just now. */
export async function startFolder(fetchFn, token) {
  try {
    return asFolder(await (await call(fetchFn, token, `${GRAPH}/me/drive/root:/${encodeURIComponent(FOLDER)}`)).json(), true);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  return { ...(await makeFolder(fetchFn, token, FOLDER, "fail")), isNew: true };
}
/** A folder for one person's visits, beside the family's and never inside it: whoever can open a folder can open what is in it. */
export const startPersonFolder = (fetchFn, token, name) => makeFolder(fetchFn, token, `${FOLDER} - ${name.replace(/["*:<>?/\\|#%]/g, "").trim()}`, "rename");

// ---- who can open a folder ----

/** [{ id, name, email, role: "owner" | "write" | "read" }] */
export async function accessTo(fetchFn, token, folder) {
  const { value } = await (await call(fetchFn, token, `${itemUrl(folder)}/permissions`)).json();
  return value.flatMap((p) => {
    const who = [p.grantedToV2, p.grantedTo, ...(p.grantedToIdentitiesV2 || p.grantedToIdentities || [])].map((x) => x?.user || x?.siteUser).filter(Boolean);
    const role = p.roles?.includes("owner") ? "owner" : p.roles?.includes("write") ? "write" : "read";
    const email = p.invitation?.email || who.find((u) => u.email)?.email || "";
    const name = who.find((u) => u.displayName)?.displayName || "";
    // A link that works for anyone has nobody's name on it. It is listed, so that it can be taken away too.
    return [{ id: p.id, name: name || (email ? "" : p.link ? "Anyone with the link" : ""), email, role }];
  }).filter((p) => p.name || p.email);
}
export const endAccess = (fetchFn, token, folder, id) => call(fetchFn, token, `${itemUrl(folder)}/permissions/${encodeURIComponent(id)}`, { method: "DELETE" });
/** Moves the folder to OneDrive's recycle bin, for everyone. */
export const deleteFolder = (fetchFn, token, folder) => call(fetchFn, token, itemUrl(folder), { method: "DELETE" });

// ---- this person's own note of their lists ----

const listFile = `${GRAPH}/me/drive/root:/${MY_LISTS.split("/").map(encodeURIComponent).join("/")}:/content`;
export async function readMyLists(fetchFn, token) {
  try {
    const data = await (await call(fetchFn, token, listFile)).json();
    return { me: data.me || {}, lists: (Array.isArray(data.lists) ? data.lists : []).filter((l) => l && typeof l.driveId === "string" && typeof l.itemId === "string") };
  } catch (e) {
    if (e.status === 404 || e instanceof SyntaxError) return { me: {}, lists: [] };
    throw e;
  }
}
export const writeMyLists = (fetchFn, token, data) => call(fetchFn, token, listFile, { method: "PUT", headers: JSON_TYPE, body: JSON.stringify({ app: "doctor-visits-lists", version: 1, ...data }, null, 2) });
/**
 * Puts together what this phone has and what the note says. left: folders this person took off their lists.
 * Resolves to { lists, add }: what the note should say, and what this phone doesn't have yet.
 */
export function mergeMyLists(here, noted, left = []) {
  const gone = (l) => left.some((id) => id === listIdOf(l));
  const kept = noted.filter((l) => !gone(l));
  const add = kept.filter((l) => !here.some((x) => sameFolder(x, l)));
  const lists = [...here, ...add].map(({ driveId, itemId, url, mine, role, name, main }) => ({ driveId, itemId, url, mine: !!mine, role: role || "write", name: name || "", main: !!main }));
  return { lists: lists.sort((a, b) => Number(b.main) - Number(a.main) || a.itemId.localeCompare(b.itemId)), add };
}

export const shareId = (link) =>
  `u!${btoa(String.fromCharCode(...new TextEncoder().encode(link))).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-")}`;
/** The OneDrive link in a pasted message, or "". */
export const findLink = (text) => text.match(/https:\/\/(?:1drv\.ms|onedrive\.live\.com|[\w-]+\.sharepoint\.com)\/\S+/i)?.[0] || "";

const toCode = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");
/** The invitation in a pasted message or an address of this app: { d: driveId, i: itemId, u: [links], r: "read" when only for looking, n: whose visits these are }, or null. */
export function findInvite(text) {
  try {
    const o = JSON.parse(atob(text.match(/#\/join\/([\w-]+)/)[1].replace(/_/g, "/").replace(/-/g, "+")));
    return typeof o.d === "string" && typeof o.i === "string" && Array.isArray(o.u) ? { ...o, ...(o.n && { n: decodeURIComponent(o.n) }) } : null;
  } catch { return null; }
}

/** Lets one person, by the email of their Microsoft account, open the folder. role: "write", or "read" for only looking. Returns the end of the address for them to open. */
export async function inviteTo(fetchFn, token, folder, email, { role = "write", name = "", tell = true } = {}) {
  const url = `${itemUrl(folder)}/invite`;
  const body = {
    recipients: [{ email }], roles: [role], requireSignIn: true, sendInvitation: tell,
    message: "This lets the Doctor Visits app on your phone share one list. To join, use the invitation in the text message.",
  };
  let made;
  try {
    made = await (await call(fetchFn, token, url, { method: "POST", headers: JSON_TYPE, body: JSON.stringify(body) })).json();
  } catch (e) {
    if (e.status >= 400 && e.status < 500) throw new Error("OneDrive could not invite that email. Check that it is the one for their Microsoft account.");
    throw e;
  }
  const links = (made.value || []).map((p) => p.link?.webUrl);
  return `#/join/${toCode({ d: folder.driveId, i: folder.itemId, u: [...links, folder.url].filter((x) => findLink(x || "")), ...(role === "read" && { r: "read" }), ...(name && { n: encodeURIComponent(name) }) })}`;
}

/** Opens the folder of an invitation. The permission usually works at once; if not, opening its link accepts it. */
export async function joinInvited(fetchFn, token, { d, i, u }) {
  try {
    const item = await (await call(fetchFn, token, `${GRAPH}/drives/${encodeURIComponent(d)}/items/${encodeURIComponent(i)}`)).json();
    if (item.folder) return asFolder({ ...item, parentReference: { driveId: d } }, false);
  } catch (e) { if (![400, 403, 404].includes(e.status)) throw e; }
  for (const link of u) {
    try { return await joinFolder(fetchFn, token, link); } catch { /* try the next one */ }
  }
  throw new Error("The list could not be opened. Check that you signed in with the email that was invited. If so, open the email from OneDrive once, then try again.");
}

/** Opens a folder someone else shared. */
export async function joinFolder(fetchFn, token, link) {
  let item;
  try {
    item = await (await call(fetchFn, token, `${GRAPH}/shares/${shareId(link)}/driveItem`, { headers: { Prefer: "redeemSharingLink" } })).json();
  } catch (e) {
    if ([400, 403, 404].includes(e.status)) throw new Error("That link could not be opened. Check that the folder was shared with this OneDrive account and allows editing.");
    throw e;
  }
  if (!item.folder) throw new Error("That link is for a file. Share the Doctor Visits folder itself.");
  return asFolder(item, false);
}

/** One round: read every device's copy, merge, then write ours if it is out of date. With `look`, this phone may only read. */
export async function syncOnce(store, files, seen = new Map(), look = false) {
  const mine = `visits-${store.deviceId()}.json`;
  const listed = (await files.list()).filter((f) => isOurs(f.name));
  let saved = null;
  const texts = await Promise.all(listed.map((f) => {
    const last = seen.get(f.name);
    return f.tag && last?.tag === f.tag ? last.text : files.read(f);
  }));
  for (const [i, f] of listed.entries()) {
    const text = texts[i];
    if (f.tag && seen.get(f.name)?.tag === f.tag && f.name !== mine) continue; // already taken in
    if (f.name === mine) saved = text;
    try { store.merge(parseExport(text)); } catch (e) { if (f.name !== mine && !/not a Doctor/.test(e.message)) throw e; }
    seen.set(f.name, { tag: f.tag, text });
  }
  const now = exportText(store);
  if (now !== saved && !look) seen.set(mine, { tag: (await files.write(mine, now))?.tag, text: now });
}

// ---- sign-in (browser only) ----

/** Microsoft ends a web app's sign-in after about a day, under several error names. Anything but a connection problem means sign in. */
export const needsSignIn = (e) => !/network|connect|request_failed|resolution|openid_config|timed?_?out/i.test(`${e?.errorCode || e?.message}`);

/** What to show when a sign-in fails: Microsoft's own reason, so it can be acted on. */
export function signInProblem(e) {
  if (!e.errorCode) return e.message;
  // A work account answers 9002326, a personal one 70002: Microsoft expects a secret from an address listed under Web.
  if (/AADSTS9002326|\b70002\b/.test(e.message)) return "Sign-in did not finish. In the Microsoft app registration, the address of this app must be listed under Single-page application, not Web.";
  const reason = `${e.errorMessage || e.message}`.split(/ (?:Trace ID|Correlation ID|Timestamp):| - \[/)[0].trim().slice(0, 300);
  return `Sign-in did not finish. Reason: ${reason} (${e.errorCode})`;
}

// An iPhone can forget sessionStorage while the sign-in page is open, and the sign-in cannot be finished without what was in it.
function keepSignIn() {
  const kept = Object.entries(sessionStorage).filter(([k]) => k.startsWith("msal.") || k === RETURN);
  localStorage.setItem(HANDOFF, JSON.stringify(kept));
}
function restoreSignIn() {
  const kept = saved(HANDOFF);
  localStorage.removeItem(HANDOFF);
  for (const [k, v] of kept || []) sessionStorage.setItem(k, v); // these are the newest: what a phone still has can be from the sign-in before
  return !!kept;
}

const loaded = {};
const loadScript = (src) => (loaded[src] ??= new Promise((ok, fail) => {
  const s = Object.assign(document.createElement("script"), { src, async: true, onload: ok });
  s.onerror = () => { delete loaded[src]; fail(new Error("Could not reach the sign-in page. Check the internet connection.")); };
  document.head.append(s);
}));

/** Your own folders need less permission than ones somebody else shared, and looking needs less than changing. */
export function scopesFor(folders) {
  const shared = folders.filter((f) => f && !f.mine);
  if (shared.some((f) => f.role !== "read")) return ["Files.ReadWrite.All"];
  return shared.length ? ["Files.ReadWrite", "Files.Read.All"] : ["Files.ReadWrite"];
}
const saved = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
/**
 * Microsoft's library locks the sign-in it saves with a key in a cookie that ends when the app is closed. An iPhone closes
 * apps by itself, so each time the sign-in was lost within hours. Keeping the key makes it last as long as Microsoft allows.
 */
const keyCookie = () => document.cookie.split("; ").find((c) => c.startsWith(`${KEY_COOKIE}=`))?.slice(KEY_COOKIE.length + 1);
function restoreKey() {
  const key = localStorage.getItem(KEY_KEPT);
  if (key && !keyCookie()) document.cookie = `${KEY_COOKIE}=${key};path=/;SameSite=None;Secure`;
}
function keepKey() {
  const key = keyCookie();
  if (key) localStorage.setItem(KEY_KEPT, key);
}

let msal;
async function msApp() {
  if (!msal) {
    await loadScript("vendor/msal-browser.min.js");
    const app = new window.msal.PublicClientApplication({
      auth: {
        clientId: CONFIG.microsoftClientId, authority: "https://login.microsoftonline.com/common",
        redirectUri: `${location.origin}/`, navigateToLoginRequestUrl: false,
      },
      cache: { cacheLocation: "localStorage" },
    });
    restoreKey();
    await app.initialize();
    keepKey();
    msal = app;
  }
  return msal;
}
async function msToken(scopes) {
  const app = await msApp();
  const account = app.getAllAccounts()[0];
  if (!account) throw authError();
  try {
    // No hidden iframe: iPhones block it, so it would only add a long wait before the same answer.
    const cacheLookupPolicy = window.msal.CacheLookupPolicy.AccessTokenAndRefreshToken;
    const { accessToken } = await app.acquireTokenSilent({ scopes, account, cacheLookupPolicy });
    localStorage.setItem(ACCOUNT, account.username);
    return accessToken;
  } catch (e) { throw needsSignIn(e) ? authError() : e; }
}

const LEFT = "dr.leftLists"; // lists this person took off this phone on purpose, so that they don't come back by themselves
const NOTED = "dr.noted"; // what this person's own note of their lists said last time
const NAME = "dr.name", PHONE = "dr.phone";

/**
 * lists: every list on this device (lists.js). net and token are there for tests.
 */
export function createCloud(lists, onStatus, { net = (...a) => fetch(...a), token: getToken = msToken } = {}) {
  let status = "", busy = null, again = false, timer, noteRead = false;
  const seen = new Map(); // for each list, what each shared file held last time, so that only changed ones are fetched
  const trouble = new Map(); // lists that could not be opened: id to "noaccess", "look" or "newer"
  const set = (s) => { status = s; onStatus(); };
  const shared = () => lists.lists().filter((l) => l.folder);
  const folder = (id = "") => lists.lists().find((l) => l.id === id)?.folder || null;
  const scopes = (more = []) => scopesFor([...shared().map((l) => ({ ...l.folder, role: l.role })), ...more]);
  const token = (more) => getToken(scopes(more));
  const filesIn = (f) => oneDriveFiles(net, () => token(), f);
  const keep = (key, value) => localStorage.setItem(key, JSON.stringify(value));

  const noteOf = (l) => ({ ...l.folder, role: l.role, name: l.name, main: !l.id });
  /** Brings this phone and this person's own note of their lists up to date with each other. */
  async function note() {
    const me = { name: localStorage.getItem(NAME) || "", phone: localStorage.getItem(PHONE) || "" };
    const here = mergeMyLists(shared().map(noteOf), []).lists;
    if (noteRead && JSON.stringify({ me, lists: here }) === localStorage.getItem(NOTED)) return;
    const t = await token();
    const noted = await readMyLists(net, t);
    const merged = mergeMyLists(here, noted.lists, saved(LEFT) || []);
    for (const l of merged.add) adopt(l);
    for (const [key, value] of [[NAME, noted.me.name], [PHONE, noted.me.phone]]) if (value && !localStorage.getItem(key)) localStorage.setItem(key, String(value));
    const next = { me: { name: me.name || noted.me.name || "", phone: me.phone || noted.me.phone || "" }, lists: merged.lists };
    if (JSON.stringify(next) !== JSON.stringify({ me: { name: noted.me.name || "", phone: noted.me.phone || "" }, lists: noted.lists })) await writeMyLists(net, t, next);
    localStorage.setItem(NOTED, JSON.stringify(next));
    noteRead = true;
  }
  /** Adds a list to this phone. The family's own takes the first place if that is free. */
  function adopt({ driveId, itemId, url, mine, role = "write", name = "", main }) {
    const f = { driveId, itemId, url, mine: !!mine, role };
    const known = shared().find((l) => sameFolder(l.folder, f));
    if (known) { if (known.role !== role) lists.setRole(known.id, role); return known.id; }
    if (main && !folder("")) { lists.setFolder("", f); return ""; }
    return lists.addList({ folder: f, name, role });
  }

  /** Everyone who may change the family's list, by email. A list made for one person is opened to them too. */
  function member() {
    const main = lists.open("");
    const email = localStorage.getItem(ACCOUNT);
    if (!email || !folder("") || lists.lists()[0].role === "read") return;
    const r = { id: `member-${slug(email)}`, kind: "member", email, name: localStorage.getItem(NAME) || "" };
    const now = main.get(r.id);
    if (now?.email !== r.email || now?.name !== r.name) main.put(r);
  }

  async function syncList(l) {
    if (!seen.has(l.id)) seen.set(l.id, new Map());
    const f = filesIn(l.folder), s = lists.open(l.id), had = seen.get(l.id);
    try {
      await syncOnce(s, f, had, l.role === "read");
      trouble.delete(l.id);
    } catch (e) {
      if (e.auth || !navigator.onLine) throw e;
      if (e.newer) { trouble.set(l.id, "newer"); return; }
      if (e.status === 403 && l.role !== "read") {
        // It may open but take no changes, when this person may only look.
        try { await f.list(); trouble.set(l.id, "look"); } catch { trouble.set(l.id, "noaccess"); }
        return;
      }
      if (![403, 404].includes(e.status)) throw e;
      trouble.set(l.id, "noaccess");
    }
  }
  async function run() {
    set("saving");
    try {
      do {
        again = false;
        for (const l of shared()) await syncList(l); // one after the other, so that a slow phone is not asked for everything at once
        if (!shared().length) break;
        try { member(); await note(); } catch (e) { if (e.auth) throw e; /* the next round tries again */ }
        await openOffered();
        if (shared().some((l) => !seen.has(l.id))) again = true;
      } while (again);
      set(trouble.get("") === "noaccess" ? "noaccess" : trouble.size ? "partly" : "saved");
    } catch (e) {
      set(e.auth ? "signin" : !navigator.onLine ? "offline" : "error");
    }
  }
  const sync = () => {
    if (!shared().length) return Promise.resolve();
    if (busy) { again = true; return busy; }
    return (busy = run().finally(() => { busy = null; }));
  };

  /** Lists the family made for one person that this phone doesn't have yet: [{ id, name, invite }]. */
  const offered = () => Object.values(lists.open("").all()).filter((r) => r.kind === "list" && !r.deleted && r.invite
    && !(saved(LEFT) || []).includes(listIdOf({ itemId: r.invite.i })) && !shared().some((l) => sameFolder(l.folder, { itemId: r.invite.i })));
  const tried = new Set();
  /** Opens them without asking when this phone already has all the permission that takes. */
  async function openOffered() {
    if (!scopes().includes("Files.ReadWrite.All")) return;
    for (const r of offered()) {
      if (tried.has(r.id)) continue;
      tried.add(r.id);
      try { adopt({ ...(await joinInvited(net, await token(), r.invite)), name: r.name }); } catch (e) { if (e.auth) throw e; }
    }
  }

  const signInRedirect = async (folders, options, returnTo) => {
    sessionStorage.setItem(RETURN, returnTo);
    await (await msApp()).loginRedirect({ scopes: scopes(folders), onRedirectNavigate: keepSignIn, ...options });
  };
  const hint = () => { const loginHint = localStorage.getItem(ACCOUNT); return loginHint ? { loginHint } : { prompt: "select_account" }; };
  if (typeof document !== "undefined") setInterval(() => { if (!document.hidden && status !== "signin") sync(); }, POLL_MS);
  lists.onChange((local) => { if (local && shared().length) { clearTimeout(timer); timer = setTimeout(sync, 1500); } });

  /** What to do with a new sign-in: { link }, { invite }, { offered }, or {} for finding this person's lists. */
  async function begin(pending, t) {
    const noted = await readMyLists(net, t);
    for (const l of mergeMyLists(shared().map(noteOf), noted.lists, saved(LEFT) || []).add) adopt(l);
    for (const [key, value] of [[NAME, noted.me.name], [PHONE, noted.me.phone]]) if (value && !localStorage.getItem(key)) localStorage.setItem(key, String(value));
    if (pending.invite) {
      const { r, n } = pending.invite;
      const f = await joinInvited(net, t, pending.invite);
      keep(LEFT, (saved(LEFT) || []).filter((id) => id !== listIdOf(f)));
      adopt({ ...f, role: r === "read" ? "read" : "write", name: n || "", main: !n && !lists.mainInUse() });
      return f;
    }
    if (pending.link) { const f = await joinFolder(net, t, pending.link); adopt({ ...f, main: !lists.mainInUse() }); return f; }
    if (folder("") || (shared().length && !lists.mainInUse())) return { mine: true };
    const { isNew, ...f } = await startFolder(net, t);
    // A list that starts with nothing has no bus until someone chooses one.
    if (isNew && lists.isEmpty()) lists.open("").saveSettings({ scheduleId: "none" });
    adopt({ ...f, main: true });
    return f;
  }

  return {
    folder, sync, begin, offered,
    /** The files of the list that something is in, or null when it isn't shared or can't be changed. */
    files: (id) => { const l = lists.lists().find((x) => x.id === lists.listOf(id)); return l?.folder && l.role !== "read" ? filesIn(l.folder) : null; },
    sameFiles: (a, b) => lists.listOf(a) === lists.listOf(b),
    shared: () => shared().length > 0,
    trouble: (id) => trouble.get(id) || "",
    account: () => localStorage.getItem(ACCOUNT) || "",
    status: () => status,
    available: () => !!CONFIG.microsoftClientId,
    /** Finishes a sign-in if this page load is the return from one. Resolves to a message to show, or "". */
    async finishSignIn() {
      if (!CONFIG.microsoftClientId || !/[#&](code|error)=/.test(location.hash)) return "";
      let message = "";
      const pending = saved(PENDING);
      const kept = restoreSignIn();
      try {
        const r = await (await msApp()).handleRedirectPromise();
        if (!r?.account) throw new Error(`Sign-in did not finish. Please try again. (${kept ? "no answer" : "not started here"})`);
        localStorage.setItem(ACCOUNT, r.account.username);
        if (pending) await begin(pending, r.accessToken);
      } catch (e) {
        if (!pending) status = "signin";
        message = signInProblem(e);
        if (pending && !shared().length && sessionStorage.getItem(RETURN) === "#/") sessionStorage.setItem(RETURN, "#/join");
      }
      localStorage.removeItem(PENDING);
      history.replaceState(null, "", sessionStorage.getItem(RETURN) || "#/settings");
      return message;
    },
    /**
     * Syncs when the app is opened or returned to. If the daily sign-in ran out, goes straight back to the same account,
     * usually with nothing to type. `busy` says whether someone is in the middle of something here.
     */
    async open(busy) {
      await sync();
      if (!shared().length || status !== "signin" || document.hidden || busy() || Date.now() - (localStorage.getItem(AUTO) || 0) < AUTO_MS) return;
      const loginHint = localStorage.getItem(ACCOUNT) || (await msApp()).getAllAccounts()[0]?.username;
      if (!loginHint) return;
      localStorage.setItem(AUTO, Date.now());
      await signInRedirect([], { loginHint }, location.hash || "#/");
    },
    /** Leaves for the sign-in page. With text, joins the folder whose link is in it; without, finds this person's lists or starts one. */
    async connect(text, returnTo = "#/") {
      const invite = text === undefined ? null : findInvite(text);
      const link = text === undefined || invite ? "" : findLink(text);
      if (text !== undefined && !link && !invite) throw new Error("There is no invitation in that. Copy the whole text message you were sent.");
      keep(PENDING, invite ? { invite } : link ? { link } : {});
      const joining = invite ? [{ mine: false, role: invite.r || "write" }] : link ? [{ mine: false }] : [];
      await signInRedirect(joining, shared().length ? hint() : { prompt: "select_account" }, invite && lists.isEmpty() ? text.match(/#\/join\/[\w-]+/)[0] : returnTo);
    },
    /** Opens a list the family made for one person. It takes one more permission from Microsoft. */
    async openOffer(r) {
      keep(PENDING, { invite: { ...r.invite, n: r.name } });
      await signInRedirect([{ mine: false }], hint(), "#/");
    },
    /** Gives someone access to a list. Resolves to the address that opens the invitation. */
    async invite(id, email, role) {
      const l = lists.lists().find((x) => x.id === id);
      return `${location.origin}/${await inviteTo(net, await token(), l.folder, email, { role, name: l.name })}`;
    },
    access: async (id) => accessTo(net, await token(), folder(id)),
    endAccess: async (id, permission) => { await endAccess(net, await token(), folder(id), permission); },
    /**
     * Gives one person a list of their own. Everyone who may change the family's list may change this one too, and their phones
     * find it through a record in the family's list. Resolves to { id, missed: [emails that could not be added] }.
     */
    async separate(name) {
      const t = await token();
      const f = await startPersonFolder(net, t, name);
      const id = lists.addList({ folder: f, name, role: "write" });
      lists.movePerson(name, id);
      await syncOnce(lists.open(id), filesIn(f), new Map()); // their visits are safe there before anything else
      const main = lists.open("");
      const emails = new Set(Object.values(main.all()).filter((r) => r.kind === "member" && !r.deleted).map((r) => r.email));
      if (folder("")?.mine) try { for (const p of await accessTo(net, t, folder(""))) if (p.role === "write" && p.email) emails.add(p.email); } catch { /* the members' own records are enough */ }
      const me = (localStorage.getItem(ACCOUNT) || "").toLowerCase();
      const missed = [], links = [];
      for (const email of new Map([...emails].map((e) => [e.toLowerCase(), e])).values()) {
        if (email.toLowerCase() === me) continue;
        try { links.push(...findInvite(await inviteTo(net, t, f, email, { tell: false })).u); } catch { missed.push(email); }
      }
      if (folder("") && lists.lists()[0].role !== "read") main.put({ id: `list-${id}`, kind: "list", name, invite: { d: f.driveId, i: f.itemId, u: [...new Set(links)] } });
      sync();
      return { id, missed };
    },
    /** Takes a list off all of this person's phones. Everyone else keeps it. */
    async leave(id) {
      const f = folder(id);
      if (f) keep(LEFT, [...new Set([...(saved(LEFT) || []), listIdOf(f)])]);
      lists.dropList(id);
      seen.delete(id);
      trouble.delete(id);
      try { await note(); } catch { /* the next round tries again */ }
    },
    /** Deletes a list for everyone. OneDrive keeps it in the owner's recycle bin for a while. */
    async deleteList(id) {
      await deleteFolder(net, await token(), folder(id));
      if (id && lists.open("").get(`list-${id}`)) lists.open("").remove(`list-${id}`);
      await this.leave(id);
    },
    signInAgain: (returnTo = "#/settings") => signInRedirect([], hint(), returnTo),
    /** Stops sharing on this device. The folders and everything on this device stay. */
    async disconnect() {
      lists.setFolder("", null);
      for (const l of lists.lists()) if (l.id) { if (l.role === "read") lists.dropList(l.id); else lists.setFolder(l.id, null); }
      seen.clear();
      clearTimeout(timer);
      try { await (await msApp()).clearCache(); } catch { /* already gone */ }
      for (const key of [ACCOUNT, AUTO, KEY_KEPT, NOTED, LEFT]) localStorage.removeItem(key);
      set("");
    },
  };
}
