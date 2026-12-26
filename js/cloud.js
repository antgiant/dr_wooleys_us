/**
 * Optional sharing through a OneDrive folder. Nothing goes to any other server.
 *
 * One person starts the list, which makes a "Doctor Visits" folder in their OneDrive, and shares that folder.
 * The other person signs in to their own OneDrive and pastes the folder's sharing link.
 *
 * Every device writes one file of its own (visits-<device>.json) and reads everyone else's, then merges them
 * record by record. Two devices can never overwrite each other's file.
 */
import { CONFIG } from "./config.js";
import { exportText, parseExport } from "./store.js";

const FOLDER_KEY = "dr.folder"; // { driveId, itemId, url, mine }: the folder this device shares through
const PENDING = "dr.pending"; // what to do once a sign-in finishes: { link } to join a folder, {} to start one
const AUTO = "dr.autoSignIn"; // set for this launch once an automatic sign-in was tried, so a failure cannot loop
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
      let url = `${base}/children?$select=id,name,lastModifiedDateTime&$top=200`;
      while (url) {
        const page = await (await call(fetchFn, await getToken(), url)).json();
        out.push(...page.value.map((f) => ({ name: f.name, modified: Date.parse(f.lastModifiedDateTime) })));
        url = page["@odata.nextLink"];
      }
      return out;
    },
    read: async (f) => (await call(fetchFn, await getToken(), content(f.name))).text(),
    async write(name, text) {
      const item = await (await call(fetchFn, await getToken(), content(name), { method: "PUT", headers: JSON_TYPE, body: text })).json();
      return { modified: Date.parse(item.lastModifiedDateTime) };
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
export async function syncOnce(store, files) {
  const mine = `visits-${store.deviceId()}.json`;
  const listed = (await files.list()).filter((f) => isOurs(f.name));
  let saved = null;
  for (const f of listed) {
    const text = await files.read(f);
    if (f.name === mine) saved = text;
    try { store.merge(parseExport(text)); } catch (e) { if (f.name !== mine && !/not a Doctor/.test(e.message)) throw e; }
  }
  const now = exportText(store);
  if (now !== saved) await files.write(mine, now, listed);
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
  for (const [k, v] of kept || []) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v);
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
    await app.initialize();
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
    return (await app.acquireTokenSilent({ scopes: scopesFor(mine), account, cacheLookupPolicy })).accessToken;
  } catch (e) { throw needsSignIn(e) ? authError() : e; }
}

export function createCloud(store, onStatus) {
  let status = "", busy = null, again = false, timer;
  const set = (s) => { status = s; onStatus(); };
  const folder = () => saved(FOLDER_KEY);
  const net = (...a) => fetch(...a);

  const files = () => { const f = folder(); return f && oneDriveFiles(net, () => msToken(f.mine), f); };

  async function run() {
    set("saving");
    try {
      do { again = false; await syncOnce(store, files()); } while (again);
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
        sessionStorage.removeItem(AUTO);
        if (pending) {
          const f = pending.link ? await joinFolder(net, r.accessToken, pending.link) : await startFolder(net, r.accessToken);
          localStorage.setItem(FOLDER_KEY, JSON.stringify(f));
        }
      } catch (e) {
        if (!pending) status = "signin";
        message = signInProblem(e);
      }
      localStorage.removeItem(PENDING);
      history.replaceState(null, "", sessionStorage.getItem(RETURN) || "#/settings");
      return message;
    },
    /** First sync after opening. If the daily sign-in ran out, goes straight back to the same account, once, usually with nothing to type. */
    async start() {
      await sync();
      if (!folder() || status !== "signin" || sessionStorage.getItem(AUTO)) return;
      const loginHint = (await msApp()).getAllAccounts()[0]?.username;
      if (!loginHint || /^#\/(doctor\/|schedule)/.test(location.hash)) return; // never leave a page someone is filling in
      sessionStorage.setItem(AUTO, "1");
      await signInRedirect(folder().mine, { loginHint }, location.hash || "#/");
    },
    /** Leaves for the sign-in page. With text, joins the folder whose link is in it; without, starts a new list. */
    async connect(text) {
      const link = text === undefined ? "" : findLink(text);
      if (text !== undefined && !link) throw new Error("Paste the link from OneDrive. It starts with https://1drv.ms or https://onedrive.live.com.");
      localStorage.setItem(PENDING, JSON.stringify(link ? { link } : {}));
      await signInRedirect(!link, { prompt: "select_account" }, "#/settings");
    },
    signInAgain: () => signInRedirect(folder().mine, { prompt: "select_account" }, "#/settings"),
    /** Stops sharing on this device. The folder and everything on this device stay. */
    async disconnect() {
      localStorage.removeItem(FOLDER_KEY);
      clearTimeout(timer);
      try { await (await msApp()).clearCache(); } catch { /* already gone */ }
      set("");
    },
  };
}
