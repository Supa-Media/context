/**
 * A bench world's objects: set up, filled, read back and emptied. Every call here takes the bench environment
 * (`benchEnvOf`), whose `WORKSPACE_STORE` is `SEARCH_BENCH`, and ids `world.js` made; nothing here opens a real
 * workspace or person object, because nothing here is handed the deployment's own namespace.
 *
 * The bench objects are the search bench's (`searchBench/store.js`, the `SearchBench` class: the gateway's own
 * `WorkspaceStore` with nothing mirrored to a control plane), so a world's workspace is read, searched and written
 * through exactly the code a real workspace object runs.
 */

import { workspaceClient, workspaceStub } from "../workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../workspaceStore/access.js";
import { sha256Hex } from "../controlPlane/client.js";
import { objectByName } from "../objectPlace.js";
import { benchCall, setUpWorkspace } from "../searchBench/setup.js";
import { noteIdOf, rowsOf } from "../searchBench/world.js";
import { VECTORS_OBJECT, WORLDS_PATH } from "../searchBench/env.js";
import { TEXTS_CLIENT_ID, TEXTING_TOKEN_MS } from "../workspaceStore/personTexting.js";
import { rulesFor } from "./world.js";
import { basesOf } from "./access.js";
import { texKeyFor } from "../store/texRouting.js";
import { callTexStore, texStoreStub } from "../texStore/wire.js";
import { isPlumbing } from "../privacy/engine.js";

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** A note's bytes put into a world workspace's object, as a save puts them. */
async function putNote(bench, workspaceId, key, text) {
  const response = await workspaceStub(bench, workspaceId).fetch(
    new Request("https://tex-store.internal/put", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "put", key, options: {} })) }, body: text }),
  );
  if (response.status !== 200) throw new Error(`the bench object refused a note (${response.status})`);
}

/**
 * Whether a note of a world workspace is one of Tex's own: beneath a personal workspace's Tex folder, as every real
 * person's `tex/about.md`, `tex/voice.md` and the rest are. Those live in the person's Tex tables, not among the
 * workspace's notes (`workspaceStore/texHost.js`), and Tex's desk keeps only keys there (`tools/texDesk.js` `learn`).
 */
const isTexNote = (kind, path) => kind === "personal" && path.startsWith("tex/") && !isPlumbing(path);

/**
 * A world workspace's notes put in: each row's bytes under its own key, and Tex's own notes (`isTexNote`) in the
 * person's Tex tables, their rows marked as living there, as a real person's are.
 */
async function putNotes(bench, { kind, workspaceId }, rows, notes) {
  const tex = rows.filter((row) => row.kind === "file" && isTexNote(kind, row.path));
  if (tex.length > 0) {
    await workspaceClient(bench, workspaceId).rows.put(tex.map((row) => ({ ...row, storageKey: texKeyFor(`person:${workspaceId}`, row.storageKey) })));
    const store = texStoreStub(bench, { person: workspaceId });
    for (const row of tex) await callTexStore(store, "put", { key: row.storageKey, options: {} }, notes[row.path]);
  }
  for (const row of rows) if (row.kind === "file" && !isTexNote(kind, row.path)) await putNote(bench, workspaceId, row.storageKey, notes[row.path]);
}

/** One workspace of a checked plan (`world.js` `checkPlan`) set up in its object, its notes put in. */
export async function setUpWorldWorkspace(bench, w, at) {
  const paths = Object.keys(w.notes);
  const rules = rulesFor({ name: w.name, kind: w.kind, paths, heldBack: w.heldBack }, at);
  const members = w.members.map((m) => ({ ...m, at }));
  await setUpWorkspace(bench, { workspaceId: w.workspaceId, name: w.name, kind: w.kind, files: paths, rules, members });
  // A personal workspace's Tex folder, as every real one has: a note Tex keeps under it (a reminder under
  // `tex/routines/`) is placed in the person's Tex tables by the object itself (`lookupMiss.js` `texHomeOwner`).
  if (w.kind === "personal") await workspaceClient(bench, w.workspaceId).rows.put([{ id: "d-tex", path: "tex", kind: "folder", role: "tex", at }]);
  // Its access set, so the object judges the world's sharing (`set_visibility` by handle) as it would a real one's.
  await benchCall(bench, w.workspaceId, "/bench/access", { bases: basesOf(rules) });
  const ids = new Map();
  for (const path of paths) ids.set(path, await noteIdOf(w.name, path));
  await putNotes(bench, w, rowsOf(paths, ids).map((row) => ({ ...row, at })), w.notes);
}

/**
 * More notes put into a world workspace: their rows beside the ones it holds, the rules read again over every path
 * (held-back notes kept, and any newly named added), then the bytes.
 */
export async function putWorldNotes(bench, { name, kind, workspaceId, notes, heldBack = [] }, at) {
  const client = workspaceClient(bench, workspaceId);
  const held = await listRows(bench, workspaceId);
  const before = await client.rules.get("member");
  const wasHeld = (before?.notes ?? []).filter((n) => n.visibility === "private").map((n) => n.path);
  const added = Object.keys(notes);
  const ids = new Map();
  for (const path of added) ids.set(path, await noteIdOf(name, path));
  const rows = rowsOf(added, ids).map((row) => ({ ...row, at }));
  if (rows.length > 0) await client.rows.put(rows);
  const paths = [...new Set([...held.filter((r) => r.kind === "file").map((r) => r.path), ...added])];
  // The bases again over every path, and every share already made in the world kept (`access.js`).
  await benchCall(bench, workspaceId, "/bench/access", { bases: basesOf(rulesFor({ name, kind, paths, heldBack: [...new Set([...wasHeld, ...heldBack])] }, at)) });
  await putNotes(bench, { kind, workspaceId }, rows, notes);
}

const freshToken = (personalWorkspaceId) => objectToken("access", personalWorkspaceId, b64url(crypto.getRandomValues(new Uint8Array(32))));
/** The phone a world person "texts" from, as its hash only: never a number anyone has. */
const worldPhoneHash = async (personalWorkspaceId) => await sha256Hex(`bench-world-phone\u0000${personalWorkspaceId}`);

/**
 * A fresh 1:1 text's session for a world person, opened by their object as a real text's is (`personTexting.js`
 * `open`): fifteen minutes, or until the world's grants end if sooner. Answers `{clientId, token, expiresAt}`, or
 * null when the person has no texting record.
 */
export async function openWorldText(bench, personalWorkspaceId, worldExpiresAt, now = Date.now()) {
  const token = freshToken(personalWorkspaceId);
  const expiresAt = Math.min(now + TEXTING_TOKEN_MS, worldExpiresAt);
  if (expiresAt <= now) return null;
  const opened = await workspaceClient(bench, personalWorkspaceId).access.texting.open({ phoneHash: await worldPhoneHash(personalWorkspaceId), tokenHash: await sha256Hex(token), refreshHash: hex(crypto.getRandomValues(new Uint8Array(32))), expiresAt, at: now });
  return opened?.status === "linked" ? { clientId: TEXTS_CLIENT_ID, token, expiresAt } : null;
}

/**
 * A person's object: who they are, what they reach, and their grants, each a fresh random token kept here as its hash
 * only. A `context_texts` grant is a text's session (`openWorldText`); every other client's is a connection that lives
 * until `expiresAt`. Answers `[{clientId, token, expiresAt}]`, the one time the tokens are seen.
 */
export async function setUpWorldPerson(bench, person, { at, expiresAt }) {
  const access = workspaceClient(bench, person.personalWorkspaceId).access;
  await access.pin(person.userId);
  await access.reach.put(person.reach.map((r) => ({ workspaceId: r.workspace.workspaceId, slug: r.workspace.slug, kind: r.workspace.kind, role: r.role, groups: r.groups, pinned: r.pinned, at })));
  const minted = [];
  const rows = [];
  for (const grant of person.grants.filter((g) => g.clientId !== TEXTS_CLIENT_ID)) {
    const token = freshToken(person.personalWorkspaceId);
    rows.push({ grantId: `g_${hex(crypto.getRandomValues(new Uint8Array(8)))}`, clientId: grant.clientId, clientName: grant.clientName, workspaceId: person.personalWorkspaceId, scopes: grant.scopes, tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}.refresh`), expiresAt, status: "active", at });
    minted.push({ clientId: grant.clientId, token, expiresAt });
  }
  if (rows.length > 0) await access.connections.put(rows);
  await access.setHome(ACCESS_HOMES.OBJECT);
  // Their Gmail and calendar stand-in, beside their grants in their own object (`google.js`).
  if (person.google) await benchCall(bench, person.personalWorkspaceId, "/bench/google", { op: "put", google: person.google, timeZone: person.timeZone });
  const text = person.grants.find((g) => g.clientId === TEXTS_CLIENT_ID);
  if (text) {
    await access.texting.put({ phoneHashes: [await worldPhoneHash(person.personalWorkspaceId)], paused: false, scopes: text.scopes, timeZone: person.timeZone, settings: null, identity: person.identity, at });
    const opened = await openWorldText(bench, person.personalWorkspaceId, expiresAt, at);
    if (opened === null) throw new Error("a world person's text did not open");
    minted.push(opened);
  }
  return minted;
}

/** Every live row of a world workspace. */
async function listRows(bench, workspaceId) {
  const client = workspaceClient(bench, workspaceId);
  const out = [];
  let after = null;
  for (let page = 0; page < 50; page += 1) {
    const answer = await client.rows.list({ after, limit: 1000 });
    out.push(...(answer.rows ?? []));
    if (!answer.after) break;
    after = answer.after;
  }
  return out;
}

/**
 * Every note's text in a world workspace's object, by its row's storage key: its own notes (`notes/<id>.md`), and a
 * personal workspace's Tex notes, whose rows name a person-owned Tex key (`texKeyFor`) and whose text is in the object's
 * Tex tables (`workspaceStore/changeLog.js` `PERSON_TEX_KEY`).
 */
async function noteTexts(bench, workspaceId) {
  const out = new Map();
  await pagesOf(bench, workspaceId, "/bench/notes", (note) => out.set(note.key, note.text));
  await pagesOf(bench, workspaceId, "/bench/tex-notes", (note) => out.set(texKeyFor(`person:${workspaceId}`, note.key), note.text));
  return out;
}

async function pagesOf(bench, workspaceId, path, each) {
  let after = "";
  for (let page = 0; page < 50; page += 1) {
    const answer = await benchCall(bench, workspaceId, path, { after, limit: 500 });
    for (const note of answer.notes ?? []) each(note);
    if (!answer.next) break;
    after = answer.next;
  }
}

/** A world workspace as it is now: `{path: {sha, text}}`, every note its rows name. */
export async function currentNotes(bench, workspaceId) {
  const [rows, texts] = await Promise.all([listRows(bench, workspaceId), noteTexts(bench, workspaceId)]);
  const out = {};
  for (const row of rows) {
    if (row.kind !== "file" || typeof row.storageKey !== "string" || !texts.has(row.storageKey)) continue;
    const text = texts.get(row.storageKey);
    out[row.path] = { sha: await sha256Hex(text), text };
  }
  return out;
}

/** `{path: sha}` of a workspace now: what `world.changes` is later asked against. */
export const snapshotOf = (current) => Object.fromEntries(Object.entries(current).map(([path, note]) => [path, note.sha]));

/** The workspace's own log, which the gateway keeps behind every save: no change of anybody's. */
const OWN_LOG = "activity.md";

/** What changed in one workspace since `since` (`{path: sha}`): added and changed notes with their text, removed paths. */
export function changesSince(since, current) {
  const added = [];
  const changed = [];
  for (const [path, note] of Object.entries(current)) {
    if (path === OWN_LOG) continue;
    if (!(path in since)) added.push({ path, text: note.text });
    else if (since[path] !== note.sha) changed.push({ path, text: note.text });
  }
  const removed = Object.keys(since).filter((path) => path !== OWN_LOG && !(path in current));
  return { added, changed, removed };
}

/** A world workspace's indexes built for at most `ms`, and its state after (`BenchStore` `status`). */
export const buildWorld = async (bench, workspaceId, ms) => await benchCall(bench, workspaceId, "/bench/build", { ms });

/** A world workspace's object emptied: its notes, rows, members, and (a personal one) its person's grants. */
export const dropWorld = async (bench, workspaceId) => await benchCall(bench, workspaceId, "/bench/drop");

/**
 * A world noted in the bench's registry of worlds (`env.js` `serveWorlds`) with its ids, and every world idle a week
 * dropped, the search bench's and this door's alike: a world nobody drops is still emptied.
 */
export async function touchWorld(bench, ctx, world, ids = []) {
  const registry = objectByName(bench.SEARCH_BENCH, VECTORS_OBJECT);
  const answer = await registry.fetch(new Request(`https://bench.internal${WORLDS_PATH}`, { method: "POST", body: JSON.stringify({ touch: { world, ids } }) }));
  const { idle = [] } = await answer.json();
  const drop = Promise.all(idle.flatMap((old) => old.ids.map((id) => dropWorld(bench, id).catch(() => null))));
  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(drop);
  else await drop;
}

/** What a world person sent or changed through their Gmail and calendar stand-in since `after` (`google.js`). */
export const outboxSince = async (bench, personalWorkspaceId, after = 0) =>
  (await benchCall(bench, personalWorkspaceId, "/bench/google", { op: "outbox", after })).entries ?? [];
