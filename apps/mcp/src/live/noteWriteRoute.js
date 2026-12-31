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
 * What this route does not settle answers 409 `not_object`, and the app makes the control plane's call as before: a
 * workspace whose notes are not in its object, a note the reader may not see (the same
 * answer whether or not it exists), an encrypted note or an envelope, a note that is not collaborative Markdown, a
 * form, Tex's folder, a group's folder, a name twinned by case. Each logs a reason, never a path.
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
import { eligible as collaborationEligible, supported as collaborationSupported } from "@context/collaboration";
import { isFiledRecording } from "../../../../packages/meetings/src/note.js";
import { canSee, effectiveVisibility, isPlumbing, isTexKey, PRIVACY_KEY, visibilityOf } from "../privacy/engine.js";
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
import { seatChangeRefusal } from "../tools/notes/personSeat.js";
import { POSITION_READ_ONLY, positionMemoryEdit } from "../tools/notes/positionMemorySave.js";
import { inChatHome } from "../notes/chatHomeSeal.js";
import { projectWrittenNoteAfterResponse } from "../search/writeProjection.js";
import { frontMatterChanged } from "../activity/changes.js";
import { recordChange } from "../activity/record.js";
import { stampAfterQuiet } from "../notes/dateStamp.js";
import { writeSheet } from "./sheetWrite.js";
import { afterAppSave } from "../apps/editHooks.js";
import { callToolForSession } from "../tools/session.js";
import { memoGate, memoWho } from "../mail/memo.js";
import { isNotePath, isSheetPath } from "../../../../packages/shared/src/fileKinds.cjs";
import { touchesBotsTotal } from "../tools/botsTotalGuard.js";
import { inlineMockRefusal } from "../../../../packages/shared/src/htmlMocks.cjs";

export const NOTE_WRITE_PATH = "/files/write";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

const MAX_PATH = 1024;
const MAX_ETAG = 512;
/** The note itself, its JSON quoting, and the two short fields beside it. */
const MAX_BODY_BYTES = MAX_COLLABORATION_NOTE_BYTES * 2 + 8 * 1024;

/**
 * Whether a session may reach this route without `context:write`: a workspace `member` on the app's own client, whose
 * console grant `clampScopes` clamped to read. The object judges the one path (`ws.access.edit`); the route checks no
 * other write is opened by this.
 */
export function reachesMemberWriteDoor(session) {
  return (
    session?.role === "member" &&
    session?.actorClientId === CONSOLE_CLIENT_ID &&
    typeof session?.actorUserId === "string" &&
    session.actorUserId !== ""
  );
}

/** A canonical path: no empty, `.` or `..` segment and no backslash, as the control plane's member write requires
 * (`apps/convex/functions/lib/filesFns/memberWrite.ts` `isCanonicalPath`). */
function isCanonicalPath(path) {
  if (path === "" || path.includes("\\")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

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
/** A value an app's own CSV file can't hold (`sheetWrite.js`): said, never handed to the control plane, which doesn't check. */
const refusedSheet = (message) => json({ error: "invalid_request", code: "SHEET_VALUE", message }, 422);
const refusedPosition = (message) => json({ error: "forbidden", code: POSITION_READ_ONLY, message }, 403);
/** The control plane's refusal for a member with no edit grant on the row (`workspaceAuth.ts` `requireWorkspaceRole`). */
const refusedMember = () => json({ error: "forbidden", code: "INSUFFICIENT_ROLE", message: 'This action requires the "editor" role or higher.' }, 403);

/**
 * A member save the workspace object refused or could not judge yet at write/flush time: a judged denial is the
 * terminal `INSUFFICIENT_ROLE`, and "cannot tell yet" is a retryable `503 unavailable` (code-guide F4).
 */
function memberWriteAnswer(error, memberDoor) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  if (code === "MEMBER_EDIT_UNAVAILABLE") return json({ error: "unavailable" }, 503);
  if (code === "INSUFFICIENT_ROLE" && memberDoor) return refusedMember();
  return null;
}

const conflict = (reason, currentEtag) =>
  json({ error: "conflict", code: "CONFLICT", message: CONFLICT_MESSAGES[reason], ...(typeof currentEtag === "string" ? { currentEtag } : {}) }, 409);

/** Handed back to the control plane; the reason is logged and never sent, so the answer is the same for every one. */
function notServed(store, reason) {
  console.log(JSON.stringify({ event: "app_save_not_served", reason, workspaceId: store?.actor?.workspaceId ?? null }));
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
  if (Object.keys(body).some((key) => !["workspaceId", "path", "text", "expectedEtag", "pressedAt", "onlyCurrent", "expectedNoteId"].includes(key))) return null;
  const { workspaceId, path, text, expectedEtag, pressedAt, onlyCurrent, expectedNoteId } = body;
  if (onlyCurrent === true ? typeof expectedNoteId !== "string" || !expectedNoteId || expectedNoteId.length > 64 : expectedNoteId !== undefined) return null;
  if (onlyCurrent !== undefined && (onlyCurrent !== true || expectedEtag === undefined)) return null;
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
  return { workspaceId, path: normalized, canonical: isCanonicalPath(path), text, onlyCurrent, expectedNoteId, ...(expectedEtag === undefined ? {} : { expectedEtag }), ...linked };
}

/** What `files.writeNote` answers (`writtenValidator`), so nothing past the app's call changes. */
const written = (path, etag, text) =>
  json({ kind: "written", path, etag, bytes: byteSize(text), conflictCheck: "conditional", forms: { created: [], occupied: [] } });

/**
 * Serves one save for `session` on `store`, the request's own store (`objectReading` names the workspace's object
 * and its home). `route.js` has already checked the write scope; it is checked again here, so this function is safe
 * on its own. A workspace `member` reaches it only through the object's edit-grant door (`ws.access.edit`).
 */
export async function handleNoteWrite(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) {
    return json({ error: "forbidden", error_description: "Only the Context app saves here; an AI client saves with write_note." }, 403);
  }
  const memberDoor = session?.role === "member";
  if (memberDoor ? !reachesMemberWriteDoor(session) : !hasScope(session, SCOPE_WRITE)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const asked = parse(body);
  if (asked === null) return json({ error: "invalid_request" }, 400);
  // The workspace the app filed this save under, and the one this session acts in, must be the same one. Checked
  // before anything else is read, so a save sent to the wrong address learns nothing and writes nothing.
  if (asked.workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);

  const { path, expectedEtag } = asked;
  let { text } = asked;
  if (memberDoor) {
    // A member's only write is a whole-note update over a version they read, never a create or a linked note, with a
    // canonical path and no form block — the control plane's member rules (`lib/filesFns/memberWrite.ts`).
    if (!asked.canonical || asked.expectedEtag === undefined || asked.pressedAt !== undefined || parseFormBlocks(text).length > 0) {
      return refusedMember();
    }
    const reading = store?.objectReading ?? null;
    if (reading === null || reading.client === null) return json({ error: "unavailable" }, 503);
    // Where the notes do not live in their object the control plane's rows are live; the route's not_object hands it
    // there as before. Objects that hold them answer the edit grant here, from the rows they hold now.
    if (reading.home === "object") {
      if (reading.behind === true || typeof reading.client.grants?.memberEdit !== "function") return json({ error: "unavailable" }, 503);
      let allowed;
      try {
        allowed = await reading.client.grants.memberEdit({ userId: session.actorUserId, path });
      } catch {
        return json({ error: "unavailable" }, 503);
      }
      if (allowed?.unavailable === true) return json({ error: "unavailable" }, 503);
      if (allowed?.edit !== true) return refusedMember();
    }
  }
  if (touchesBotsTotal(path) && session.role !== "owner") {
    return json({ error: "forbidden", code: "OWNER_ONLY", message: "Only a workspace owner can change the bots' daily total." }, 403);
  }
  if (isPlumbing(path)) return json({ error: "invalid_path" }, 400);
  // The same refusal `write_note` gives, in the same words, before anything is read (`htmlMocks.cjs`).
  const mockRefusal = isNotePath(path) ? inlineMockRefusal(text) : null;
  if (mockRefusal) return json({ error: "invalid_request", code: "MOCK_TOO_LARGE", message: mockRefusal }, 422);
  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || reading.home !== "object" || reading.behind === true) return notServed(store, "not_object");
  // An object-home workspace's rows are the live ones; a member's save the object would not take is refused here,
  // never handed to the control plane's frozen copy (`the object answer is authoritative`). A non-object home was
  // handed back above, where the control plane's own rows still move.
  const unserved = (reason) => {
    if (!memberDoor) return notServed(store, reason);
    console.log(JSON.stringify({ event: "app_save_member_refused", reason, workspaceId: store?.actor?.workspaceId ?? null }));
    return refusedMember();
  };
  // A position's records are written by whoever acts for it in the chart now, and signed, as an agent's save is
  // (`positionMemorySave.js`, SUPA-235). Asked before any answer that hands the save to the control plane, a sheet's
  // included, so a refused save is said here and never made there.
  const memory = await positionMemoryEdit(store, path, text);
  if (memory?.refusal) return refusedPosition(memory.refusal);
  if (memory) text = memory.sign(text);
  if (asked.onlyCurrent && text !== asked.text) return conflict("changed");
  // Markdown and sheets: pictures and the old access file stay with the control plane's save.
  const sheet = isSheetPath(path) && !asked.onlyCurrent && asked.pressedAt === undefined;
  if ((!sheet && !path.endsWith(".md")) || path.toLowerCase() === PRIVACY_KEY) return unserved("not_markdown");
  // Tex's notes live in Tex's store, and a chat's home is sealed: both are the control plane's to route for now.
  if (/^tex\//i.test(path) || inChatHome(store, path)) return unserved("tex");
  if (isEncryptedNote(text)) return unserved("envelope");
  if (byteSize(text) > MAX_COLLABORATION_NOTE_BYTES) return unserved("too_large");
  // A form's response file is seeded by the control plane's save (`fileOps` `ensureFormResponseFiles`).
  if (parseFormBlocks(text).length > 0) return unserved("form");

  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  const { rules, overrides } = privacy;
  // Judged on the path alone, before anything about the note is looked up: held back and missing answer alike.
  if (!canSee(path, session.scope, rules, overrides, session.grantedGroups)) return memberDoor ? refusedMember() : notServed(store, "hidden");

  if (sheet) {
    try {
      return await writeSheet(
        store,
        session,
        rules,
        overrides,
        { path, text, expectedEtag, ...(memberDoor ? { memberEdit: { userId: session.actorUserId, path } } : {}) },
        { conflict, notServed: unserved, written, refusedSheet },
      );
    } catch (error) {
      if (error?.code === "INSUFFICIENT_ROLE" && memberDoor) return unserved("member_edit_refused");
      const mapped = memberWriteAnswer(error, memberDoor);
      if (mapped !== null) return mapped;
      throw error;
    }
  }

  // Before anything about the name is looked up: a repeat is answered alike whatever became of the note.
  if (asked.pressedAt !== undefined) return await createLinked(store, session, rules, overrides, { path, text, sentPath: asked.sentPath, pressedAt: asked.pressedAt });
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
  if (stored === null && asked.onlyCurrent) return conflict("gone");
  if (stored === null) return await create(store, session, rules, overrides, { path, text, expectedEtag });
  if (isTexKey(stored.key)) return unserved("tex");
  const storedText = await stored.text();
  if (isEncryptedNote(storedText)) return unserved("encrypted");
  if (!collaborationSupported(store) || !collaborationEligible(path, storedText) || byteSize(storedText) > MAX_COLLABORATION_NOTE_BYTES) {
    return unserved("not_collaborative");
  }
  if (expectedEtag === undefined) return conflict("exists", stored.etag);
  if (asked.onlyCurrent && !propertyEdit.matchesCell(storedText, text)) return conflict("changed");
  const seatRefused = await seatChangeRefusal(store, path, text, storedText);
  if (seatRefused) return refusedSeat(seatRefused);
  // A memo: only its area's owner or delegate posts in it, or turns it on or off (`mail/memo.js`).
  // TODO(memo): the object checks this too (`workspaceStore/memoCheck.js`); goes with the `served: false` fallback.
  const memo = await memoGate(store, { path, stored: storedText, next: text, who: memoWho(store) });
  if (memo) return refusedMemo(memo);

  let result;
  try {
    // Merged from the version the app read, inside the note's object (`collaborationInObject.js`). A member's save
    // carries who is saving, so the object re-checks the edit grant as it flushes (`collabReplace.js`).
    const replace = asked.onlyCurrent ? replaceSelectedNote : replaceLiveText;
    result = await replace(store, path, { expectedEtag, text, ...(memberDoor ? { memberEdit: { userId: session.actorUserId } } : {}) });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "WRITE_BUDGET_EXCEEDED") return json({ error: "write_budget_exceeded", code }, 429);
    if (CONFLICT_CODES.has(code)) return conflict("changed", stored.etag);
    // The workspace object's own memo check (`workspaceStore/memoCheck.js`): said, never handed back to be saved elsewhere.
    if (code === "MAIL_READ_ONLY") return refusedMemo(String(error.message));
    if (code === "SEAT_READ_ONLY") return refusedSeat(String(error.message));
    // "Cannot tell yet" at the object's flush (a narrowing mark still open, access unsettled): retryable, not a
    // terminal refusal the app would park as rejected.
    if (code === "MEMBER_EDIT_UNAVAILABLE") return json({ error: "unavailable" }, 503);
    if (code === "INSUFFICIENT_ROLE" && memberDoor) return unserved("member_edit_refused");
    if (UNSAFE_CODES.has(code)) return json({ error: "unsafe", code: "STORAGE_UNSAFE", message: UNSAFE_MESSAGE }, 503);
    // Anything else (a note moved on the way, a malformed answer) is the control plane's to answer, as it did before;
    // for an object-home member the object's answer is final, so it is refused here instead.
    if (code !== "") return unserved("engine_refused");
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
    await projectWrittenNoteAfterResponse(store, { path, content: result.text, version: result.etag, visibility });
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
  return written(path, result.etag, result.text);
}

/** A new note: its folder's access, a conditional create, and the change recorded as a save from the app. */
async function create(store, session, rules, overrides, { path, text, expectedEtag }) {
  if (expectedEtag !== undefined) return conflict("gone");
  const memo = await memoGate(store, { path, stored: null, next: text, who: memoWho(store) });
  if (memo) return refusedMemo(memo);
  const inherited = visibilityOf(path, rules);
  if ((inherited !== "private" || effectiveVisibility(path, rules, overrides) !== "private") &&
      isFiledRecording(path, text)) return notServed(store, "hidden");
  // A folder held back to a group, or a team reader creating where the folder is not open to them: the control
  // plane's save answers, as it always has, with the same refusal as a hidden note.
  if (inherited !== "private" && inherited !== "team") return notServed(store, "group_folder");
  if (session.scope !== "private" && inherited !== "team") return notServed(store, "hidden");
  // `projects/x.md` beside `Projects/`: the control plane names the twin (`fileOps/nameTwins.ts`).
  if (await nameTwinRefusal(store, session.scope, rules, overrides, path).catch(() => "unknown")) return notServed(store, "name_twin");

  let put;
  try {
    // No access is pinned on it: it takes its folder's, as the control plane's save left it (`tier` lets the object
    // adopt the row; `store/objectLookup.js`).
    put = await store.put(path, text, { onlyIf: { absent: true }, tier: inherited });
  } catch (error) {
    if (error?.code === "MAIL_READ_ONLY") return refusedMemo(String(error.message));
    if (error?.code === "SEAT_READ_ONLY") return refusedSeat(String(error.message));
    if (error?.name === "NoteCreateRaced") return conflict("exists", typeof error.currentEtag === "string" ? error.currentEtag : undefined);
    // The free plan's cap refuses before anything is put: the control plane's save says so in its own words.
    if (error?.name === "NoteCapReached") return notServed(store, "note_cap");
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
  if (inherited !== "private" && inherited !== "team") return notServed(store, "group_folder");
  if (session.scope !== "private" && inherited !== "team") return notServed(store, "hidden");
  // A twin by case stops a new note, never a repeat: the object is told, and answers a repeat first.
  const twinned = Boolean(await nameTwinRefusal(store, session.scope, rules, overrides, path).catch(() => "unknown"));
  // No once-only create here: the control plane answers, and it never falls back to an ordinary one.
  if (typeof store.createLinked !== "function") return notServed(store, "no_linked_create");
  let answer;
  try {
    answer = await store.createLinked({ path, identityPath: sentPath, pressedAt, text, tier: inherited, at: Date.now(), ...(twinned ? { twinned } : {}) });
  } catch (error) {
    if (error?.name === "NoteCapReached") return notServed(store, "note_cap");
    throw error;
  }
  if (answer?.outcome === "repeat") return json({ error: "linked_repeat", code: "LINKED_REPEAT" }, 409);
  if (answer?.outcome === "taken") return conflict("exists", answer.etag);
  if (answer?.outcome === "refused") {
    return answer.code === "SEAT_READ_ONLY" ? refusedSeat(String(answer.message)) : refusedMemo(String(answer.message));
  }
  if (answer?.outcome === "twin") return notServed(store, "name_twin");
  if (answer?.outcome !== "created") return notServed(store, "linked_retry");
  return await created(store, session, rules, overrides, path, text, { etag: answer.etag, noteId: answer.noteId });
}

/** What follows a note made by this route: the change recorded, indexed, shown and stamped. */
async function created(store, session, rules, overrides, path, text, put) {
  const visibility = effectiveVisibility(path, rules, overrides);
  await recordChange(store, "create_note", session.scope, [path], {
    etag: put.etag,
    visibility,
    team_visible: visibility === "team",
    content_bytes: byteSize(text),
  });
  await projectWrittenNoteAfterResponse(store, { path, content: text, version: put.etag, visibility });
  await announceWriteToPresence(store, { path, noteId: put.noteId, content: text, etag: put.etag, actor: await presenceActor(store.actor) });
  afterAppSave(store, session, {
    path, mode: "whole", committed: { text, etag: put.etag }, previous: null,
    access: { scope: session.scope, rules, overrides, tier: visibility }, callTool: callToolForSession,
  });
  return written(path, put.etag, text);
}
