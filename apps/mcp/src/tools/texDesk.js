/**
 * `tex_desk`: THE KEYS OF THE NOTES TEX'S DESK READS, LOOKED UP AND KEPT BY CONTEXT, NEVER BY TEX.
 *
 * Tex is becoming its own service that reaches Context only over MCP (docs/decisions/texting-assistant/tex-service.md).
 * After each kept exchange in a person's 1:1 texts, behind the reply, Tex looked the desk's notes up by path
 * (`store.keysAt`), made the chat's history and conversations files once, and kept the notes' keys beside the record
 * (`Supa-Media/tex:tex/gateway/agent/texDesk.js` `learnDeskKeys`), so the next turn's desk (`texStore/desk.js`) reads their
 * text by key. Those were Tex's own calls on the workspace's store; now Tex names the notes and Context does it here:
 *
 *   - `read`: the desk itself (`store.texDesk`, `texStore/desk.js`), a person's texted turn's first reads in one call
 *     to their own object, as the store answers it: `{ kept: false }` where the store keeps none. Tex read it from the
 *     store; now it reads it here (`Supa-Media/tex:tex/gateway/agent/turnDesk.js`). It takes
 *     the session check in `ownWorkspaceSession.js`.
 *   - `learn`: `{ paths, old }`, each `{ name: path }`: the desk's notes, and a note's name before a rename, looked up
 *     when the new one has nothing. Answers `{ learned, changed }`: `changed` when the kept keys moved, so Tex forgets
 *     the desk it read this request.
 *
 * What holds it:
 *
 *   - Only Tex's own code reaches this action (`callTexAction` in `session.js`, the Tex service's door), never a
 *     model's tool call: it is not in the registry, so `callToolForSession` answers it as an unknown tool.
 *   - Only on the person's own connection to their personal workspace, as its owner with the private tier
 *     (`deskEligible`, the rule the desk reads by): any other session answers `learned: false` and nothing is touched.
 *   - It acts on the store the session opened, nothing else: no argument names a workspace, a person or a key. A
 *     path is one of Tex's own notes (`tex/<name>.md`), never plumbing; a key is kept only when it is a note of this
 *     person's own object (`person:<the session's workspace>`), whatever the lookup answered.
 *   - The two history files it makes are the chat's own, by their fixed names, with their markers, only where none is.
 */

import { CONVERSATIONS_FILE, CONVERSATIONS_VIEW_MARKER, HISTORY_FILE, HISTORY_VIEW_MARKER } from "../../../../packages/shared/src/texContract/texStoreNames.cjs";
import { deskEligible } from "../../../../packages/shared/src/texContract/deskEligible.cjs";
import { isNotePath } from "../../../../packages/shared/src/texShared/fileKinds.cjs";
import { splitTexKey } from "../../../../packages/shared/src/texContract/texKeys.cjs";
import { normalizePath } from "../notes/paths.js";
import { isPlumbing } from "../privacy/engine.js";
import { ownWorkspaceSession } from "./ownWorkspaceSession.js";
import { toolError } from "./results.js";

export const TEX_DESK_TOOL = "tex_desk";

/** The record, and the keys kept beside it (`Supa-Media/tex:tex/gateway/agent/history.js`). */
const HISTORY_KEY = ".context/agent/history/texts.json";
const DESK_KEYS = ".context/agent/history/desk.json";
const HISTORY_FILES = [
  [`tex/${HISTORY_FILE}`, HISTORY_VIEW_MARKER],
  [`tex/${CONVERSATIONS_FILE}`, CONVERSATIONS_VIEW_MARKER],
];

/** The most notes one desk names: it reads five. */
const MAX_NOTES = 8;
const NAME = /^[a-z]{1,16}$/;
/** One of Tex's own notes, at the top of `tex/`: a plain name, then a note's extension (`fileKinds.cjs` `isNotePath`). */
const TEX_NOTE = /^tex\/[a-z0-9-]{1,64}\.[a-z]{1,8}$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

/** `{ name: path }` with every name plain and every path one of Tex's own notes, or null. */
function notesOf(value) {
  if (!isObject(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > MAX_NOTES) return null;
  for (const [name, path] of entries) {
    if (!NAME.test(name) || typeof path !== "string" || normalizePath(path) !== path || !TEX_NOTE.test(path) || !isNotePath(path) || isPlumbing(path)) return null;
  }
  return value;
}

/** The history (or conversations) file's row at `path`, made where the lookup found none. Never throws. */
async function ensureFile(store, path, marker, keys) {
  if (keys?.[path] !== false || typeof store?.put !== "function") return;
  try {
    await store.put(path, marker, { onlyIf: { absent: true }, httpMetadata: { contentType: "application/json" } });
  } catch {
    // Made on the next kept exchange.
  }
}

/** The keys kept now: the keys file, or an older record's own. */
async function keptKeys(store) {
  const object = await store.get(DESK_KEYS);
  if (object !== null && object !== undefined) return JSON.parse(await object.text())?.direct ?? null;
  const record = await store.get(HISTORY_KEY);
  if (record === null || record === undefined) return null;
  const direct = JSON.parse(await record.text())?.direct;
  return isObject(direct) ? direct : null;
}

async function learn(store, session, args) {
  const paths = notesOf(args.paths);
  const old = notesOf(args.old ?? {});
  if (paths === null || old === null || Object.keys(old).some((name) => !Object.hasOwn(paths, name))) {
    return toolError(`${TEX_DESK_TOOL} learns at most ${MAX_NOTES} of Tex's own notes by name: pass paths and old as { name: "tex/<note>.md" }, then try again.`);
  }
  const workspaceId = session?.workspaceId;
  if (!deskEligible(store) || typeof store?.keysAt !== "function" || typeof workspaceId !== "string" || workspaceId === "") return ok({ learned: false, changed: false });
  const keys = await store.keysAt([...Object.values(paths), ...Object.values(old), ...HISTORY_FILES.map(([path]) => path)]);
  for (const [path, marker] of HISTORY_FILES) await ensureFile(store, path, marker, keys);
  const own = (key) => {
    const split = typeof key === "string" ? splitTexKey(key) : null;
    return split !== null && split.owner === `person:${workspaceId}` && split.key.startsWith("notes/") && isNotePath(split.key) ? split.key : null;
  };
  const direct = {};
  for (const [name, path] of Object.entries(paths)) {
    const before = old[name];
    const key = own(keys?.[path]) ?? (before === undefined ? null : own(keys?.[before]));
    if (key !== null) direct[name] = key;
    else if (keys?.[path] === false && (before === undefined || keys?.[before] === false)) direct[name] = false;
  }
  const kept = await keptKeys(store);
  const same = kept !== null && Object.keys(direct).length === Object.keys(kept).length && Object.entries(direct).every(([name, key]) => kept[name] === key);
  if (same) return ok({ learned: true, changed: false });
  await store.put(DESK_KEYS, JSON.stringify({ v: 1, direct }));
  return ok({ learned: true, changed: true });
}

/** The desk the session's own store answers (`store.texDesk`, `store/texRouting.js`), as it is: `{ kept, desk }`. */
async function read(store) {
  if (typeof store?.texDesk !== "function") return ok({ kept: false, desk: null });
  try {
    return ok({ kept: true, desk: (await store.texDesk()) ?? null });
  } catch {
    return toolError(`${TEX_DESK_TOOL} could not read the desk just now: try again in a moment.`);
  }
}

/** One `tex_desk` call on the session's own store: `{ op: "learn", paths, old }` or `{ op: "read" }`. */
export async function texDesk(args, store, session) {
  const given = isObject(args) ? args : {};
  if (given.op === "read") {
    if (Object.keys(given).length !== 1) return toolError(`${TEX_DESK_TOOL} reads the desk with op read alone: leave the rest out, then try again.`);
    if (!ownWorkspaceSession(session)) return toolError(`${TEX_DESK_TOOL} has no desk for this connection: connect to your own personal workspace, then try again.`);
    return read(store);
  }
  const extra = Object.keys(given).find((name) => !["op", "paths", "old"].includes(name));
  if (given.op !== "learn" || extra !== undefined) return toolError(`${TEX_DESK_TOOL} takes op learn with paths and old, or op read alone: pass those, then try again.`);
  return learn(store, session, given);
}
