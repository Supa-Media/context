/**
 * An AI client's `move_note`, `move_folder` and `archive_note` made in the workspace's object (`ws.write.move`,
 * `workspaceStore/moveWrites.js`) for a workspace whose notes live there (home `object`, not behind): one object
 * transaction, with Convex mirrored behind it and never asked on the way
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Moves and renames in the object").
 *
 * `null` sends the move to the control plane exactly as before (`queuedFolder.js`): a workspace not served by its
 * object, a caller this request did not resolve (a system sweep that names its own scope), a move the object leaves
 * to the control plane (`DEFER`, `UNKEYED`), or an object that could not be reached or answered something unknown.
 * Nothing moved in any of those, so the control plane's answer is the only one.
 *
 * The caller is judged by the scope, groups and user id this request's session resolved (`store.objectReading`),
 * never by anything the tool call names. A refusal is worded the way the control plane's is, and a name the caller
 * cannot see is "not found" exactly like one that does not exist.
 *
 * What the control plane's row move did beside the rows is done here: each moved note's open editor is told where it
 * went, the change is recorded, and, behind the answer, the forwarding ledger and the folder icons follow. The links
 * follow in Convex when it is told of the move (`functions/objectRowsMirror.ts` `tree`).
 */

import { withoutOwnFolder } from "../../privacy/engine.js";
import { recordChange } from "../../activity/record.js";
import { phase, phaseTook } from "../../mcp/phase.js";
import { recordForwarding } from "../../forwarding.js";
import { withActivityHint } from "../../live/activityHint.js";
import { announceMoves } from "../../moves/keyedCollaboration.js";
import { remapIcons } from "../../../../../packages/shared/src/folderIcons.cjs";
import { toolError, toolText } from "../results.js";

/** A destination something already holds, in the control plane's words; `archive.js` asks the next numbered name. */
export const TAKEN_REFUSAL = "conflict: destination already exists";

/** The refusals over who could open it, for an archive, whose person never named a place to move to. */
export const ARCHIVE_REFUSALS = {
  MOVE_NOT_ALLOWED: "You can't archive this, because some people in the Archive can't open it. Ask an owner to archive it.",
  MOVE_VIEW_ONLY: "You can't archive this, because you can only view the folder it's in.",
};

/** The object's refusals, in the words the control plane's move uses. */
const REFUSALS = new Map([
  ["NOT_FOUND", "not found"],
  ["HIDDEN", "not found"],
  ["CHANGED", "conflict: the note changed since you read it; re-read and retry"],
  ["TAKEN", TAKEN_REFUSAL],
  ["ARCHIVE_STAYS", "that folder stays where it is"],
  ["BUILT_IN_ARCHIVED", "that folder stays where it is"],
  ["INVALID", "invalid path"],
  ["MOVE_NOT_ALLOWED", "You can't move this here, because some people here can't open it."],
  ["MOVE_VIEW_ONLY", "You can't move this, because you can only view the folder it's in."],
]);

const refusalWords = (code, archiving) => (archiving ? ARCHIVE_REFUSALS[code] : undefined) ?? REFUSALS.get(code);

/**
 * A batch call that threw: it may have committed before its answer was lost, so the list is never walked again one
 * move at a time. It starts "could not confirm" so nobody reads it as "nothing was moved".
 */
export const UNCONFIRMED_BATCH =
  "could not confirm the move: the workspace did not answer, and it may already have moved the whole list; re-read the sources before retrying";

/** The line the keyed row move ends with: the links follow behind it. */
const FOLLOWING_LINE = "\nreferences: updated in the background (old links forward to the new path meanwhile)";

/**
 * What a move the object made needs beside its rows, done once for every move in `pairs`: each moved note's open
 * editor is told (`files`, every note moved), the change is recorded once (which also has search follow it), and,
 * behind the answer, the forwarding ledger and the folder icons follow. One record per batch rather than per note: a
 * housekeeping run that moved dozens of notes one record each re-wrote `activity.md` and asked the search indexes
 * once per note, and the request died before its log was written (@seyi, 2026-11-09). `details` joins the record's own.
 * A pair that is not of `kind` says its own `kind` (a merge into Archive moves notes and folders).
 */
export async function afterObjectMoves(store, scope, { action, kind, privacy, pairs, files, carried = [], details = {} }) {
  // Each step after the object's answer is timed on its own (`phase:move_*`), so a move over 0.1 s says where.
  await phase(store, "move_announce", () => announceMoves(store, files, privacy));
  const paths = pairs.flatMap((pair) => [pair.from, pair.to]);
  await phase(store, "move_record", () =>
    recordChange(store, action, scope, paths, {
      rowed: true,
      object: true,
      ...details,
      ...(kind === "folder" ? { count: files.length } : pairs.length > 1 ? { count: pairs.length } : {}),
    }),
  );
  // A hidden row that travelled with the folder is forwarded and has its icon remapped too, but its old and new names
  // never enter the caller's activity line (`carried`). Its forwarding is recorded first: when a hidden row at the
  // destination moves aside and a visible one lands on the path it left, the leaving move has to precede the arrival
  // (an arrival recorded first would be collapsed onto the aside path, or chain to it on resolution).
  const behindPairs = carried.length === 0 ? pairs : [...carried, ...pairs];
  await phase(store, "move_behind", () => behind(store, async () => {
    await Promise.all([
      recordForwarding(store, behindPairs.map((pair) => ({ from: pair.from, to: pair.to, kind: pair.kind ?? kind }))),
      remapIcons(store, behindPairs),
    ]);
  }));
}

/**
 * A list of moves made in the object in one transaction, all or nothing (`ws.write.moveMany`, SUPA-220). `items` are
 * `{source, destination?, archive?, expectedEtag?}`; `action` and `kind` name the change once for the whole list, and
 * the bookkeeping beside the rows (`afterObjectMoves`) runs once for all of them, so thirty folders cost one trip and
 * one activity record rather than thirty.
 *
 * `null` sends the list the old way, item by item: the object does not serve this caller, has no batch op, or
 * answered that it left an item to the control plane (`DEFER`, `UNKEYED`); nothing moved in any of those. A refusal
 * names its item and says nothing moved, because the object rolled every earlier item back with it. A call that throws
 * is never null: it may have committed, so it answers `UNCONFIRMED_BATCH`.
 *
 * @returns {Promise<object|null>} `{pairs, files}` once every item moved, a tool error, or null
 */
export async function startObjectMoveBatch(store, scope, items, { kind, action, privacy, onCode, wholeFolder = false }) {
  const reading = objectFor(store, scope);
  if (reading === null || typeof reading.client.write.moveMany !== "function") return null;
  let answer;
  try {
    answer = await phase(store, "move_many", () =>
      reading.client.write.moveMany({
        moves: items.map((item) => ({
          from: item.source,
          ...(item.archive === undefined ? { to: item.destination } : { archive: item.archive }),
          ...(typeof item.expectedEtag === "string" && item.expectedEtag !== "" ? { expectedEtag: item.expectedEtag } : {}),
        })),
        scope: reading.scope,
        groups: [...(withoutOwnFolder(reading.names) ?? [])],
        userId: reading.userId ?? null,
        ...(wholeFolder ? { wholeFolder: true } : {}),
      }),
    );
  } catch (error) {
    // The call may have thrown after the object committed (a timeout or a reset on the way back). Walking the list one
    // move at a time would then answer "not found" for every item, whose source already moved, and skip the forwarding
    // rows, so old links would break for the whole list (Bug Basher's QA, t_o45j). It is answered as unconfirmed instead.
    reading.log?.("workspace_object_move_failed", { workspaceId: reading.workspaceId, error: error?.name ?? "Error", batch: items.length });
    return toolError(UNCONFIRMED_BATCH);
  }
  if (answer?.ok !== true) {
    const item = Number.isInteger(answer?.index) ? items[answer.index] : undefined;
    const worded = item === undefined || typeof onCode !== "function" ? undefined : onCode(answer?.code, item);
    const words = refusalWords(answer?.code, item?.archive !== undefined);
    const refusal = worded ?? (words === undefined ? undefined : toolError(words));
    if (refusal === undefined || item === undefined) {
      reading.log?.("workspace_object_move_passed", { workspaceId: reading.workspaceId, code: answer?.code ?? null, batch: items.length });
      return null;
    }
    const why = (refusal.content ?? []).map((part) => part?.text ?? "").join("\n");
    return toolError(`nothing was moved: ${item.source} was refused (${why}); fix or drop it and send the list again`);
  }
  phaseTook(store, "move", answer.took);
  phaseTook(store, "move_commit", answer.commit);
  const moved = Array.isArray(answer.moves) ? answer.moves : [];
  const pairs = items.map((item, index) => ({ from: item.source, to: landed(moved[index]?.to) ? moved[index].to : item.destination }));
  // An archive item names no destination, so where it landed is only the object's to say. One it left unsaid gets no
  // forwarding row to `undefined`: the others keep their bookkeeping, and the answer names the one to re-read.
  const known = pairs.filter((pair) => landed(pair.to));
  const files = moved.flatMap((move, index) => (!landed(pairs[index].to) ? [] : Array.isArray(move?.files) ? move.files : [pairs[index]]));
  const carried = moved.flatMap((move) => (Array.isArray(move?.carriedMoves) ? move.carriedMoves : []));
  if (known.length > 0) await afterObjectMoves(store, scope, { action, kind, privacy, pairs: known, files, carried });
  if (known.length < pairs.length) {
    const lost = pairs.filter((pair) => !landed(pair.to)).map((pair) => pair.from);
    reading.log?.("workspace_object_move_unplaced", { workspaceId: reading.workspaceId, batch: items.length, unplaced: lost.length });
    return toolError(
      `moved, but the workspace did not say where ${lost.join(", ")} landed; re-read the folder map before moving it again` +
        known.map((pair) => `\n- ${pair.from} → ${pair.to}`).join(""),
    );
  }
  return { pairs, files };
}

const landed = (path) => typeof path === "string" && path !== "";

/** Whether this request's object would be asked a move for a caller of `scope` (it may still leave it to Convex). */
export function objectServesMoves(store, scope) {
  return objectFor(store, scope) !== null;
}

/** This request's object, when it serves moves for a caller of `scope`; otherwise null. */
function objectFor(store, scope) {
  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || typeof reading.client?.write?.move !== "function") return null;
  if (reading.home !== "object" || reading.behind === true || reading.canWrite !== true) return null;
  // A caller that names its own scope (a system sweep run as `private`) is not this session: the control plane decides.
  if (reading.scope !== scope) return null;
  return reading;
}

/**
 * Where a move's trip went outside the object's op (2026-11-04: the trip ran 30 to 60 ms past the op's own time):
 * - `move_before`: in the object, from the call beginning to the op starting (the object's clock alone);
 * - `move_legs`: the trip less the object's whole span, both ways on the wire and any wait before the object began
 *   the call: the gateway's clock minus the object's, so no clock skew enters it;
 * - `move_out` and `move_back`: each way alone, across the two machines' clocks, so a skew shifts time between them
 *   (their sum is `move_legs`); a negative one is a skew, not a time, and is not recorded;
 * - `move_legs_cold` and `move_legs_alarm`: `move_legs` again when the object was woken by this call or its alarm was
 *   running, so their counts say how often and their times what it cost; `move_legs_alarm_during` when an alarm began
 *   while the call was in the object (the alarm the move's own write arms runs at once).
 */
function tripTimes(store, answer, sentAt, receivedAt) {
  const { arrived, answered } = answer;
  if (typeof arrived !== "number" || typeof answered !== "number" || !(answered >= arrived)) return;
  phaseTook(store, "move_before", answer.before);
  const legs = receivedAt - sentAt - (answered - arrived);
  phaseTook(store, "move_legs", legs);
  phaseTook(store, "move_out", arrived - sentAt);
  phaseTook(store, "move_back", receivedAt - answered);
  if (answer.cold === true) phaseTook(store, "move_legs_cold", legs);
  if (answer.alarm === true) phaseTook(store, "move_legs_alarm", legs);
  if (answer.alarmDuring === true) phaseTook(store, "move_legs_alarm_during", legs);
}

/** Work kept going behind the answer where the host allows it, and awaited where it does not. */
async function behind(store, work) {
  const running = work().catch(() => {});
  if (typeof store.defer === "function") {
    store.defer(running);
    return;
  }
  await running;
}

/**
 * Moves `source` to `destination` in the object. `kind` words the answer (`"note"` or `"folder"`), `action` is the
 * change's name in the activity record, and `privacy` (`{rules, overrides}`) says which rooms may hear the new name.
 * `archive` (`{root, roots}`) in place of a destination asks the object to archive `source` where it decides, and
 * `onCode(code)` words a refusal only the caller can (`undefined` leaves it to the usual words).
 *
 * @returns {Promise<object|null>} a tool result, or null to send the move to the control plane
 */
export async function startObjectMove(store, scope, source, destination, expectedEtag, { kind, action, privacy, archive, onCode, quiet = false, wholeFolder = false }) {
  const reading = objectFor(store, scope);
  if (reading === null) return null;
  let answer;
  // A Worker's clock moves only across I/O, so the time read here is that of the last I/O, and the gateway's own work
  // since (judging, rules, the body) would count as the trip's. One timer tick moves the clock to now: that work is
  // `move_cpu_before`, and the trip (`obj:ws.write.move`, `move_legs`) starts where it really starts.
  const stale = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The gateway's clock either side of the trip, beside the object's own (`tripTimes`).
  const sentAt = Date.now();
  phaseTook(store, "move_cpu_before", sentAt - stale);
  let receivedAt = sentAt;
  try {
    answer = await reading.client.write.move({
      from: source,
      // An archive names no destination: the object names it (`moveWrites.js` `archiveTo`) and answers it as `to`.
      ...(archive === undefined ? { to: destination } : { archive }),
      ...(typeof expectedEtag === "string" && expectedEtag !== "" ? { expectedEtag } : {}),
      scope: reading.scope,
      // The session's names are a Set (`grantedGroupsOf`): sent as a list.
      groups: [...(withoutOwnFolder(reading.names) ?? [])],
      userId: reading.userId ?? null,
      ...(wholeFolder ? { wholeFolder: true } : {}),
    });
    receivedAt = Date.now();
  } catch (error) {
    // The error's class only: a message can quote a path, and logs never carry note names.
    reading.log?.("workspace_object_move_failed", { workspaceId: reading.workspaceId, error: error?.name ?? "Error" });
    return null;
  }
  if (answer?.ok !== true) {
    // A code only the caller can word (an archive's `NO_ARCHIVE`, `ARCHIVED`, `HIDDEN_DESTINATION`).
    const worded = typeof onCode === "function" ? onCode(answer?.code) : undefined;
    if (worded !== undefined) return worded;
    const refusal = refusalWords(answer?.code, archive !== undefined);
    if (refusal !== undefined) return toolError(refusal);
    // `DEFER`, `UNKEYED` and anything else the object did not decide: nothing moved, so the control plane decides.
    reading.log?.("workspace_object_move_passed", { workspaceId: reading.workspaceId, code: answer?.code ?? null });
    return null;
  }

  // The object's own time on the move and, of that, its wait for durable writes (`serveWrites.js`), beside the call's
  // whole trip (`obj:ws.write.move`), so a slow move says whether the time is the object's or the trip's.
  phaseTook(store, "move", answer.took);
  phaseTook(store, "move_commit", answer.commit);
  tripTimes(store, answer, sentAt, receivedAt);
  // The object's answer names where the move went (an archive's own choice); a move it made is never sent on.
  if (typeof answer.to === "string" && answer.to !== "") destination = answer.to;
  const files = Array.isArray(answer.files) ? answer.files : [{ from: source, to: destination }];
  // A batch says what it moved once, for all its notes (`objectBatchMove`): `files` is what the caller passes on.
  if (quiet) return { files, from: source, to: destination };
  const pair = [{ from: source, to: destination }];
  const carried = Array.isArray(answer.carriedMoves) ? answer.carriedMoves : [];
  await afterObjectMoves(store, scope, { action, kind, privacy, pairs: pair, files, carried });
  const text =
    kind === "folder"
      ? `moved folder: ${source}/ → ${destination}/ (${files.length} objects)\nEvery app shows it at the new name now.`
      : action === "archive_note"
      ? `archived: ${source} → ${destination}`
      : `moved note: ${source} → ${destination}`;
  return withActivityHint(toolText(text + FOLLOWING_LINE), { moves: pair });
}
