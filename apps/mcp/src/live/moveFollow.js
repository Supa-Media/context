/**
 * What follows a move the app made in the workspace's object (`POST /files/move`, `fileOpsRoute.js`): the records an
 * AI client's move keeps beside its rows (`afterObjectMoves`), and, for a rename that asks, the note's first heading
 * becoming its new name (`docs/decisions/app-and-console/one-name.md`).
 *
 * The heading was the control plane's step (`followHeading.ts`), so every rename went there. Once its copy of the tree
 * stopped (`files.tree-copy-stopped`), it had never heard of a note made since, and naming a new note was refused as
 * "That file does not exist." (Dev2, 2026-12-30).
 *
 * The move has landed before anything here runs, so nothing here may fail it.
 */

import { eligible, supported } from "@context/collaboration";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { retitled } from "../../../../packages/shared/src/linkedHeading.cjs";
import { recordChange } from "../activity/record.js";
import { byteSize } from "../notes/format.js";
import { inChatHome } from "../notes/chatHomeSeal.js";
import { effectiveVisibility } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { projectWrittenNoteAfterResponse } from "../search/writeProjection.js";
import { afterObjectMoves } from "../tools/moves/objectMove.js";
import { currentAfterConflict, replaceNoteText } from "../tools/notes/replaceInObject.js";
import { announceCommittedToPresence } from "./presence.js";

/**
 * The note as it is, starting no editing history for one that has none: that was most of a never-opened note's rename
 * (`followHeading.ts`, 2026-10-29), and a move that is then refused must have written nothing.
 */
async function noteAt(store, path) {
  const view = typeof store.oneRead === "function" ? store.oneRead(store) : store;
  const answer = typeof view.readInObject === "function" ? await view.readInObject(path).catch(() => null) : null;
  if (answer?.miss === true) return null;
  return answer?.collaboration ?? answer?.markdown ?? (await currentAfterConflict(store, path));
}

/**
 * The heading rewrite a rename asks for, worked out from the note as it is before the move: `{text, etag, was}`, or
 * null when the heading needs none, or the note is not one this may write (`eligible`: an encrypted note is not). Read
 * first so the write after the move is conditional on the very text judged here: whatever is typed in between wins, and
 * two writers never share the line. What is read is used only once the object has judged the caller and made the move.
 */
export async function headingFor(store, from, to) {
  if (!isNotePath(from) || !isNotePath(to) || /^tex\//i.test(from) || /^tex\//i.test(to)) return null;
  if (inChatHome(store, from) || inChatHome(store, to) || !supported(store)) return null;
  const note = await noteAt(store, from);
  if (note === null || !eligible(from, note.text)) return null;
  const text = retitled(from, to, note.text);
  return text === null ? null : { text, etag: note.etag, was: note.text };
}

/** After the object moved `from` to `to`: the move's records, then the heading. Answers the note's version, if it changed. */
export async function followMove(store, session, { client, from, to, files, heading }) {
  const kind = files.length === 1 && files[0].from === from ? "note" : "folder";
  const failed = (step) => (error) => {
    // The error's class only: a message can quote a path, and logs never carry note names.
    console.warn(JSON.stringify({ event: "app_move_follow_failed", step, error: String(error?.name ?? "Error"), code: error?.code ?? null }));
    return undefined;
  };
  const teamSees = ({ rules, overrides }, paths) => paths.every((path) => effectiveVisibility(path, rules, overrides) === "team");
  const before = await loadPrivacyState(store).catch(() => null);
  // Everything below judges the note at its new name, by the rules the object left: those held since the request opened
  // know only the old one, and would read a private note as its new folder's.
  const left = await Promise.resolve().then(() => client.rules.get("member")).catch(() => null);
  store.rowAccess?.replaced(left?.rules);
  const state = await loadPrivacyState(store).catch(() => null);
  const privacy = !before || before.error || !state || state.error ? null : { rules: state.rules, overrides: state.overrides };
  await afterObjectMoves(store, session.scope, {
    action: kind === "note" ? "move_note" : "move_folder", kind, privacy, pairs: [{ from, to }], files,
    // Members are told of a move only where they could see it at both ends, and everything in it.
    details: { team_visible: privacy !== null && teamSees(before, [from, ...files.map((file) => file.from)]) && teamSees(state, [to, ...files.map((file) => file.to)]) },
  }).catch(failed("records"));
  if (heading === null || privacy === null) return undefined;
  return await rewriteHeading(store, session, to, heading, privacy).catch(failed("heading"));
}

async function rewriteHeading(store, session, path, { text, etag, was }, { rules, overrides }) {
  const result = await replaceNoteText(store, path, { expectedEtag: etag, text, onlyCurrent: true });
  const visibility = effectiveVisibility(path, rules, overrides);
  await recordChange(store, "update_note", session.scope, [path], {
    etag: result.etag,
    visibility,
    team_visible: visibility === "team",
    content_bytes: byteSize(result.text),
    previous_bytes: byteSize(was),
  });
  await projectWrittenNoteAfterResponse(store, { path, content: result.text, version: result.etag, visibility });
  await announceCommittedToPresence(store, path, result);
  return result.etag;
}
