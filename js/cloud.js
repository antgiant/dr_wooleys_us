/**
 * Optional storage in a OneDrive or Google Drive account. Nothing goes to any other server.
 * Two people share one list by signing in to the same account on both phones.
 *
 * Every device writes one file of its own (visits-<device>.json) and reads everyone else's, then merges them
 * record by record. Two devices can never overwrite each other's file.
 */
import { CONFIG } from "./config.js";
import { exportText, parseExport } from "./store.js";

const CHOICE = "dr.cloud"; // "microsoft" | "google" | absent
const HINT = "dr.googleHint";
const AUTO = "dr.autoSignIn"; // set for this launch once an automatic sign-in was tried, so a failure cannot loop
const RETURN = "dr.returnTo";
const POLL_MS = 60e3;
const GRAPH = "https://graph.microsoft.com/v1.0/me/drive/special/approot";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "Doctor Visits";
const isOurs = (name) => /^visits-[a-z0-9]+\.json$/.test(name);

export const authError = () => Object.assign(new Error("Please sign in again."), { auth: true });

async function call(fetchFn, token, url, init = {}) {
  const res = await fetchFn(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw authError();
  if (!res.ok) throw Object.assign(new Error(`Storage answered ${res.status}.`), { status: res.status });
  return res;
}

export function oneDriveFiles(fetchFn, getToken) {
  return {
    async list() {
      const out = [];
      let url = `${GRAPH}/children?$select=id,name&$top=200`;
      while (url) {
        const page = await (await call(fetchFn, await getToken(), url)).json();
        out.push(...page.value.map((f) => ({ id: f.name, name: f.name })));
        url = page["@odata.nextLink"];
      }
      return out;
    },
    read: async (f) => (await call(fetchFn, await getToken(), `${GRAPH}:/${encodeURIComponent(f.name)}:/content`)).text(),
    write: async (name, text) => {
      await call(fetchFn, await getToken(), `${GRAPH}:/${encodeURIComponent(name)}:/content`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: text,
      });
    },
  };
}

export function googleFiles(fetchFn, getToken) {
  const json = { "Content-Type": "application/json" };
  const search = async (q) => {
    const files = [];
    let page = "";
    do {
      const url = `${DRIVE}?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name)&pageSize=200${page && `&pageToken=${encodeURIComponent(page)}`}`;
      const r = await (await call(fetchFn, await getToken(), url)).json();
      files.push(...r.files);
      page = r.nextPageToken || "";
    } while (page);
    return files;
  };
  return {
    // drive.file only shows files this app made, so no folder filter is needed.
    list: () => search("mimeType='application/json' and trashed=false"),
    read: async (f) => (await call(fetchFn, await getToken(), `${DRIVE}/${f.id}?alt=media`)).text(),
    async write(name, text, known) {
      let id = known?.find((f) => f.name === name)?.id;
      if (!id) {
        const type = "application/vnd.google-apps.folder";
        const [found] = await search(`name='${FOLDER}' and mimeType='${type}' and trashed=false`);
        const make = async (body) => (await (await call(fetchFn, await getToken(), `${DRIVE}?fields=id`, { method: "POST", headers: json, body: JSON.stringify(body) })).json()).id;
        const parent = found?.id || (await make({ name: FOLDER, mimeType: type }));
        id = await make({ name, mimeType: "application/json", parents: [parent] });
      }
      await call(fetchFn, await getToken(), `${UPLOAD}/${id}?uploadType=media`, { method: "PATCH", headers: json, body: text });
    },
  };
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

const loaded = {};
const loadScript = (src) => (loaded[src] ??= new Promise((ok, fail) => {
  const s = Object.assign(document.createElement("script"), { src, async: true, onload: ok });
  s.onerror = () => { delete loaded[src]; fail(new Error("Could not reach the sign-in page. Check the internet connection.")); };
  document.head.append(s);
}));

const MS_SCOPES = ["Files.ReadWrite.AppFolder"];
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
async function msToken() {
  const app = await msApp();
  const account = app.getAllAccounts()[0];
  if (!account) throw authError();
  try {
    // No hidden iframe: iPhones block it, so it would only add a long wait before the same answer.
    const cacheLookupPolicy = window.msal.CacheLookupPolicy.AccessTokenAndRefreshToken;
    return (await app.acquireTokenSilent({ scopes: MS_SCOPES, account, cacheLookupPolicy })).accessToken;
  } catch (e) { throw needsSignIn(e) ? authError() : e; }
}

let google = null; // { token, until }
async function googleSignIn(prompt) {
  await loadScript("https://accounts.google.com/gsi/client");
  google = await new Promise((ok, fail) => {
    window.google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.googleClientId, scope: "https://www.googleapis.com/auth/drive.file",
      callback: (r) => (r.access_token ? ok({ token: r.access_token, until: Date.now() + (r.expires_in - 60) * 1000 }) : fail(authError())),
      error_callback: () => fail(authError()),
    }).requestAccessToken({ prompt });
  });
  localStorage.setItem(HINT, "1");
}
async function googleToken() {
  if (!google || Date.now() > google.until) throw authError(); // a new one needs a tap: browsers block the popup otherwise
  return google.token;
}

export function createCloud(store, onStatus) {
  let status = "", busy = null, again = false, timer;
  const set = (s) => { status = s; onStatus(); };
  const choice = () => localStorage.getItem(CHOICE);
  const files = () => (choice() === "google" ? googleFiles(fetch.bind(window), googleToken) : oneDriveFiles(fetch.bind(window), msToken));

  async function run() {
    set("saving");
    try {
      do { again = false; await syncOnce(store, files()); } while (again);
      set("saved");
    } catch (e) {
      set(e.auth ? "signin" : navigator.onLine ? "error" : "offline");
    }
  }
  const sync = () => {
    if (!choice()) return Promise.resolve();
    if (busy) { again = true; return busy; }
    return (busy = run().finally(() => { busy = null; }));
  };
  const signInRedirect = async (options) => {
    sessionStorage.setItem(RETURN, options.loginHint ? location.hash || "#/" : "#/settings");
    await (await msApp()).loginRedirect({ scopes: MS_SCOPES, ...options });
  };
  setInterval(() => { if (!document.hidden && choice() && status !== "signin") sync(); }, POLL_MS);
  store.onChange((local) => { if (local && choice()) { clearTimeout(timer); timer = setTimeout(sync, 1500); } });

  return {
    choice, sync,
    status: () => status,
    offered: () => [CONFIG.microsoftClientId && "microsoft", CONFIG.googleClientId && "google"].filter(Boolean),
    /** Finishes a Microsoft sign-in if this page load is the return from one. */
    async finishSignIn() {
      if (!CONFIG.microsoftClientId || !/[#&](code|error)=/.test(location.hash)) return;
      try {
        const r = await (await msApp()).handleRedirectPromise();
        if (r?.account) { localStorage.setItem(CHOICE, "microsoft"); sessionStorage.removeItem(AUTO); }
      } catch { status = "signin"; }
      history.replaceState(null, "", sessionStorage.getItem(RETURN) || "#/settings");
    },
    /** First sync after opening. If the daily sign-in ran out, goes straight back to the same account, once, usually with nothing to type. */
    async start() {
      await sync();
      if (choice() !== "microsoft" || status !== "signin" || sessionStorage.getItem(AUTO)) return;
      const loginHint = (await msApp()).getAllAccounts()[0]?.username;
      if (!loginHint || /^#\/(doctor\/|schedule)/.test(location.hash)) return; // never leave a page someone is filling in
      sessionStorage.setItem(AUTO, "1");
      await signInRedirect({ loginHint });
    },
    /** Must be called straight from a tap. */
    async connect(which) {
      if (which === "microsoft") {
        await signInRedirect({ prompt: "select_account" });
        return;
      }
      await googleSignIn(localStorage.getItem(HINT) ? "" : "consent");
      localStorage.setItem(CHOICE, "google");
      await sync();
    },
    async disconnect() {
      const was = choice();
      localStorage.removeItem(CHOICE);
      localStorage.removeItem(HINT);
      clearTimeout(timer);
      google = null;
      if (was === "microsoft") { try { await (await msApp()).clearCache(); } catch { /* already gone */ } }
      set("");
    },
  };
}
