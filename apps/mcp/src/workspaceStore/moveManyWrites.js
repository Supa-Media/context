/**
 * `ws.write.moveMany`: a list of moves and archives made in the workspace object in one storage transaction, all or
 * nothing (Dev, 2026-12-13, SUPA-220). Each item is the same move `ws.write.move` makes (`moveWrites.js`), judged by
 * the same caller, in order, so a later item sees what an earlier one moved; the changes are queued for the mirror in
 * the order they were made.
 *
 * Any item the object refuses (`NOT_FOUND`, `TAKEN`, `CHANGED`...) or leaves to the control plane (`DEFER`) stops the
 * batch: everything it had moved rolls back with the transaction, and the answer is that item's own, with its `index`.
 * The caller words the refusal, or, for `DEFER`, sends the whole list the old way, one move at a time.
 *
 * Two items that name the same source, or a source inside another's, are refused before anything moves: the second
 * would move what the first already took.
 */

import { move } from "./moveWrites.js";
import { WriteBatchStopped, WriteOpRefused } from "./writeRefusal.js";

/** The most items one batch takes: one transaction holds the object's one thread for all of them. */
export const MOVE_MANY_LIMIT = 100;

const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** The caller's fields every item is judged by, never an item's own. */
const CALLER_FIELDS = ["scope", "groups", "userId", "sealsChatHomes", "wholeFolder"];

/** `ws.write.moveMany`: `{moves: [{from, to | archive, expectedEtag?}], scope, groups?, userId?, sealsChatHomes?}`. */
function moveMany(ctx, body) {
  const items = body.moves;
  if (!Array.isArray(items) || items.length === 0 || items.length > MOVE_MANY_LIMIT) {
    throw new WriteOpRefused(`a batch names 1 to ${MOVE_MANY_LIMIT} moves`);
  }
  if (!items.every((item) => item !== null && typeof item === "object" && !Array.isArray(item))) {
    throw new WriteOpRefused("each move is an object");
  }
  if (items.some((item) => item.trash !== undefined)) throw new WriteOpRefused("a batch makes no hidden moves");
  const sources = items.map((item) => item.from);
  for (const [index, from] of sources.entries()) {
    if (typeof from !== "string") continue;
    if (sources.some((other, at) => at !== index && typeof other === "string" && under(from, other))) {
      throw new WriteOpRefused("two moves in a batch name the same note or folder");
    }
  }
  const caller = Object.fromEntries(CALLER_FIELDS.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]));

  const answers = [];
  const changes = [];
  let narrows = false;
  let rules = false;
  for (const [index, item] of items.entries()) {
    const { from, to, archive, expectedEtag } = item;
    const result = move(ctx, { ...caller, from, ...(to === undefined ? {} : { to }), ...(archive === undefined ? {} : { archive }), ...(expectedEtag === undefined ? {} : { expectedEtag }) });
    // Thrown inside the transaction, so every earlier item rolls back with it.
    if (result.answer?.ok !== true) throw new WriteBatchStopped({ ...result.answer, index, moved: 0 });
    answers.push(result.answer);
    changes.push(...(result.changes ?? (result.change ? [result.change] : [])));
    narrows = narrows || result.narrows === true;
    rules = rules || result.rules === true;
  }
  return {
    answer: { ok: true, moved: answers.length, moves: answers },
    changes,
    narrows,
    ...(rules ? { rules: true } : {}),
  };
}

/** The batch op by name, merged into `WRITE_OPS` (`writeOps.js`). */
export const MOVE_MANY_WRITE_OPS = Object.freeze({ "ws.write.moveMany": moveMany });
