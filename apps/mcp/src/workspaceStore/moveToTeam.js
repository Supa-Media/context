/**
 * Whether everything a move put somewhere new is the team's there, said with its answer as `toTeam`. The gateway names
 * a move in the team's change list only on that word (`tools/moves/objectMove.js` `seenByTeam`): the rules it holds are
 * the ones from before the move, where a trashed note or folder has left its own rule at its old name, and whatever is
 * given that name would be judged by it. The object has rendered its rules again by the time it answers.
 */

import { effectiveVisibility } from "../privacy/engine.js";
import { parsedRules } from "./parsedRules.js";

/** `op`, a move or a list of them, with `toTeam` on an answer that says it moved. */
export const sayingWhoSees = (op) => (ctx, body) => {
  const result = op(ctx, body);
  if (result.answer?.ok !== true || body.trash === true) return result;
  return { ...result, answer: { ...result.answer, toTeam: landsWithTeam(ctx, result.answer.moves?.some((move) => move.ok) ? result.answer.moves : [result.answer]) } };
};

function landsWithTeam(ctx, moves) {
  // The rules themselves, not one reader's view of them: what is asked is the tier, whoever made the move.
  const held = ctx.rows.rules("member");
  if (held === null) return false;
  const { rules, overrides } = parsedRules(held);
  const team = (path) => effectiveVisibility(path, rules, overrides) === "team";
  return moves.every((move) => [move, ...(move.files ?? [])].every(({ to }) => typeof to === "string" && team(to)));
}
