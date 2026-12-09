/**
 * The Context.LC-wide note: one short page every `orient` shows first, for
 * every person and every agent, so a standing rule ("update a task's status
 * as you go") can be changed for everybody in one edit.
 *
 * ## Where it lives, and who may change it
 *
 * `guides/agents.md` in the pinned workspace (`@context-lc`) — an ordinary
 * note in an ordinary bucket, so it keeps every property a note has: history,
 * export, the privacy manifest. There is no new store and no new permission.
 * The control plane already puts the pinned context in every account's
 * covered set at `member` (read-only, team tier; see
 * `apps/convex/functions/lib/pinnedContext.ts`), so the people who can edit
 * this are exactly the people who can write `@context-lc`: staff.
 *
 * ## It is read with the caller's own reach, never a service credential
 *
 * The note is fetched through the same `openContext` hop orient already makes
 * for sibling front pages, and filtered through that context's own
 * `privacy.md` at the caller's clearance there. So orient never shows anybody
 * a word `read_note` would refuse them, a note the manifest holds back from
 * members stays with the people who can see it, and a deployment with no
 * pinned context (every self-hosted one) simply has no section.
 *
 * ## Bounded, because it is prepended to every session
 *
 * Fifty lines, and a character cap behind that for the one enormous line.
 * Past either, it is cut and says where the whole note is — cut, never dropped,
 * the rule the front page follows.
 */

import { canSee } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { loadPrivacyState } from "../privacy/state.js";

/** The pinned workspace, addressed as a tool call would address it: a contract Tex reads too. */
import { PINNED_CONTEXT_NAME } from "../../../../packages/shared/src/texContract/pinnedContext.cjs";
export { PINNED_CONTEXT_NAME };
export const GLOBAL_ORIENT_PATH = "guides/agents.md";
export const GLOBAL_ORIENT_LINE_CAP = 50;
export const GLOBAL_ORIENT_CHAR_CAP = 6_000;

export function withoutFrontmatter(text) {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

export function capGlobalNote(raw) {
  const text = withoutFrontmatter(raw).trim();
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  let shown = lines.slice(0, GLOBAL_ORIENT_LINE_CAP).join("\n");
  let cut = lines.length > GLOBAL_ORIENT_LINE_CAP;
  if (shown.length > GLOBAL_ORIENT_CHAR_CAP) {
    shown = shown.slice(0, GLOBAL_ORIENT_CHAR_CAP);
    cut = true;
  }
  return cut
    ? `${shown}\n\n[truncated — read the whole thing with read_note("${GLOBAL_ORIENT_PATH}") ` +
        `and context: "${PINNED_CONTEXT_NAME}"]`
    : shown;
}

async function readFrom(path, shape, store, scope, rules, overrides) {
  if (!canSee(path, scope, rules, overrides)) return null;
  const object = await getWithLegacyFallback(store, path);
  if (!object) return null;
  return shape(await object.text());
}

/**
 * The capped note, or `null` — absent, held back, unreachable, or no pinned
 * context. Never throws: a Context.LC-wide note that fails must not cost
 * anybody their own orientation.
 *
 * `here` is the context being oriented. When it *is* the pinned one, its own
 * store and clearance answer; otherwise `openPinned` makes the hop. It is
 * `store.openPinnedContext`, which `route.js` binds to the session store's
 * `openContext` for this one name only — and hands on to an addressed store,
 * so an orient into `@other` still carries the note without that store
 * gaining a general opener.
 */
export async function readGlobalOrientNote({ contexts, openPinned, here }) {
  return readPinnedNote({ contexts, openPinned, here }, GLOBAL_ORIENT_PATH, capGlobalNote);
}

/**
 * Any one note from the pinned workspace, read exactly as the global note is:
 * through the caller's own reach and that context's `privacy.md`, shaped by
 * `shape`, and `null` for every way it can be missing. The assistant's
 * production setups (`agent/production.js`) are read this way too.
 */
export async function readPinnedNote({ contexts, openPinned, here }, path, shape) {
  try {
    const current = (contexts || []).find((entry) => entry.current);
    if (current?.name === PINNED_CONTEXT_NAME && here) {
      return await readFrom(path, shape, here.store, here.scope, here.rules, here.overrides);
    }
    if (!(contexts || []).some((entry) => entry.name === PINNED_CONTEXT_NAME)) return null;
    if (typeof openPinned !== "function") return null;
    const opened = await openPinned();
    const privacy = await loadPrivacyState(opened.store);
    if (privacy.error) return null;
    return await readFrom(path, shape, opened.store, opened.session.scope, privacy.rules, privacy.overrides);
  } catch {
    return null;
  }
}

/**
 * One note in `@context-lc`, shaped, or `null`. Every Tex turn reads it through Tex's own read-only door to the pin
 * first, whoever the person is and wherever the turn runs (`agent/session.js` `sessionForSetup`): the person's own reach
 * there sees no staff note for a pin reader or a group chat, and Tex then ran on its built-in words without saying
 * so (2026-10-23 to 26, and 2026-10-31 to 2026-11-02). The person's own reach is the fallback, for a caller with no
 * door (the console) and for a door that could not be opened.
 */
export async function readPinnedSetupNote(store, session, path, shape) {
  if (typeof store.openPinnedSetup === "function") {
    const { read, step, judged = null } = await readThroughSetupDoor(store.openPinnedSetup, path, shape);
    if (read !== null) return read;
    // Which step came back empty, and for which setup note: "absent" is a note the pin does not hold (as for a skill
    // name the setup never had), every other step is the door failing (t_t3le, 2026-12-09: previews missed every
    // read and the log could not say why). The path is only ever a setup path, never a person's note.
    console.log(
      JSON.stringify({
        event: "tex_setup_door_missed",
        workspace: session?.workspaceId ?? null,
        client: session?.actorClientId ?? null,
        step,
        path: SETUP_LOG_PATH.test(String(path)) ? path : null,
        ...(judged !== null && SETUP_LOG_PATH.test(String(path)) ? { judged } : {}),
      }),
    );
  }
  return await readPinnedNote(await pinnedReach(store, session), path, shape);
}

/** A path the miss log may name: only under the setup's own folders. */
const SETUP_LOG_PATH = /^ai\/(?:production|agents|setups)\/[A-Za-z0-9_./-]{1,160}$/;

/**
 * One read through Tex's setup door, as `readPinnedNote` reads it, with the step that came back empty: `open` (the
 * door threw), `rules` (the opened store holds no access rules), `hidden` (`canSee` refused it), `absent` (no
 * note at that path), `shape` (the note read but shaped to nothing), or `error`.
 */
async function readThroughSetupDoor(openPinned, path, shape) {
  let opened;
  try {
    opened = await openPinned();
  } catch {
    return { read: null, step: "open" };
  }
  try {
    const privacy = await loadPrivacyState(opened.store);
    if (privacy.error) return { read: null, step: "rules" };
    if (!canSee(path, opened.session.scope, privacy.rules, privacy.overrides)) {
      // What the door judged by, for this setup note: the narrowed folder rules (setup folders only) and the note's own
      // exception, if any. Rules and paths, never a note's words.
      const folders = (privacy.rules || []).map((rule) => `${rule.prefix}=${rule.vis}`).slice(0, 12);
      const own = typeof privacy.overrides?.get === "function" ? (privacy.overrides.get(path) ?? null) : null;
      const notes = typeof privacy.overrides?.size === "number" ? privacy.overrides.size : null;
      return { read: null, step: "hidden", judged: { scope: opened.session.scope ?? null, folders, own, notes } };
    }
    const object = await getWithLegacyFallback(opened.store, path);
    if (!object) return { read: null, step: "absent" };
    const read = shape(await object.text());
    return { read: read ?? null, step: read === null || read === undefined ? "shape" : null };
  } catch {
    return { read: null, step: "error" };
  }
}

/**
 * The reach a note in `@context-lc` is read with, for this caller: its own
 * store and clearance when the turn runs inside the pinned workspace, otherwise
 * the hop `openPinnedContext` makes.
 */
async function pinnedReach(store, session) {
  const current = (store.contexts || []).find((entry) => entry.current);
  let here = null;
  if (current?.name === PINNED_CONTEXT_NAME) {
    const privacy = await loadPrivacyState(store);
    if (!privacy.error) here = { store, scope: session.scope, rules: privacy.rules, overrides: privacy.overrides };
  }
  return { contexts: store.contexts, openPinned: store.openPinnedContext, here };
}
