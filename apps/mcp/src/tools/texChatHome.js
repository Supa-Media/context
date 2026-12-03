/**
 * `tex_chat_home`: A GROUP CHAT'S SEALED HOME, OPENED AND READ BY CONTEXT, NEVER HELD BY TEX
 * (docs/decisions/texting-assistant/chat-homes.md, tex-service.md).
 *
 * A chat's home is `tex/groups/<words>/` in `@context-lc`, sealed so no role opens it, only the chat's people. Its
 * door (`http/pinnedDoors.js` `store.openChatHome`, from `session.js` `sessionForChatHome`) is laid on the turn's own
 * store from the turn's own grant. Tex used to call that door and keep the home's store and session for the turn;
 * now it names what it wants done there and the gateway opens the home and does it:
 *
 *   - `open`: open the home through the door, as `agent/chatHome.js` `openChatHome` did, and answer its folder, or why
 *     it stays shut by the same fixed codes. For the rest of the request `@context-lc` on a model's tool call opens
 *     the home (`addressChatHome`, what `chatHome.js` `addressHome` did in Tex). Over Tex's binding every model call
 *     is its own request, so the door lays the same routing on each call's store (`addressChatHomeWhenNamed`).
 *   - `call`: one tool call run in the home, as the home's dispatcher did (`callToolForSession` on the home's store
 *     and session): every gate and the seal's own rules still decide it.
 *   - `get`: a note of this chat's own object, by key (`groupDirectNotes.js` `directNote`).
 *   - `keys_at`: the keys at paths inside the home, one lookup (`learnDirect`).
 *   - `ensure_file`: the home's history or conversations file's marker row, made once (`historyFile.js`).
 *   - `record_read` / `record_write`: the chat's memory record on the turn's own store (`texChatRecord.js`).
 *   - `mail`: the chat's own mail filed in its home, newest first, with sender, subject and when sent (`texChatMail.js`).
 *
 * What holds it:
 *
 *   - Only Tex's own code reaches this action (`callTexAction` in `session.js`, the Tex service's door), never a
 *     model's tool call: it is not in the registry, so `callToolForSession` answers it as an unknown tool.
 *   - The home is always the one the session's grant opens (`store.openChatHome`, laid on only for a group grant with
 *     a home, `sessionForChatHome`): no argument names a home, a folder, a workspace or a person. Over the service
 *     binding each call reopens it from the bearer grant (`http/texMcpDoor.js` `equip`). A 1:1 grant, a member-less or
 *     read-only grant, and a grant without the chat marker have no door, and every op answers as a shut home.
 *   - The seal, who may open the home and every privacy check stay where they were: the door, `sessionForChatHome`,
 *     `markChatHome` and the home's rules. Nothing here judges access; it only refuses to reach past the home.
 *   - `get` takes only a note key of the home session's own chat (`texChatId`, from the grant); `keys_at` only paths
 *     inside the home's folder; `ensure_file` only the home's two history files. Anything else is refused before the
 *     home's store is touched.
 */

import { CONVERSATIONS_FILE, CONVERSATIONS_VIEW_MARKER, HISTORY_FILE, HISTORY_VIEW_MARKER } from "../../../../packages/shared/src/texContract/texStoreNames.cjs";
import { PINNED_CONTEXT_NAME } from "../../../../packages/shared/src/texContract/pinnedContext.cjs";
import { splitTexKey } from "../../../../packages/shared/src/texContract/texKeys.cjs";
import { actorFor, stampedActor } from "../context/identity.js";
import { toolError } from "./results.js";
import { readChatRecord, writeChatRecord } from "./texChatRecord.js";
import { chatMail } from "./texChatMail.js";

export const TEX_CHAT_HOME_TOOL = "tex_chat_home";

/** The most paths one lookup asks for: a turn asks for at most a dozen. */
const MAX_PATHS = 32;
const CHAT_KEY = /^[0-9a-f]{64}$/;

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const SHUT = "Home not opened.";

/**
 * The home the session's grant opens, as `{ session, store, folder }`, or `{ shut }` with the fixed code
 * `chatHome.js` logged: `no_door`, `no_store`, `no_folder`, `open_failed:<name>`.
 */
async function openHome(store) {
  if (typeof store?.openChatHome !== "function") return { shut: "no_door" };
  try {
    const opened = await store.openChatHome();
    const session = opened?.session;
    if (!opened?.store) return { shut: "no_store" };
    if (typeof session?.chatHome !== "string") return { shut: "no_folder" };
    // The chat home's writes carry the caller's deployment stamp too (`context/identity.js` `stampedActor`).
    opened.store.actor = stampedActor(actorFor(session), store.actor?.deployment);
    return { session, store: opened.store, folder: session.chatHome };
  } catch (error) {
    return { shut: `open_failed:${String(error?.name ?? "error").slice(0, 40)}` };
  }
}

/**
 * `@context-lc` on a tool call opens the chat's home for the rest of this request. Only for a chat with a home, whose
 * grant never lists or addresses the pin otherwise (`session.js`), so the name meant nothing here before; every other
 * name is routed as it was. Once per store.
 */
export function addressChatHome(store, home) {
  if (!home || typeof store?.openContext !== "function" || store.openContext.addressesHome === true) return;
  const route = store.openContext;
  const routed = async (name) => (folded(name) === PINNED_CONTEXT_NAME ? { session: home.session, store: home.store } : route(name));
  routed.addressesHome = true;
  store.openContext = routed;
}

/**
 * The same routing, laid on a store that never ran `open`: over Tex's binding (`http/texMcpDoor.js`) each model tool
 * call is its own request with its own store, so the `open` an earlier request ran routed nothing here, and since the
 * Worker cutover (2026-11-29) `@context-lc` on a group turn's list, read or orient met the plain opener and was refused
 * ("no access to that context"). This opens the home through the same door, from this request's own grant, only when a
 * call names the pin; a grant with no home door, or a home that stays shut, routes the name as before.
 */
export function addressChatHomeWhenNamed(store) {
  if (typeof store?.openChatHome !== "function" || typeof store?.openContext !== "function" || store.openContext.addressesHome === true) return;
  const route = store.openContext;
  let opening = null;
  const routed = async (name) => {
    if (folded(name) !== PINNED_CONTEXT_NAME) return route(name);
    opening ??= openHome(store);
    const home = await opening;
    return home.shut === undefined ? { session: home.session, store: home.store } : route(name);
  };
  routed.addressesHome = true;
  store.openContext = routed;
}

function folded(name) {
  const text = String(name ?? "").trim().toLowerCase();
  return text.startsWith("@") ? text : `@${text}`;
}

/** Whether `path` is inside the home's folder, never past it. */
export function insideHome(folder, path) {
  if (typeof path !== "string" || path === "" || path.split("/").includes("..")) return false;
  const home = folder.toLowerCase().replace(/\/+$/, "");
  return home !== "" && path.toLowerCase().startsWith(`${home}/`) && path.length > home.length + 1;
}

/** Whether `key` is a note of the home session's own chat's object. */
export function ownChatNoteKey(session, key) {
  const chat = session?.texChatId;
  if (typeof chat !== "string" || !CHAT_KEY.test(chat) || typeof key !== "string" || key.split("/").includes("..")) return false;
  const split = splitTexKey(key);
  return split !== null && split.owner === `chat:${chat}` && split.key.startsWith("notes/");
}

async function getNote(home, key) {
  if (!ownChatNoteKey(home.session, key)) return toolError(`${TEX_CHAT_HOME_TOOL} reads only a note of this chat's own: pass one of its keys.`);
  const object = await home.store.get(key);
  return ok(object ? { found: true, etag: object.etag, text: await object.text() } : { found: false });
}

async function keysAt(home, paths) {
  if (!Array.isArray(paths) || paths.length > MAX_PATHS || !paths.every((path) => insideHome(home.folder, path))) {
    return toolError(`${TEX_CHAT_HOME_TOOL} looks up only paths inside this chat's folder: pass at most ${MAX_PATHS} of them.`);
  }
  if (typeof home.store.keysAt !== "function") return ok({ keys: null });
  return ok({ keys: (await home.store.keysAt(paths)) ?? null });
}

/** The home's history or conversations file's row, made where there is none; never throws (made on a later exchange). */
async function ensureFile(home, path) {
  const base = home.folder.replace(/\/+$/, "");
  const marker = path === `${base}/${HISTORY_FILE}` ? HISTORY_VIEW_MARKER : path === `${base}/${CONVERSATIONS_FILE}` ? CONVERSATIONS_VIEW_MARKER : null;
  if (marker === null) return toolError(`${TEX_CHAT_HOME_TOOL} makes only this chat's history files: pass one of their paths.`);
  if (typeof home.store.put !== "function") return ok({ done: false });
  try {
    await home.store.put(path, marker, { onlyIf: { absent: true }, httpMetadata: { contentType: "application/json" } });
    return ok({ done: true });
  } catch {
    return ok({ done: false });
  }
}

/**
 * One `tex_chat_home` call on the home the session's store opens: `{ do, ... }`. `callTool` runs a tool call as a
 * model's call is run (`callToolForSession`), passed in by `session.js` so this file imports no dispatcher.
 */
export async function texChatHome(args, store, { callTool }) {
  const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  if (a.do === "record_read" || a.do === "record_write") {
    const answer = await (a.do === "record_read" ? readChatRecord : writeChatRecord)(store, a);
    return typeof answer.refused === "string" ? toolError(`${TEX_CHAT_HOME_TOOL}: ${answer.refused}, then try again.`) : ok(answer);
  }
  if (!["open", "call", "get", "keys_at", "ensure_file", "mail"].includes(a.do)) return toolError("Pass a known do.");
  const home = await openHome(store);
  if (a.do === "open") {
    if (home.shut !== undefined) return ok({ shut: home.shut });
    addressChatHome(store, home);
    return ok({ folder: home.folder });
  }
  if (home.shut !== undefined) return toolError(SHUT);
  switch (a.do) {
    case "call": {
      const call = a.call && typeof a.call === "object" && !Array.isArray(a.call) ? a.call : null;
      if (typeof call?.name !== "string" || call.name === "") return toolError("Pass the call's name.");
      return await callTool({ name: call.name, arguments: call.arguments }, home.store, home.session);
    }
    case "get":
      return await getNote(home, a.key);
    case "keys_at":
      return await keysAt(home, a.paths);
    case "mail":
      return await chatMail(home, a, callTool);
    default:
      return await ensureFile(home, a.path);
  }
}
