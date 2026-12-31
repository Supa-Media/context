// A real workspace object behind the real route, for moves between Context Cloud and a Mac. The control plane is a
// stand-in that keeps the one field its own tests cover (`apps/convex/__tests__/controlPlane/hostingMoves.test.ts`).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { handleDeviceWorkspace } from "../src/http/deviceWorkspace.js";
import { openBucket } from "../src/http/movingFiles.js";
import { idKeyFor } from "../src/store/noteIdKeys.js";
import { digestOf } from "../src/workspaceStore/hostingMove.js";
import { etagHex } from "../../../packages/shared/src/texContract/objectEtag.cjs";
import { world, workspaceId } from "./moveLinks.helpers.mjs";

export const APPROVAL = "ad".repeat(32);
export const SERVER = "a393b270-2015-41b4-86a8-28d8ced6ca54";
export const OTHER = SERVER.replace(/^a/, "b");
export const TOKEN = "hold_0123456789abcdef";
export const etag = (text) => etagHex(new TextEncoder().encode(text));
export const NEW = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** A made-up data key, for a managed bucket whose objects are sealed. */
const DATA_KEY = { current: "g1", keys: { g1: Buffer.alloc(32, 7).toString("base64") } };

/** A bucket as R2 answers one, in memory. `kept` is what is really stored, sealed or not. */
function memoryBucket() {
  const kept = new Map();
  const shown = (key, { bytes, ...rest }) => ({ key, size: bytes.length, uploaded: new Date(0), ...rest });
  return {
    kept,
    async get(key) {
      const found = kept.get(key);
      return found ? { ...shown(key, found), body: new Blob([found.bytes]).stream(), arrayBuffer: async () => Uint8Array.from(found.bytes).buffer } : null;
    },
    async head(key) {
      return kept.has(key) ? shown(key, kept.get(key)) : null;
    },
    async put(key, value, options = {}) {
      const bytes = Buffer.from(await new Response(value).arrayBuffer());
      const etag = createHash("md5").update(bytes).digest("hex");
      kept.set(key, { bytes, etag, httpMetadata: options.httpMetadata, customMetadata: options.customMetadata });
      return shown(key, kept.get(key));
    },
    async delete(key) {
      kept.delete(key);
    },
    async list({ prefix = "", cursor, limit = 1000 } = {}) {
      const keys = [...kept.keys()].filter((key) => key.startsWith(prefix) && (cursor === undefined || key > cursor)).sort();
      const page = keys.slice(0, limit);
      return { objects: page.map((key) => shown(key, kept.get(key))), delimitedPrefixes: [], truncated: keys.length > limit, ...(keys.length > limit ? { cursor: page.at(-1) } : {}) };
    },
  };
}

export async function moving(notes = { "projects/a.md": "# A\n", "projects/plans/b.md": "# B\n", "hr/pay.md": "secret\n" }) {
  const w = await world(notes, { rules: { hr: "private" } });
  const person = (userId, role) => ({ userId, personalWorkspaceId: `ws_${userId}`, role, groups: [], at: 1 });
  // As a workspace starts: its members arrive whole, and no member's change has named its kind yet (`accessObjects.ts`).
  await w.client.members.snapshot({ epoch: "born", rows: [person("owner", "owner"), person("editor", "editor")], last: true, mode: "replace" });
  await w.client.members.setHome("object");
  // A sent change is the control plane's; here nobody is listening.
  let time = Date.now();
  w.raw.hosting.now = () => time;
  const plane = { local: null, returned: null, approved: null, answers: "yes", asked: [] };
  const layoutWorkspace = async (_token, id, { hosting, move, approval, serverId, notes, start }) => {
    plane.asked.push(hosting);
    if (hosting === "room" || (hosting === "check" && notes !== undefined)) plane.told = { notes, start };
    if (plane.answers === "lost before") throw new Error("offline");
    if (plane.blocked) return { ok: false, message: plane.blocked };
    const answer = () => {
      const named = { ok: true, workspaceId: id, name: "Team", slug: "team" };
      if (hosting === "room") return plane.local === serverId ? { ...named, ready: plane.ready !== false } : { ok: false, message: "another computer" };
      if (hosting === "check") return (move === "mac") === (plane.local === null) ? { ...named, people: 1 } : { ok: false, message: "elsewhere" };
      if (hosting === "approve") return (plane.approved = `${move} ${approval}`), named;
      if (hosting === "local" && plane.local === serverId) return named;
      if (hosting === "cloud" && plane.local === null && plane.returned === serverId) return named;
      if (plane.approved !== `${move} ${approval}`) return { ok: false, message: "Approve the move again in the app." };
      if (hosting === "cloud" && plane.local !== serverId) return { ok: false, message: "another computer" };
      plane.approved = null;
      Object.assign(plane, hosting === "local" ? { local: serverId } : { local: null, returned: serverId });
      return named;
    };
    const said = answer();
    if (plane.answers === "lost after" && hosting !== "check" && hosting !== "approve") throw new Error("offline");
    return said;
  };
  const bucket = memoryBucket();
  w.env.BENCH_WORLD_BUCKETS = () => bucket;
  const getStorageBinding = async (_token, id, _rotation, { movingBackFrom = null } = {}) => {
    plane.opened = movingBackFrom;
    if (plane.noStorage || (plane.local !== null && plane.local !== movingBackFrom)) return { binding: null };
    return { binding: { provider: "r2", workspaceId: id, status: "active", capabilities: { conditionalWrite: true, conditionalCreate: true } }, ...(plane.sealed ? { encryptionKey: DATA_KEY, managedEncryption: { mode: "encrypted" } } : {}) };
  };
  /** The bucket as the cloud's own side writes to it: a file with a row, or a picture inside a note. */
  const cloudStore = async () => (await openBucket(w.env, { accessToken: "t" }, { getStorageBinding }, workspaceId, plane.local)).files;
  const file = async (path, bytes, id = NEW(900 + bucket.kept.size)) => {
    const key = idKeyFor(id, path);
    const put = await (await cloudStore()).put(key, bytes, { contentType: "application/octet-stream" });
    w.raw.rows.put([{ id: `row-${id}`, path, noteId: id, storageKey: key, kind: "file", etag: "of an older save", at: Date.now() * 2 }]);
    return { id, key, etag: put.etag };
  };
  const picture = async (name, bytes) => (await cloudStore()).put(`.context/assets/images/${name}`, bytes, { contentType: "image/png" });
  const request = async (path, body, grant = {}) => {
    const console_ = path === "approve";
    const controlPlane = { layoutWorkspace, getStorageBinding, resolveSession: async () => ({
      grantId: "grant_mac", clientId: console_ ? "context_console" : "mcp_desktop", actorUserId: "owner", defaultWorkspaceId: workspaceId,
      scopes: ["context:read", "context:write", "context:private"],
      workspaces: [{ workspaceId, slug: "team", role: "owner", kind: "shared", grantedNames: [] }],
      ...(console_ ? {} : { clientDesktopShell: true }), expiresAt: Date.now() + 3600000, ...grant,
    }) };
    const url = `https://gateway.test/device-workspace/${path}`;
    const response = await handleDeviceWorkspace(
      new Request(url, { method: "POST", headers: { Authorization: "Bearer cat_mac_" + "0".repeat(32) }, body: JSON.stringify({ workspaceId, ...body }) }),
      w.env, { path: `/device-workspace/${path}`, slug: null, origin: "https://gateway.test" }, { controlPlane });
    return { status: response.status, ...(await response.json()) };
  };
  const step = (body, grant) => request("move", body, grant);
  const approve = (move) => request("approve", { move, approval: APPROVAL });
  const listed = async (extra = {}) => {
    const items = [];
    let after;
    do {
      const page = await step({ action: "list", ...extra, ...(after ? { after } : {}) });
      assert.equal(page.ok, true, JSON.stringify(page));
      items.push(...page.items);
      after = page.after;
    } while (after);
    return items;
  };
  /** The Mac's side as plain steps: a copy of everything, checked, then the switch. */
  const commit = async (items, extra = {}) => await step({ action: "commit", token: TOKEN, digest: digestOf(items), serverId: SERVER, approval: APPROVAL, ...extra });
  const toMac = async () => {
    const items = await listed();
    await step({ action: "hold", token: TOKEN });
    await approve("mac");
    const done = await commit(items);
    assert.equal(done.ok, true, JSON.stringify(done));
    return items;
  };
  const back = async (local, extra = {}) =>
    await step({ action: "return", serverId: SERVER, approval: APPROVAL, known: local.map((item) => item.id), digest: digestOf(local.filter((item) => item.kind !== "folder"), { access: false }), ...extra });
  const apply = async (ops, extra = {}) => await step({ action: "apply", serverId: SERVER, ops, ...extra });
  const write = async (path, text) => await w.client.bodies.put(w.keyOf(w.idAt(path)), text).then(() => "saved", () => "refused");
  return { ...w, w, plane, bucket, cloudStore, file, picture, request, step, approve, listed, commit, toMac, back, apply, write, later: (ms) => (time += ms), mark: () => w.raw.hosting.get()?.place ?? "cloud" };
}
