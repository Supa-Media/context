/**
 * `POST /files/trash`, `/files/restore` and `/files/move`: the app's trash, restore, moves and renames, answered by
 * the workspace's object in one transaction (`workspaceStore/treeWrites.js`, `moveWrites.js`), with Convex mirrored
 * behind it and never asked on the way. `POST /files/copy` and `/files/duplicate`: the app's Copy and Duplicate, of a
 * note, a file or a folder, made by the gateway and adopted by the object as new notes (`fileCopy.js`).
 *
 * `/files/move` with `{from, archive: true}` archives: the object finds the Archive and names the place in it. The app's
 * archive went to the control plane, whose stopped copy of the tree refused every note made since as "That file does
 * not exist." (Dev2, 2026-12-30), as a rename did (`moveFollow.js`).
 *
 * The app sends none of these anywhere else. A workspace not served by
 * its object answers 409 `not_object`, and one that cannot decide just now 503, which the app shows as a step to try
 * again. The object judges the caller by the scope, groups and user id this session
 * resolved, never by anything in the body, and a path the caller cannot see is `not_found` exactly like one that
 * does not exist. A refusal with words of its own (one of the Inbox's folders, a name that differs only by case)
 * carries them as `message`.
 */

import { json } from "../http/responses.js";
import { flagOn } from "../flags.js";
import { originalsSaid } from "../notes/originalsTold.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { archiveRoot, archiveRoots, withoutOwnFolder } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { copyPath, duplicatePath } from "./fileCopy.js";
import { followMove, headingFor, rowVersion } from "./moveFollow.js";
import { touchesBotsTotal } from "../tools/botsTotalGuard.js";

export const FILE_OP_PATHS = new Set(["/files/trash", "/files/restore", "/files/move", "/files/copy", "/files/duplicate"]);

/** The rollback switch for moving a folder with everything in it (`packages/shared/src/texShared/flags.cjs`). */
export const WHOLE_FOLDER_MOVES_FLAG = "files.whole-folder-moves";

/** Copy and Duplicate: made by the gateway itself (`fileCopy.js`), each copy adopted by the object as a new note. */
const COPY_PATHS = new Set(["/files/copy", "/files/duplicate"]);

const MAX_BODY_BYTES = 8 * 1024;
const MAX_TEXT = 1024;

const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");

/** The object's refusal codes, as the app reads them: the status the control plane's action would have failed with. */
const REFUSALS = new Map([
  ["NOT_FOUND", [404, "not_found"]],
  ["HIDDEN", [404, "not_found"]],
  ["CHANGED", [409, "changed"]],
  ["TAKEN", [409, "taken"]],
  ["ARCHIVE_STAYS", [409, "protected"]],
  ["BUILT_IN_ARCHIVED", [409, "protected"]],
  ["MOVE_NOT_ALLOWED", [403, "move_not_allowed"]],
  ["MOVE_VIEW_ONLY", [403, "move_view_only"]],
  ["OWN_FOLDER", [409, "protected"]],
  ["TWIN", [409, "taken"]],
  ["INVALID", [400, "invalid_path"]],
  ["NO_ARCHIVE", [409, "no_archive"]],
  ["ARCHIVED", [409, "archived"]],
  ["HIDDEN_DESTINATION", [403, "archive_hidden"]],
  // Its access rules are not held here yet, or a file's bytes are not: nothing moved, and asking again is right.
  ["NOT_READY", [503, "unavailable"]],
  ["UNKEYED", [503, "unavailable"]],
]);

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

/** The body this route takes for `path`, normalised, or null. Unknown keys are refused, so nothing rides along. */
function parse(path, body) {
  if (path === "/files/trash" || path === "/files/duplicate") {
    if (path === "/files/duplicate" && Object.keys(body).some((key) => key !== "path")) return null;
    if (Object.keys(body).some((key) => key !== "path" && key !== "expectedEtag")) return null;
    const target = text(body.path) ? normalizePath(body.path) : null;
    if (!target) return null;
    if (body.expectedEtag !== undefined && !text(body.expectedEtag)) return null;
    return { path: target, ...(body.expectedEtag === undefined ? {} : { expectedEtag: body.expectedEtag }) };
  }
  const keys = path === "/files/move" ? ["from", "to", "archive", "expectedEtag", "followHeading"] : ["from", "to"];
  if (body.followHeading !== undefined && typeof body.followHeading !== "boolean") return null;
  if (Object.keys(body).some((key) => !keys.includes(key))) return null;
  const from = text(body.from) ? normalizePath(body.from) : null;
  const to = text(body.to) ? normalizePath(body.to) : null;
  if (body.expectedEtag !== undefined && !text(body.expectedEtag)) return null;
  if (body.archive !== undefined) {
    if (body.archive !== true || body.to !== undefined || body.followHeading !== undefined || !from) return null;
    return { from, archive: true, ...(body.expectedEtag === undefined ? {} : { expectedEtag: body.expectedEtag }) };
  }
  if (!from || !to) return null;
  return {
    from,
    to,
    ...(body.expectedEtag === undefined ? {} : { expectedEtag: body.expectedEtag }),
    ...(body.followHeading === true ? { followHeading: true } : {}),
  };
}

/**
 * Serves one file operation for `session` on `store` (the request's own store: its `objectReading` names the
 * workspace's object client and home). `path` is one of `FILE_OP_PATHS`.
 */
export async function handleFileOp(request, path, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_WRITE)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const asked = parse(path, body);
  if (asked === null) return json({ error: "invalid_path" }, 400);
  const targets = path === "/files/trash" || path === "/files/duplicate" ? [asked.path] : asked.archive === true ? [asked.from] : [asked.from, asked.to];
  if (targets.some(touchesBotsTotal) && session.role !== "owner") {
    return json({ error: "forbidden", code: "OWNER_ONLY", message: "Only a workspace owner can change the bots' daily total." }, 403);
  }

  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || reading.home !== "object" || reading.behind === true) {
    return json({ error: "not_object" }, 409);
  }
  // A bot's run changes nothing in its own private folder, so each of these is judged without it (`withoutOwnFolder`).
  const names = withoutOwnFolder(session.grantedGroups ?? new Set());
  if (COPY_PATHS.has(path)) return await serveCopy(path, asked, store, { scope: session.scope, groups: names });
  // The session's names are a Set (`grantedGroupsOf`), which JSON would send as `{}`: sent as a list.
  const caller = { scope: session.scope, groups: [...names], userId: session.actorUserId ?? null };
  const write = reading.client.write;
  // A rename may ask for the note's heading to follow its name (`moveFollow.js`); the object is never told of it.
  const { followHeading, archive: archiving, expectedEtag, ...named } = asked;
  // The object finds the folder doing the Archive's job itself; these are the rules' own archives, for a workspace with none.
  let archive;
  if (archiving === true) {
    const state = await loadPrivacyState(store).catch(() => null);
    if (!state || state.error) return json({ error: "unavailable" }, 503);
    archive = { root: archiveRoot(state.rules) ?? null, roots: archiveRoots(state.rules), merge: true };
  }
  const version = expectedEtag === undefined ? {} : { expectedEtag: await rowVersion(store, asked.path ?? asked.from, expectedEtag) };
  const heading = followHeading === true ? await headingFor(store, asked.from, asked.to).catch(() => null) : null;
  // The rollback switch for whole-folder moves: only a move takes it; trash and restore keep their own refusals.
  const wholeFolder = path === "/files/move" && flagOn(session, WHOLE_FOLDER_MOVES_FLAG);
  const answer =
    path === "/files/trash"
      ? await write.trash({ ...named, ...version, ...caller })
      : path === "/files/move"
      ? await write.move({ ...named, ...version, ...(archive === undefined ? {} : { archive }), ...(wholeFolder ? { wholeFolder: true } : {}), ...caller })
      : await write.restore({ ...asked, ...caller });

  if (answer?.ok === true) {
    const from = path === "/files/trash" ? asked.path : asked.from;
    const to = path === "/files/trash" ? answer.to : asked.to ?? answer.to;
    const said = await originalsSaid(store, session, path === "/files/restore" ? to : undefined);
    let etag;
    if (path === "/files/move") {
      const files = Array.isArray(answer.files) ? answer.files : [{ from, to }];
      etag = (await followMove(store, session, { client: reading.client, from, to, files, heading, archived: archiving === true, moves: answer.moves, twins: answer.twins, carriedMoves: answer.carriedMoves })) ??
        // The next change queued for the note is sent against this answer, so it is the version the app read, which the
        // move left as it was. Never one read again now: that could hold somebody else's words the app has not seen.
        (version.expectedEtag !== expectedEtag ? expectedEtag : answer.etag);
    }
    return json({ kind: "moved", from, to, paths: [to], ...(typeof etag === "string" ? { etag } : {}), ...said });
  }
  const refusal = REFUSALS.get(answer?.code);
  if (refusal !== undefined) {
    const [status, error] = refusal;
    return json({ error, ...(typeof answer.said === "string" ? { message: answer.said } : {}), ...(error === "changed" && typeof answer.currentEtag === "string" ? { currentEtag: answer.currentEtag } : {}) }, status);
  }
  // The trash committed in the object but Convex has not taken it yet (`MIRROR_PENDING`): it is queued and lands on
  // its own, so the app must not send the same trash to the control plane as well.
  if (answer?.code === "MIRROR_PENDING") return json({ error: "mirror_pending" }, 503);
  // The object refused the call's shape, or failed before it committed: nothing moved.
  return json({ error: "unavailable" }, 503);
}

/** How a copy's refusals reach the app. */
const COPY_REFUSALS = new Map([
  ["not_found", 404],
  ["taken", 409],
  ["too_large", 409],
  ["invalid_path", 400],
  ["forbidden", 403],
  ["copy_not_allowed", 403],
]);

async function serveCopy(path, asked, store, caller) {
  let answer;
  try {
    answer = path === "/files/copy" ? await copyPath(store, caller, asked.from, asked.to) : await duplicatePath(store, caller, asked.path);
  } catch (error) {
    // A memo or a delegate's seat this writer may not make (`workspaceStore/memoCheck.js`, `seatCheck.js`).
    if (error?.code === "MAIL_READ_ONLY" || error?.code === "SEAT_READ_ONLY") return json({ error: "forbidden" }, 403);
    // The free plan's notes are full: the words say how to get more room, and trying again would not help.
    if (error?.name === "NoteCapReached") return json({ error: "note_cap_reached", message: error.message }, 403);
    // What was copied before it failed stays, under its own names; the app is told it did not go through.
    console.warn(JSON.stringify({ event: "file_copy_failed", workspaceId: store?.actor?.workspaceId ?? null, error: error?.name ?? "Error" }));
    return json({ error: "unavailable" }, 503);
  }
  if (answer.ok === true) return json({ kind: "moved", from: answer.from, to: answer.to, paths: answer.paths });
  return json({ error: answer.code, ...(answer.message === undefined ? {} : { message: answer.message }) }, COPY_REFUSALS.get(answer.code) ?? 503);
}
