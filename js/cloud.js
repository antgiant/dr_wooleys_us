/**
 * Optional sharing through a OneDrive folder. Nothing goes to any other server.
 *
 * One person starts the list, which makes a "Doctor Visits" folder in their OneDrive, and invites the other by the email of
 * their Microsoft account. The invitation says where the folder is and is of no use to anyone else. The other person signs in
 * to their own OneDrive with it, or with a sharing link copied from OneDrive. Microsoft no longer lets an app list the
 * folders shared with a personal account, so there is nothing to pick from.
 *
 * Every device writes one file of its own (visits-<device>.json) and reads everyone else's, then merges them
 * record by record. Two devices can never overwrite each other's file.
 */
import { CONFIG } from "./config.js";
import { exportText, parseExport } from "./store.js";

const FOLDER_KEY = "dr.folder"; // { driveId, itemId, url, mine }: the folder this device shares through
const PENDING = "dr.pending"; // what to do once a sign-in finishes: { link } or { invite } to join a folder, {} to start one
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

const asFolder = (item, mine) => ({ driveId: item.parentReference.driveId, itemId: item.id, url: item.webUrl, mine });

/** Finds this person's own Doctor Visits folder, or makes it. */
export async function startFolder(fetchFn, token) {
  try {
    return asFolder(await (await call(fetchFn, token, `${GRAPH}/me/drive/root:/${encodeURIComponent(FOLDER)}`)).json(), true);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  const made = await call(fetchFn, token, `${GRAPH}/me/drive/root/children`, {
    method: "POST", headers: JSON_TYPE, body: JSON.stringify({ name: FOLDER, folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
  });
  return asFolder(await made.json(), true);
}

export const shareId = (link) =>
  `u!${btoa(String.fromCharCode(...new TextEncoder().encode(link))).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-")}`;
/** The OneDrive link in a pasted message, or "". */
export const findLink = (text) => text.match(/https:\/\/(?:1drv\.ms|onedrive\.live\.com|[\w-]+\.sharepoint\.com)\/\S+/i)?.[0] || "";

const toCode = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");
/** The invitation in a pasted message or an address of this app: { d: driveId, i: itemId, u: [links] }, or null. */
export function findInvite(text) {
  try {
    const o = JSON.parse(atob(text.match(/#\/join\/([\w-]+)/)[1].replace(/_/g, "/").replace(/-/g, "+")));
    return typeof o.d === "string" && typeof o.i === "string" && Array.isArray(o.u) ? o : null;
  } catch { return null; }
}

/** Lets one person, by the email of their Microsoft account, edit the folder. Returns the end of the address for them to open. */
export async function inviteTo(fetchFn, token, folder, email) {
  const url = `${GRAPH}/drives/${encodeURIComponent(folder.driveId)}/items/${encodeURIComponent(folder.itemId)}/invite`;
  const body = {
    recipients: [{ email }], roles: ["write"], requireSignIn: true, sendInvitation: true,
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
  return `#/join/${toCode({ d: folder.driveId, i: folder.itemId, u: [...links, folder.url].filter((x) => findLink(x || "")) })}`;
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

/** One round: read every device's copy, merge, then write ours if it is out of date. */
export async function syncOnce(store, files, seen = new Map()) {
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
  if (now !== saved) seen.set(mine, { tag: (await files.write(mine, now))?.tag, text: now });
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

/** Your own folder needs less permission than one somebody else shared. */
const scopesFor = (mine) => [mine ? "Files.ReadWrite" : "Files.ReadWrite.All"];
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
async function msToken(mine) {
  const app = await msApp();
  const account = app.getAllAccounts()[0];
  if (!account) throw authError();
  try {
    // No hidden iframe: iPhones block it, so it would only add a long wait before the same answer.
    const cacheLookupPolicy = window.msal.CacheLookupPolicy.AccessTokenAndRefreshToken;
    const { accessToken } = await app.acquireTokenSilent({ scopes: scopesFor(mine), account, cacheLookupPolicy });
    localStorage.setItem(ACCOUNT, account.username);
    return accessToken;
  } catch (e) { throw needsSignIn(e) ? authError() : e; }
}

export function createCloud(store, onStatus) {
  let status = "", busy = null, again = false, timer;
  const seen = new Map(); // what each shared file held last time, so that only changed ones are fetched
  const set = (s) => { status = s; onStatus(); };
  const folder = () => saved(FOLDER_KEY);
  const net = (...a) => fetch(...a);

  const files = () => { const f = folder(); return f && oneDriveFiles(net, () => msToken(f.mine), f); };

  async function run() {
    set("saving");
    try {
      do { again = false; await syncOnce(store, files(), seen); } while (again);
      set("saved");
    } catch (e) {
      set(e.auth ? "signin" : !navigator.onLine ? "offline" : [403, 404].includes(e.status) ? "noaccess" : "error");
    }
  }
  const sync = () => {
    if (!folder()) return Promise.resolve();
    if (busy) { again = true; return busy; }
    return (busy = run().finally(() => { busy = null; }));
  };
  const signInRedirect = async (mine, options, returnTo) => {
    sessionStorage.setItem(RETURN, returnTo);
    await (await msApp()).loginRedirect({ scopes: scopesFor(mine), onRedirectNavigate: keepSignIn, ...options });
  };
  setInterval(() => { if (!document.hidden && folder() && status !== "signin") sync(); }, POLL_MS);
  store.onChange((local) => { if (local && folder()) { clearTimeout(timer); timer = setTimeout(sync, 1500); } });

  return {
    folder, sync, files,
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
        if (pending) {
          const f = pending.invite ? await joinInvited(net, r.accessToken, pending.invite) : pending.link ? await joinFolder(net, r.accessToken, pending.link) : await startFolder(net, r.accessToken);
          localStorage.setItem(FOLDER_KEY, JSON.stringify(f));
          if (!f.mine) sessionStorage.setItem(RETURN, "#/");
        }
      } catch (e) {
        if (!pending) status = "signin";
        message = signInProblem(e);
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
      if (!folder() || status !== "signin" || document.hidden || busy() || Date.now() - (localStorage.getItem(AUTO) || 0) < AUTO_MS) return;
      const loginHint = localStorage.getItem(ACCOUNT) || (await msApp()).getAllAccounts()[0]?.username;
      if (!loginHint) return;
      localStorage.setItem(AUTO, Date.now());
      await signInRedirect(folder().mine, { loginHint }, location.hash || "#/");
    },
    /** Leaves for the sign-in page. With text, joins the folder whose link is in it; without, starts a new list. */
    async connect(text) {
      const invite = text === undefined ? null : findInvite(text);
      const link = text === undefined || invite ? "" : findLink(text);
      if (text !== undefined && !link && !invite) throw new Error("There is no invitation in that. Copy the whole text message you were sent.");
      localStorage.setItem(PENDING, JSON.stringify(invite ? { invite } : link ? { link } : {}));
      const joining = !!(invite || link);
      await signInRedirect(!joining, { prompt: "select_account" }, joining ? (invite ? text.match(/#\/join\/[\w-]+/)[0] : "#/join") : "#/settings");
    },
    /** Gives someone access to this person's folder. Resolves to the address that opens the invitation. */
    async invite(email) {
      const f = folder();
      return `${location.origin}/${await inviteTo(net, await msToken(f.mine), f, email)}`;
    },
    signInAgain(returnTo = "#/settings") {
      const loginHint = localStorage.getItem(ACCOUNT);
      return signInRedirect(folder().mine, loginHint ? { loginHint } : { prompt: "select_account" }, returnTo);
    },
    /** Stops sharing on this device. The folder and everything on this device stay. */
    async disconnect() {
      localStorage.removeItem(FOLDER_KEY);
      seen.clear();
      clearTimeout(timer);
      try { await (await msApp()).clearCache(); } catch { /* already gone */ }
      for (const key of [ACCOUNT, AUTO, KEY_KEPT]) localStorage.removeItem(key);
      set("");
    },
  };
}
