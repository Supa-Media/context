/**
 * The gateway's half of form wakes (forms cut A3; `workspaceStore/formRows.js`, `docs/decisions/forms/form-wakes.md`).
 *
 * A sheet's bytes live in the files bucket (`store/noteIdKeys.js` `idKeyFor`), so the workspace object never sees a
 * sheet saved. The gateway does: every tool call's store is wrapped here, and each sheet (`.csv`) it saves is handed
 * to the workspace's object (`ws.form.saved`) with the text as saved, so the object can tell which rows changed. The
 * object keeps only row ids and hashes, and does nothing at all unless the sheet is a form's answers.
 *
 * Only the gateway knows who wrote, so the loop guard is decided here and rides the same call: `own` is true when a
 * Tex session (`isTexOwnClient`) saved the sheet as its own edit (`write_note`, a sheet's `rows`), and false for a
 * form answer it entered for a person (`submit_form` and the other answer tools): that is a respondent's answer, and
 * it wakes like any other (decided with the forms lead, 2026-12-04).
 *
 * Behind `CONTEXT_FORMS_WAKE = "on"`. Handing a save over never fails the save: the object being unreachable is
 * one lost wake, and the 2-minute window means a wake was never promised to the second.
 */

import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";
import texClients from "../../../../packages/shared/src/texContract/texClients.cjs";
import { sheetCatalog } from "../apps/sheetCatalog.js";
import { isEncryptedNote } from "../encryption.js";
import { normalizePath } from "../notes/paths.js";
import { workspaceClient } from "../workspaceStore/api.js";

const { isSheetPath } = fileKinds;
const { isTexOwnClient } = texClients;

/** The tools that record somebody's answer to a form: never Tex's own edit, whoever's session sends them. */
const FORM_ANSWER_TOOLS = new Set(["submit_form", "update_submission", "retract_submission", "vote_form"]);

const WRAPPED = new WeakMap();

/**
 * How long a sheet save waits for the workspace object to take the hand-over. The bytes have already landed by then,
 * so a hung object is one lost wake, never a stalled tool call.
 */
export const FORM_HANDOVER_TIMEOUT_MS = 2000;

/** `promise`, or a rejection once `ms` pass without it settling; the timer never outlives the race. */
async function withinTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("form hand-over timed out")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

export const isFormAnswerTool = (name) => FORM_ANSWER_TOOLS.has(name);

/** Whether form wakes are on for this deployment. */
export const formWakesOn = (env) => env?.CONTEXT_FORMS_WAKE === "on";

/**
 * `store` for one tool call, with each sheet it saves handed to the workspace object. Returns `store` itself when
 * wakes are off or the call names no workspace. `client` is for tests; it defaults to the workspace's own object.
 *
 * @param {any} store
 * @param {{env: any, session: {actorClientId?: string, workspaceId?: string, workspaceKind?: string}|null, tool: string, client?: {saved: (call: object) => Promise<unknown>}|null}} options
 */
export function formWatchedStore(store, { env, session, tool, client = null, catalog = sheetCatalog }) {
  if (!store || typeof store.put !== "function" || !formWakesOn(env)) return store;
  const workspaceId = session?.workspaceId;
  if (typeof workspaceId !== "string" || workspaceId === "") return store;
  const own = isTexOwnClient(session?.actorClientId) && !isFormAnswerTool(tool);
  const workspaceKind = session?.workspaceKind === "personal" || session?.workspaceKind === "shared" ? session.workspaceKind : null;
  // One wrapper per store and mark, so what keys on the store (`activity/record.js` keeps a store's bookkeeping in order)
  // sees the same one on every call of a request.
  const key = `${own}|${workspaceId}|${workspaceKind}`;
  const held = client === null ? WRAPPED.get(store)?.get(key) : undefined;
  if (held !== undefined) return held;
  let object = client;
  const wrapped = Object.create(store);
  wrapped.put = async (path, body, options) => {
    const put = await store.put(path, body, options);
    const sheet = typeof path === "string" ? normalizePath(path) : null;
    if (!put || !sheet || !isSheetPath(sheet)) return put;
    const text = typeof body === "string" ? body : body instanceof Uint8Array ? new TextDecoder().decode(body) : null;
    if (text === null) return put;
    // A sealed sheet's bytes are not its rows: only that it is locked now is said, whatever it is called, since an app may
    // have kept some under another name.
    const locked = isEncryptedNote(text);
    if (locked && catalog.all.length === 0) return put;
    try {
      object ??= workspaceClient(env, workspaceId)?.form ?? null;
      if (object && locked) await withinTimeout(object.locked({ path: sheet, etag: put.etag ?? null }), FORM_HANDOVER_TIMEOUT_MS);
      else if (object) await withinTimeout(object.saved({ path: sheet, etag: put.etag ?? null, text, own, workspaceKind }), FORM_HANDOVER_TIMEOUT_MS);
    } catch {
      // The save landed; a lost or timed-out hand-over is a lost wake, never a failed or stalled write.
    }
    return put;
  };
  if (client === null) {
    if (!WRAPPED.has(store)) WRAPPED.set(store, new Map());
    WRAPPED.get(store).set(key, wrapped);
  }
  return wrapped;
}
