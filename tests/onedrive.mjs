/** A pretend OneDrive for tests. Like the real one, it decides by itself who may open or change each folder. A token is "email|scope scope". */
export function createOneDrive() {
  const items = new Map(); // id: { id, drive, name, folder, parent, text, tag, modified, access: Map(email: { id, role }) }
  let n = 0;
  const id = (p) => `${p}${++n}`;
  const answer = (status, body = {}) => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });
  const view = (i) => ({ id: i.id, name: i.name, webUrl: `https://onedrive.live.com/?id=${i.id}`, parentReference: { driveId: i.drive }, lastModifiedDateTime: new Date(i.modified).toISOString(), cTag: i.tag, ...(i.folder ? { folder: {} } : { file: {} }) });
  const child = (parent, name) => [...items.values()].find((i) => i.parent === parent && i.name.toLowerCase() === name.toLowerCase());
  const make = (drive, parent, name, folder) => { const i = { id: id(`${drive}!`), drive, parent, name, folder, modified: Date.now(), tag: id("t"), access: new Map() }; items.set(i.id, i); return i; };
  const write = (drive, parent, name, text) => { const i = child(parent, name) || make(drive, parent, name, false); i.text = text; i.modified = Date.now(); i.tag = id("t"); return i; };
  const ownerOf = (i) => i.drive.slice(2);
  const roleOf = (i, who) => { if (ownerOf(i) === who) return "owner"; for (let x = i; x; x = items.get(x.parent)) if (x.access.has(who)) return x.access.get(who).role; return ""; };
  const calls = [];
  function handle(method, url, token, body) {
    const [who, scope = ""] = token.split("|");
    const scopes = scope.split(" ");
    const mine = `D-${who}`;
    const path = decodeURIComponent(new URL(url).pathname.replace("/v1.0", ""));
    calls.push({ who, method, path });
    let m;
    if ((m = path.match(/^\/me\/drive\/root:\/(.+?)(:\/content)?$/))) {
      const parts = m[1].split("/");
      let at = mine;
      if (method === "PUT") { for (const p of parts.slice(0, -1)) at = (child(at, p) || make(mine, at, p, true)).id; return answer(200, view(write(mine, at, parts.at(-1), body))); }
      let i;
      for (const p of parts) { i = child(at, p); if (!i) return answer(404); at = i.id; }
      return m[2] ? answer(200, i.text) : answer(200, view(i));
    }
    if (path === "/me/drive/root/children" && method === "POST") {
      let { name } = JSON.parse(body);
      if (child(mine, name)) { if (JSON.parse(body)["@microsoft.graph.conflictBehavior"] === "fail") return answer(409); name += " 1"; }
      return answer(201, view(make(mine, mine, name, true)));
    }
    if (!(m = path.match(/^\/drives\/([^/]+)\/items\/([^/:]+)(.*)$/))) return answer(400);
    const i = items.get(m[2]);
    const role = i && roleOf(i, who);
    if (!role) return answer(404);
    const change = !(method === "GET");
    if (role !== "owner" && !scopes.includes("Files.ReadWrite.All") && !(scopes.includes("Files.Read.All") && !change)) return answer(403);
    if (change && role === "read") return answer(403);
    const rest = m[3];
    if (!rest) { if (method === "DELETE") { for (const x of [...items.values()]) if (x.parent === i.id) items.delete(x.id); items.delete(i.id); return answer(204, ""); } return answer(200, view(i)); }
    if (rest === "/children") return answer(200, { value: [...items.values()].filter((x) => x.parent === i.id).map(view) });
    if (rest === "/invite") {
      const { recipients: [{ email }], roles } = JSON.parse(body);
      if (!email.includes("@")) return answer(400);
      i.access.set(email, { id: id("p"), role: roles[0] });
      return answer(200, { value: [{ link: { webUrl: `https://1drv.ms/f/${i.id.replace(/\W/g, "")}` } }] });
    }
    if (rest === "/permissions") return answer(200, { value: [{ id: "own", roles: ["owner"], grantedToV2: { user: { displayName: ownerOf(i), email: ownerOf(i) } } }, ...[...i.access].map(([email, p]) => ({ id: p.id, roles: [p.role], grantedToIdentitiesV2: [{ user: { displayName: email.split("@")[0], email } }], link: {} }))] });
    if ((m = rest.match(/^\/permissions\/(.+)$/))) { for (const [email, p] of i.access) if (p.id === m[1]) i.access.delete(email); return answer(204, ""); }
    if ((m = rest.match(/^:\/(.+):\/content$/))) {
      if (method === "PUT") return answer(200, view(write(i.drive, i.id, m[1], body)));
      const f = child(i.id, m[1]);
      return f ? answer(200, f.text) : answer(404);
    }
    return answer(400);
  }
  return {
    handle, items, calls,
    /** Everything someone could read in their own OneDrive and in what was shared with them. */
    readableBy: (who) => [...items.values()].filter((i) => !i.folder && roleOf(i, who)).map((i) => i.text).join("\n"),
  };
}
