/**
 * `POST /files/write`: the app saving a whole note, written by the gateway into the note's workspace object as an AI
 * client's save is, with no control plane on the way (`docs/decisions/storage-and-credentials/app-saves-through-gateway.md`,
 * decided by the owner, 2026-11-24).
 *
 * Until then every whole-note save the app made (a new note, the offline outbox's drain, a folder list, a task) went
 * through the control plane's `files.writeNote`, so a note's text passed through Convex on its way to the object.
 *
 * It keeps that action's rules exactly, because the offline outbox depends on them (`queuedWrite.ts` in the app):
 *
 *  - over a note edited live, the save is the editor's whole-text replacement, merged from the exact version it was
 *    typed against (`replaceLiveText`, as `/collaboration` does), so an edit typed offline is merged, not refused;
 *  - no `expectedEtag` is a create, and a conflict if anything is there now; a version for a note that is gone is a
 *    conflict with no current version; a conflict names the note's current version, as `files.writeNote` does;
 *  - a new note takes its folder's access, and a team reader creates only in a folder open to them.
 *
 * Every save is settled here (SUPA-93, 2027-01-01). Until then a locked note, a form, a file that isn't Markdown, Tex's
 * folder, a group's folder and each refusal were handed back to the control plane, which saved them itself. What nobody
 * edits live is saved by `storedNoteWrite.js`. A note the reader may not see answers as a missing one. Only a workspace
 * whose notes are not in its object answers 409 `not_object`, and the app keeps the words and asks again.
 *
 * A save carrying `pressedAt` is a link's new note (SUPA-416): the workspace object makes it once however often it is
 * sent (`workspaceStore/linkedCreate.js`), and a repeat answers 409 `LINKED_REPEAT`, saying nothing about the note.
 *
 * First-party only, as `/approvals` is: the console's own client (`context_console`). An AI client saves with
 * `write_note`, whose gates are for a model's call. The body names the workspace, and a session for any other is
 * refused, so a queue filed under one workspace can never be written into another.
 */

import { announceCommittedToPresence, announceWriteToPresence, presenceActor } from "./presence.js";
import { propertyEdit } from "../../../../packages/sdk/propertyEdit.js";
import { noteWriteTarget, replaceSelectedNote } from "../../../../packages/sdk/identity.js";
import { replaceLiveText } from "./collaborationInObject.js";
import { MAX_COLLABORATION_NOTE_BYTES } from "./collaborationHttp.js";
import { isFiledRecording } from "../../../../packages/meetings/src/note.js";
import { canSee, effectiveVisibility, isPlumbing, PRIVACY_KEY, visibilityOf } from "../privacy/engine.js";
import { isEncryptedNote } from "../encryption/format.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { byteSize } from "../notes/format.js";
import { normalizePath } from "../notes/paths.js";
import { isPressTime } from "../store/noteIdKeys.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { loadPrivacyState } from "../privacy/state.js";
import { parseFormBlocks } from "../forms.js";
import { nameTwinRefusal } from "../tree/twins.js";
import { jobOfName, jobPath } from "../../../../packages/shared/src/folderRoles.cjs";
import { seatChangeRefusal } from "../tools/notes/personSeat.js";
import { POSITION_READ_ONLY, positionMemoryEdit } from "../tools/notes/positionMemorySave.js";
import { frontMatterChanged } from "../activity/changes.js";
import { recordChange } from "../activity/record.js";
import { stampAfterQuiet } from "../notes/dateStamp.js";
import { writeSheet } from "./sheetWrite.js";
import { editedLive, full, later, lockRefusal, missing, refused, tooLarge, twinned, writeOver } from "./storedNoteWrite.js";
import { ensureFormResponseFiles } from "../tools/forms/responses.js";
import { afterAppSave } from "../apps/editHooks.js";
import { callToolForSession } from "../tools/session.js";
import { memoGate, memoWho } from "../mail/memo.js";
import { isNotePath, isSheetPath } from "../../../../packages/shared/src/fileKinds.cjs";
import { mayEditNote, namedToEdit, VIEW_ONLY } from "../privacy/noteEdit.js";
import { touchesBotsTotal } from "../tools/botsTotalGuard.js";
import { inlineMockRefusal } from "../../../../packages/shared/src/htmlMocks.cjs";

export const NOTE_WRITE_PATH = "/files/write";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

/** A name under which Tex's own stores keep things (`tex/<owner>/…`): never a file's, whatever kind it is. */
const TEX_STORE_NAME = /^tex\/(?:person|chat|bot):/i;

const MAX_PATH = 1024;
const MAX_ETAG = 512;
/** The note itself, its JSON quoting, and the two short fields beside it. */
const MAX_BODY_BYTES = MAX_COLLABORATION_NOTE_BYTES * 2 + 8 * 1024;

/** The control plane's own words for each conflict (`apps/convex/functions/lib/fileOps/writing.ts`), so the app's
 * outbox and editor say what they said before. */
export const CONFLICT_MESSAGES = Object.freeze({
  exists: "A file already exists at that path. Reload to see it.",
  gone: "That file was deleted somewhere else while you were editing it.",
  changed: "That file changed somewhere else while you were editing it.",
});
const UNSAFE_MESSAGE = "This note cannot be saved safely for collaborative editing.";

/** The engine's refusals that mean "the note moved on" (`fileOps/writing.ts` lists the same). */
const CONFLICT_CODES = new Set(["BASE_MISSING", "CONFLICT", "GENERATION_MISMATCH", "SEAL_CONFLICT", "CONCURRENT_WRITE"]);
const UNSAFE_CODES = new Set(["UNSUPPORTED_STORAGE", "STORAGE_WRITE_FAILED", "CORRUPT_STATE"]);

/** A save that posts in a memo, or changes one, from someone who may not: the app shows the words. */
const refusedMemo = (message) => json({ error: "forbidden", code: "MAIL_READ_ONLY", message }, 403);
const refusedSeat = (message) => json({ error: "forbidden", code: "SEAT_READ_ONLY", message }, 403);
/** A value an app's own CSV file can't hold (`sheetWrite.js`): said in words. */
const refusedSheet = (message) => json({ error: "invalid_request", code: "SHEET_VALUE", message }, 422);
const refusedView = () => json(VIEW_ONLY, 403);
const refusedPosition = (message) => json({ error: "forbidden", code: POSITION_READ_ONLY, message }, 403);

const conflict = (reason, currentEtag) =>
  json({ error: "conflict", code: "CONFLICT", message: CONFLICT_MESSAGES[reason], ...(typeof currentEtag === "string" ? { currentEtag } : {}) }, 409);

const editorsOnly = (message = "Only an editor of this workspace can do that.") => refused(403, "forbidden", "INSUFFICIENT_ROLE", message);

/** This workspace's notes are not in its object, so nothing here can save one. The app keeps the words. */
function notServed(store) {
  console.log(JSON.stringify({ event: "app_save_not_served", reason: "not_object", workspaceId: store?.actor?.workspaceId ?? null }));
  return json({ error: "not_object" }, 409);
}

async function readBody(request) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/** The body, checked field by field; unknown keys are refused, so nothing rides along. */
function parse(body) {
  if (Object.keys(body).some((key) => !["workspaceId", "path", "text", "expectedEtag", "pressedAt", "onlyCurrent", "expectedNoteId", "unlock"].includes(key))) return null;
  const { workspaceId, path, text, expectedEtag, pressedAt, onlyCurrent, expectedNoteId, unlock } = body;
  if (onlyCurrent === true ? typeof expectedNoteId !== "string" || !expectedNoteId || expectedNoteId.length > 64 : expectedNoteId !== undefined) return null;
  if (onlyCurrent !== undefined && (onlyCurrent !== true || expectedEtag === undefined)) return null;
  // Taking a passphrase lock off is its own ask, never a cell's or a link's, and only over the version that was read.
  if (unlock !== undefined && (unlock !== true || expectedEtag === undefined || onlyCurrent !== undefined)) return null;
  if (typeof workspaceId !== "string" || workspaceId === "" || workspaceId.length > 128) return null;
  if (typeof path !== "string" || path.length > MAX_PATH || path.includes("\0")) return null;
  if (typeof text !== "string") return null;
  if (expectedEtag !== undefined && (typeof expectedEtag !== "string" || expectedEtag === "" || expectedEtag.length > MAX_ETAG)) return null;
  // A link's press is a create's alone, so it never travels with a version.
  if (pressedAt !== undefined && (!isPressTime(pressedAt) || expectedEtag !== undefined)) return null;
  const normalized = normalizePath(path);
  if (!normalized) return null;
  // `sentPath` is the name as the app sent it, which a link's id is made from on both routes.
  const linked = pressedAt === undefined ? {} : { pressedAt, sentPath: path };
  return { workspaceId, path: normalized, text, onlyCurrent, expectedNoteId, unlock: unlock === true, ...(expectedEtag === undefined ? {} : { expectedEtag }), ...linked };
}

/**
 * Where a new note at `path` belongs: the app names a built-in folder by its default name (`inbox/meetings/…`,
 * `convexGateway.ts` in the app), and the folder doing that job may be `0-inbox` or renamed (`jobPath`). Null when the object
 * didn't say: a note made on a guess would be the second Inbox `nameTwinRefusal` refuses.
 */
async function jobHome(client, path) {
  const slash = path.indexOf("/");
  if (slash < 0 || jobOfName(path.slice(0, slash)) === null) return path;
  const jobs = await client.factRows({ ask: "jobs" }).catch(() => null);
  if (jobs === null) return null;
  // An object that keeps no folder facts has no jobs to go by; the twin check still reads the names.
  return jobs.served === true && jobs.jobs && Array.isArray(jobs.roots) ? jobPath(jobs, path) : path;
}

/** What `files.writeNote` answers (`writtenValidator`), so nothing past the app's call changes. */
const written = (path, etag, text, { conflictCheck = "conditional", forms = { created: [], occupied: [] } } = {}) =>
  json({ kind: "written", path, etag, bytes: byteSize(text), conflictCheck, forms });

/**
 * The answers file of each form in a note just saved, made on its author's save as `write_note` makes it: who answers may
 * not create a file. The note is already saved, so a file that could not be made never fails it.
 */
async function seedForms(store, session, { rules, overrides }, path, text) {
  const blocks = isNotePath(path) && !isEncryptedNote(text) ? parseFormBlocks(text) : [];
  if (blocks.length === 0) return {};
  try {
    return { forms: await ensureFormResponseFiles(store, session.scope, rules, overrides, blocks, path, {
      // Where this person could make the file themselves: a group's own folder too, which `write_note` leaves out.
      mayCollect: (at) => canSee(at, session.scope, rules, overrides, session.grantedGroups) && opensTo(session, visibilityOf(at, rules)),
    }) };
  } catch {
    return {};
  }
}

/** A save the store itself refuses, in words the person is shown; null for a failure. Nothing was written. */
function storeRefusal(error) {
  if (error?.name === "NoteCapReached") return full(error);
  if (error?.code === "MAIL_READ_ONLY") return refusedMemo(String(error.message));
  if (error?.code === "SEAT_READ_ONLY") return refusedSeat(String(error.message));
  return error?.code === "READ_ONLY_ROW" ? refusedView() : null;
}

/** One save, whatever its path through `saveNote`: what the store refuses is said, and only a failure is thrown. */
export async function handleNoteWrite(request, store, session) {
  try {
    return await saveNote(request, store, session);
  } catch (error) {
    const said = storeRefusal(error);
    if (said === null) throw error;
    return said;
  }
}

/**
 * Serves one save for `session` on `store`, the request's own store (`objectReading` names the workspace's object
 * and its home). `route.js` has already checked the write scope; it is checked again here, so this function is safe
 * on its own.
 */
async function saveNote(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) {
    return json({ error: "forbidden", error_description: "Only the Context app saves here; an AI client saves with write_note." }, 403);
  }
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const asked = parse(body);
  if (asked === null) return json({ error: "invalid_request" }, 400);
  // The workspace the app filed this save under, and the one this session acts in, must be the same one. Checked
  // before anything else is read, so a save sent to the wrong address learns nothing and writes nothing.
  if (asked.workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);

  const { expectedEtag } = asked;
  let { path, text } = asked;
  // Without the write scope, only what somebody named this person to edit (`noteEdit.js`), before anything else is read.
  if (!hasScope(session, SCOPE_WRITE)) {
    if (!namedToEdit(session)) return json({ error: "forbidden" }, 403);
    const held = await loadPrivacyState(store);
    if (held.error || !canSee(path, session.scope, held.rules, held.overrides, session.grantedGroups) || !mayEditNote(session, path, held.rules, held.overrides)) return json({ error: "forbidden" }, 403);
  }
  if (touchesBotsTotal(path) && session.role !== "owner") {
    return json({ error: "forbidden", code: "OWNER_ONLY", message: "Only a workspace owner can change the bots' daily total." }, 403);
  }
  if (path.toLowerCase() === PRIVACY_KEY) {
    return refused(403, "forbidden", "PRIVACY_MANIFEST_READ_ONLY", "privacy.md is generated from your visibility settings. Change a file or folder's visibility instead of editing it.");
  }
  if (isPlumbing(path) || TEX_STORE_NAME.test(path)) return json({ error: "invalid_path" }, 400);
  // The same refusal `write_note` gives, in the same words, before anything is read (`htmlMocks.cjs`).
  const mockRefusal = isNotePath(path) ? inlineMockRefusal(text) : null;
  if (mockRefusal) return json({ error: "invalid_request", code: "MOCK_TOO_LARGE", message: mockRefusal }, 422);
  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || reading.home !== "object") return notServed(store);
  // Before anything is judged, so a new note is judged, made and answered where it lands.
  if (expectedEtag === undefined) {
    path = await jobHome(reading.client, path);
    if (path === null) return asked.pressedAt === undefined ? json({ error: "unavailable" }, 503) : later();
  }
  // A position's records are written by whoever acts for it in the chart now, and signed, as an agent's save is
  // (`positionMemorySave.js`, SUPA-235).
  const memory = await positionMemoryEdit(store, path, text);
  if (memory?.refusal) return refusedPosition(memory.refusal);
  if (memory) text = memory.sign(text);
  if (asked.onlyCurrent && text !== asked.text) return conflict("changed");
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  const { rules, overrides } = privacy;
  // Judged on the path alone, before anything about the note is looked up: held back and missing answer alike.
  if (!canSee(path, session.scope, rules, overrides, session.grantedGroups)) return missing();
  if (!mayEditNote(session, path, rules, overrides)) return refusedView();
  if (byteSize(text) > MAX_COLLABORATION_NOTE_BYTES) return tooLarge(MAX_COLLABORATION_NOTE_BYTES);
  // Somebody only named to edit changes the words there, and nothing else: no lock taken off, no form, whose answers are a
  // new file, and no new file (`create`).
  if (!hasScope(session, SCOPE_WRITE)) {
    if (asked.unlock || asked.pressedAt !== undefined) return editorsOnly();
    if (parseFormBlocks(text).length > 0) return editorsOnly("Only an editor of this workspace can save a note with a form in it.");
  }
  if (isSheetPath(path) && !asked.onlyCurrent && asked.pressedAt === undefined && !asked.unlock) {
    return await writeSheet(store, session, rules, overrides, { path, text, expectedEtag }, { conflict, written, refusedSheet, refusedMemo, editorsOnly });
  }
  // A link makes a note and a cell edits one; neither is a save of another kind of file.
  if (!isNotePath(path) && (asked.onlyCurrent || asked.pressedAt !== undefined)) return json({ error: "invalid_path" }, 400);

  // Before anything about the name is looked up: a repeat is answered alike whatever became of the note.
  if (asked.pressedAt !== undefined && ownTier(visibilityOf(path, rules))) return await createLinked(store, session, rules, overrides, { path, text, sentPath: asked.sentPath, pressedAt: asked.pressedAt });
  if (asked.onlyCurrent) {
    const target = await noteWriteTarget(store, path, asked.expectedNoteId);
    if (!target) return conflict("changed");
    store = target;
  }
  const stored = await getWithLegacyFallback(store, path);
  // Only the person may move their own delegate seat, from the app as from an agent (`personSeat.js`, SUPA-194).
  if (stored === null) {
    const seatRefused = await seatChangeRefusal(store, path, text, null);
    if (seatRefused) return refusedSeat(seatRefused);
  }
  if (stored === null && (asked.onlyCurrent || asked.unlock)) return conflict("gone");
  if (stored === null && !hasScope(session, SCOPE_WRITE)) return editorsOnly();
  if (stored === null) return await create(store, session, rules, overrides, { path, text, expectedEtag });
  const storedText = await stored.text();
  const locked = lockRefusal(asked, storedText, stored.etag);
  if (locked) return locked;
  const live = editedLive(store, path, storedText, MAX_COLLABORATION_NOTE_BYTES);
  if (expectedEtag === undefined) return conflict("exists", stored.etag);
  if (asked.onlyCurrent && (!live || isEncryptedNote(text) || !propertyEdit.matchesCell(storedText, text))) return conflict("changed");
  const seatRefused = await seatChangeRefusal(store, path, text, storedText);
  if (seatRefused) return refusedSeat(seatRefused);
  // A memo: only its area's owner or delegate posts in it, or turns it on or off (`mail/memo.js`).
  // TODO(memo): the object checks this too (`workspaceStore/memoCheck.js`); goes with the `served: false` fallback.
  const memo = isEncryptedNote(storedText) ? null : await memoGate(store, { path, stored: storedText, next: text, who: memoWho(store) });
  if (memo) return refusedMemo(memo);
  if (!live || isEncryptedNote(text)) return await saveUnmerged(store, session, { rules, overrides }, asked, text, stored, storedText, live);

  let result;
  try {
    // Merged from the version the app read, inside the note's object (`collaborationInObject.js`).
    const replace = asked.onlyCurrent ? replaceSelectedNote : replaceLiveText;
    result = await replace(store, path, { expectedEtag, text });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "WRITE_BUDGET_EXCEEDED") return json({ error: "write_budget_exceeded", code }, 429);
    if (CONFLICT_CODES.has(code)) return conflict("changed", stored.etag);
    // The workspace object's own memo and seat checks (`workspaceStore/memoCheck.js`) are refusals, never a retry.
    const said = storeRefusal(error);
    if (said) return said;
    if (UNSAFE_CODES.has(code)) return json({ error: "unsafe", code: "STORAGE_UNSAFE", message: UNSAFE_MESSAGE }, 503);
    // Anything else (a note moved on the way, a malformed answer): nothing was written, and the app sends it again.
    return json({ error: "unavailable" }, 503);
  }
  if (typeof result?.text !== "string" || typeof result?.etag !== "string") return json({ error: "unavailable" }, 503);
  if (result.text !== storedText) {
    const visibility = effectiveVisibility(path, rules, overrides);
    await recordChange(store, "update_note", session.scope, [path], {
      etag: result.etag,
      visibility,
      team_visible: visibility === "team",
      content_bytes: byteSize(result.text),
      previous_bytes: byteSize(storedText),
      ...(frontMatterChanged(storedText, result.text) ? { front_matter_changed: true } : {}),
    });
  }
  await announceCommittedToPresence(store, path, result);
  if (!asked.onlyCurrent && result.text !== storedText) stampAfterQuiet(store, path, result, storedText, Date.now());
  if (!asked.onlyCurrent || result.text !== storedText) {
    afterAppSave(store, session, {
      path, committed: result, previous: storedText, callTool: callToolForSession,
      mode: asked.onlyCurrent ? "selected" : "whole",
      access: asked.onlyCurrent ? null : { scope: session.scope, rules, overrides, tier: effectiveVisibility(path, rules, overrides) },
    });
  }
  return written(path, result.etag, result.text, asked.onlyCurrent ? {} : await seedForms(store, session, { rules, overrides }, path, result.text));
}

/** A save nobody else's typing is merged into: a locked note, a lock put on or taken off, or a file with no history. */
async function saveUnmerged(store, session, access, asked, text, stored, storedText, live) {
  const { path, expectedEtag, unlock } = asked;
  const put = await writeOver(store, { path, text, expectedEtag }, stored, { live, conflict });
  if (put.refusal) return put.refusal;
  const visibility = effectiveVisibility(path, access.rules, access.overrides);
  const sealing = isEncryptedNote(text) && !isEncryptedNote(storedText);
  await recordChange(store, unlock ? "decrypt_note" : sealing ? "encrypt_note" : "update_note", session.scope, [path], {
    etag: put.etag,
    visibility,
    team_visible: visibility === "team",
    content_bytes: byteSize(text),
    previous_bytes: byteSize(storedText),
    ...(unlock || sealing ? { encrypted: sealing } : {}),
  });
  return written(path, put.etag, text, { conflictCheck: put.conflictCheck, ...(await seedForms(store, session, access, path, text)) });
}

/** A folder held to a group or to named people isn't a tier a create can name: the note's row takes the folder's own access. */
const ownTier = (inherited) => inherited === "private" || inherited === "team";

/** Whether a new note here would be this person's to read: an exact rule left by a trashed one opens no held-back folder. */
const opensTo = (session, inherited) => session.scope === "private" || inherited === "team" || session.grantedGroups?.has(inherited) === true;

/** A new note: its folder's access, a conditional create, and the change recorded as a save from the app. */
async function create(store, session, rules, overrides, { path, text, expectedEtag }) {
  if (expectedEtag !== undefined) return conflict("gone");
  const memo = await memoGate(store, { path, stored: null, next: text, who: memoWho(store) });
  if (memo) return refusedMemo(memo);
  const inherited = visibilityOf(path, rules);
  if ((inherited !== "private" || effectiveVisibility(path, rules, overrides) !== "private") &&
      isFiledRecording(path, text)) {
    return refused(409, "not_private", "MEETING_PRIVACY_REQUIRED", "Check sharing for Meetings and its month folder. Both must be private.");
  }
  if (!opensTo(session, inherited)) return missing();
  // `projects/x.md` beside `Projects/`: the refusal names the twin. A tree that can't answer doesn't hold up the save.
  const twin = await nameTwinRefusal(store, session.scope, rules, overrides, path).catch(() => null);
  if (twin) return twinned(twin);

  let put;
  try {
    // No access is pinned on it: it takes its folder's, as the control plane's save left it (`tier` lets the object
    // adopt the row; `store/objectLookup.js`).
    const tier = ownTier(inherited) ? { tier: inherited } : {};
    put = await store.put(path, text, { ...(store.capabilities?.conditionalCreate === true ? { onlyIf: { absent: true } } : {}), ...tier });
  } catch (error) {
    if (error?.name === "NoteCreateRaced") return conflict("exists", typeof error.currentEtag === "string" ? error.currentEtag : undefined);
    throw error;
  }
  if (!put) {
    const there = await getWithLegacyFallback(store, path).catch(() => null);
    return conflict("exists", there?.etag);
  }
  return await created(store, session, rules, overrides, path, text, put);
}

/** A link's new note (SUPA-416): the folder's own checks as a create's, then the object's once-only create. */
async function createLinked(store, session, rules, overrides, { path, text, sentPath, pressedAt }) {
  const memo = await memoGate(store, { path, stored: null, next: text, who: memoWho(store) });
  if (memo) return refusedMemo(memo);
  const inherited = visibilityOf(path, rules);
  if (!opensTo(session, inherited)) return missing();
  // A twin by case stops a new note, never a repeat: the object is told, and answers a repeat first.
  const twin = await nameTwinRefusal(store, session.scope, rules, overrides, path).catch(() => null);
  // No once-only create here: sent again later, never as an ordinary one, which could make the note twice.
  if (typeof store.createLinked !== "function") return later();
  const answer = await store.createLinked({ path, identityPath: sentPath, pressedAt, text, tier: inherited, at: Date.now(), ...(twin ? { twinned: true } : {}) });
  if (answer?.outcome === "repeat") return json({ error: "linked_repeat", code: "LINKED_REPEAT" }, 409);
  if (answer?.outcome === "taken") return conflict("exists", answer.etag);
  if (answer?.outcome === "refused") {
    return answer.code === "SEAT_READ_ONLY" ? refusedSeat(String(answer.message)) : refusedMemo(String(answer.message));
  }
  if (answer?.outcome === "twin" && twin) return twinned(twin);
  if (answer?.outcome !== "created") return later();
  return await created(store, session, rules, overrides, path, text, { etag: answer.etag, noteId: answer.noteId });
}

/** What follows a note made by this route: the change recorded, indexed, shown and stamped. */
async function created(store, session, rules, overrides, path, text, put) {
  const visibility = effectiveVisibility(path, rules, overrides);
  const checked = { conflictCheck: store.capabilities?.conditionalCreate === true ? "conditional" : "read-compare" };
  await recordChange(store, "create_note", session.scope, [path], {
    etag: put.etag,
    visibility,
    team_visible: visibility === "team",
    content_bytes: byteSize(text),
  });
  if (!isNotePath(path)) return written(path, put.etag, text, checked);
  await announceWriteToPresence(store, { path, noteId: put.noteId, content: text, etag: put.etag, actor: await presenceActor(store.actor) });
  afterAppSave(store, session, {
    path, mode: "whole", committed: { text, etag: put.etag }, previous: null,
    access: { scope: session.scope, rules, overrides, tier: visibility }, callTool: callToolForSession,
  });
  return written(path, put.etag, text, { ...checked, ...(await seedForms(store, session, { rules, overrides }, path, text)) });
}
