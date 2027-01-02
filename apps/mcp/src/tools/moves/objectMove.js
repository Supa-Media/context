/**
 * An AI client's `move_note`, `move_folder` and `archive_note` made in the workspace's object (`ws.write.move`,
 * `workspaceStore/moveWrites.js`) for a workspace whose notes live there (home `object`): one object
 * transaction, with Convex mirrored behind it and never asked on the way
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Moves and renames in the object").
 *
 * `null` is only a workspace not served by its object. Once the object is asked its answer is the
 * only one: one it could not give (`NOT_READY`, `UNKEYED`, a code nobody knows) is refused as a step to try again
 * (`NOT_NOW`), and a call that threw may have moved it, so it is answered as unconfirmed.
 *
 * The caller is judged by the scope, groups and user id this request's session resolved (`store.objectReading`),
 * never by anything the tool call names. A refusal is worded the way the control plane's is, and a name the caller
 * cannot see is "not found" exactly like one that does not exist.
 *
 * What the control plane's row move did beside the rows is done here: each moved note's open editor is told where it
 * went, the change is recorded, and, behind the answer, the forwarding ledger and the folder icons follow. The links
 * follow in Convex when it is told of the move (`functions/objectRowsMirror.ts` `tree`).
 */

import { effectiveVisibility, withoutOwnFolder } from "../../privacy/engine.js";
import { recordChange } from "../../activity/record.js";
import { readOnlyRow } from "../../store/readOnlyRows.js";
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

/** The object could not decide it just now; nothing moved. */
export const NOT_NOW = "unavailable: the workspace could not make this move just now and nothing was moved; try again in a moment";
/** A single move's call threw: it may have committed before its answer was lost. */
export const UNCONFIRMED_MOVE =
  "could not confirm the move: the workspace did not answer, and it may already have moved it; re-read the source before retrying";

const refusalWords = (code, archiving) => (archiving ? ARCHIVE_REFUSALS[code] : undefined) ?? REFUSALS.get(code);

/**
 * A batch call that threw: it may have committed before its answer was lost, so the list is never walked again one
 * move at a time. It starts "could not confirm" so nobody reads it as "nothing was moved".
 */
export const UNCONFIRMED_BATCH =
  "could not confirm the move: the workspace did not answer, and it may already have moved the whole list; re-read the sources before retrying";

/** The line the keyed row move ends with: the links follow behind it. */
export const FOLLOWING_LINE = "\nreferences: updated in the background (old links forward to the new path meanwhile)";

/**
 * What a move the object made needs beside its rows, done once for every move in `pairs`: each moved note's open
 * editor is told (`files`, every note moved), the change is recorded once (which also has search follow it), and,
 * behind the answer, the forwarding ledger and the folder icons follow. One record per batch rather than per note: a
 * housekeeping run that moved dozens of notes one record each re-wrote `activity.md` and asked the search indexes
 * once per note, and the request died before its log was written (@seyi, 2026-11-09). `details` joins the record's own.
 * `twins` are the Archive's own moves that went with it (`archiveTwinMoves.js`): their addresses, icons and search follow
 * too, and nobody is told of them.
 * `privacy` is the rules the names are judged by. A caller that read them again after the move hands the ones from
 * before it as `rulesBefore` (null when it has none), which alone know who could open the note at its old name.
 * `toTeam` is the object's own word that everything landed where the team sees it.
 * A pair that is not of `kind` says its own `kind` (a merge into Archive moves notes and folders).
 */
export async function afterObjectMoves(store, scope, { action, kind, privacy, pairs, files, twins = [], carried = [], details = {}, rulesBefore = privacy, toTeam = false }) {
  // Each step after the object's answer is timed on its own (`phase:move_*`), so a move over 0.1 s says where.
  await phase(store, "move_announce", () => announceMoves(store, files, privacy));
  const paths = pairs.flatMap((pair) => [pair.from, pair.to]);
  await phase(store, "move_record", () =>
    recordChange(store, action, scope, paths, {
      rowed: true,
      object: true,
      team_visible: toTeam === true && seenByTeam([...pairs, ...files], rulesBefore),
      // Who saw it where it was, so the consoles showing it there are told it went (`activity/changes.js` `treeHintOf`).
      ...(pairs.length === 1 && kind === "note" ? sawAtSource(pairs[0], rulesBefore) : {}),
      ...details,
      ...(kind === "folder" ? { count: files.length } : pairs.length > 1 ? { count: pairs.length } : {}),
    }),
  );
  // A hidden row that travelled with a folder is forwarded and has its icon remapped too, but its old and new names
  // never enter the caller's activity line. Its forwarding is recorded before the visible arrival's.
  const every = [...carried, ...pairs, ...twins];
  await phase(store, "move_behind", () => behind(store, async () => {
    await Promise.all([
      recordForwarding(store, every.map((pair) => ({ from: pair.from, to: pair.to, kind: pair.kind ?? kind }))),
      remapIcons(store, every),
    ]);
  }));
}

/**
 * Whether a teammate's change list may name this move (`activity/changes.js` `toolListChanges`): every old name was the
 * team's by the rules from before the move, and the object said every new one is, by the rules it left (`toTeam`,
 * `workspaceStore/moveToTeam.js`). With no rules to judge by, it may not.
 */
function seenByTeam(moves, privacy) {
  if (!Array.isArray(privacy?.rules)) return false;
  return moves.length > 0 && moves.every(({ from }) => typeof from === "string" && effectiveVisibility(from, privacy.rules, privacy.overrides) === "team");
}

/** `source_visibility`: who could open the note at its old name, by the rules from before the move. */
function sawAtSource({ from }, privacy) {
  if (!Array.isArray(privacy?.rules) || typeof from !== "string") return {};
  return { source_visibility: effectiveVisibility(from, privacy.rules, privacy.overrides) };
}

/**
 * The refusal for a move of, or into, what this reader holds only to view (a group chat's, `store/readOnlyRows.js`), or
 * null. The object judges a move by the person's own access, which may be wider than the chat's.
 */
export function viewOnlyRefusal(store, moves) {
  for (const { from, to } of moves) {
    const held = store.readOnlyWithin?.(from) === true ? from : typeof to === "string" && store.readOnlyAt?.(to) === true ? to : null;
    if (held !== null) return toolError(readOnlyRow(held).message);
  }
  return null;
}

/**
 * A list of moves made in the object in one transaction, all or nothing (`ws.write.moveMany`, SUPA-220). `items` are
 * `{source, destination?, archive?, expectedEtag?}`; `action` and `kind` name the change once for the whole list, and
 * the bookkeeping beside the rows (`afterObjectMoves`) runs once for all of them, so thirty folders cost one trip and
 * one activity record rather than thirty.
 *
 * `null` sends the list the old way, item by item: the workspace is not served by its object, or has no batch op. A refusal
 * names its item and says nothing moved, because the object rolled every earlier item back with it. A call that throws
 * is never null: it may have committed, so it answers `UNCONFIRMED_BATCH`.
 *
 * @returns {Promise<object|null>} `{pairs, files}` once every item moved, a tool error, or null
 */
export async function startObjectMoveBatch(store, scope, items, { kind, action, privacy, onCode, wholeFolder = false }) {
  const reading = objectFor(store);
  if (reading === null || typeof reading.client.write.moveMany !== "function") return null;
  const viewOnly = viewOnlyRefusal(store, items.map((item) => ({ from: item.source, to: item.destination })));
  if (viewOnly !== null) return viewOnly;
  let answer;
  try {
    answer = await phase(store, "move_many", () =>
      reading.client.write.moveMany({
        moves: items.map((item) => ({
          from: item.source,
          ...(item.archive === undefined ? { to: item.destination } : { archive: item.archive }),
          ...(typeof item.expectedEtag === "string" && item.expectedEtag !== "" ? { expectedEtag: item.expectedEtag } : {}),
        })),
        ...callerOf(reading, scope),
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
    const refusal = worded ?? (typeof answer?.said === "string" ? toolError(answer.said) : words === undefined ? undefined : toolError(words));
    if (refusal === undefined || item === undefined) {
      reading.log?.("workspace_object_move_refused", { workspaceId: reading.workspaceId, code: answer?.code ?? null, batch: items.length });
      return toolError(NOT_NOW);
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
  if (known.length > 0) await afterObjectMoves(store, scope, {
    action, kind, privacy, pairs: known, files, toTeam: answer.toTeam,
    twins: moved.flatMap((move) => move?.twins ?? []),
    carried: moved.flatMap((move) => (Array.isArray(move?.carriedMoves) ? move.carriedMoves : [])),
  });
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

/** Whether this request's workspace is served by its object, which then makes the move. */
export function objectServesMoves(store) {
  return objectFor(store) !== null;
}

/** This request's object, when it serves this workspace and the caller may write there; otherwise null. */
function objectFor(store) {
  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || typeof reading.client?.write?.move !== "function") return null;
  if (reading.canWrite !== true) return null;
  return reading;
}

/**
 * Who the object judges a move by: this session's own scope, groups and user id, never anything wider a caller names.
 * One that names `team` is held to it.
 */
function callerOf(reading, scope) {
  return {
    scope: scope === "team" ? "team" : reading.scope,
    // The session's names are a Set (`grantedGroupsOf`): sent as a list.
    groups: [...(withoutOwnFolder(reading.names) ?? [])],
    userId: reading.userId ?? null,
  };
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
 * @returns {Promise<object|null>} a tool result, or null where the workspace is not served by its object
 */
export async function startObjectMove(store, scope, source, destination, expectedEtag, { kind, action, privacy, archive, onCode, wholeFolder = false }) {
  const reading = objectFor(store);
  if (reading === null) return null;
  const viewOnly = viewOnlyRefusal(store, [{ from: source, to: destination }]);
  if (viewOnly !== null) return viewOnly;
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
      ...callerOf(reading, scope),
      ...(wholeFolder ? { wholeFolder: true } : {}),
    });
    receivedAt = Date.now();
  } catch (error) {
    // The error's class only: a message can quote a path, and logs never carry note names.
    reading.log?.("workspace_object_move_failed", { workspaceId: reading.workspaceId, error: error?.name ?? "Error" });
    return toolError(UNCONFIRMED_MOVE);
  }
  if (answer?.ok !== true) {
    // A code only the caller can word (an archive's `NO_ARCHIVE`, `ARCHIVED`, `HIDDEN_DESTINATION`).
    const worded = typeof onCode === "function" ? onCode(answer?.code) : undefined;
    if (worded !== undefined) return worded;
    if (typeof answer?.said === "string") return toolError(answer.said);
    const refusal = refusalWords(answer?.code, archive !== undefined);
    if (refusal !== undefined) return toolError(refusal);
    reading.log?.("workspace_object_move_refused", { workspaceId: reading.workspaceId, code: answer?.code ?? null });
    return toolError(NOT_NOW);
  }

  // The object's own time on the move and, of that, its wait for durable writes (`serveWrites.js`), beside the call's
  // whole trip (`obj:ws.write.move`), so a slow move says whether the time is the object's or the trip's.
  phaseTook(store, "move", answer.took);
  phaseTook(store, "move_commit", answer.commit);
  tripTimes(store, answer, sentAt, receivedAt);
  // The object's answer names where the move went (an archive's own choice); a move it made is never sent on.
  if (typeof answer.to === "string" && answer.to !== "") destination = answer.to;
  const files = Array.isArray(answer.files) ? answer.files : [{ from: source, to: destination }];
  const pair = [{ from: source, to: destination }];
  const carried = Array.isArray(answer.carriedMoves) ? answer.carriedMoves : [];
  await afterObjectMoves(store, scope, { action, kind, privacy, pairs: pair, files, twins: answer.twins, carried, toTeam: answer.toTeam });
  const text =
    kind === "folder"
      ? `moved folder: ${source}/ → ${destination}/ (${files.length} objects)\nEvery app shows it at the new name now.`
      : action === "archive_note"
      ? `archived: ${source} → ${destination}`
      : `moved note: ${source} → ${destination}`;
  // A folder is its notes on the live map, as a note is itself.
  return withActivityHint(toolText(text + FOLLOWING_LINE), { moves: kind === "folder" ? files : pair });
}
