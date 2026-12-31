/**
 * What a move does to who can open the row it moves, where the row takes its new folder's access: asked by the
 * workspace object (`workspaceStore/accessMove.js`) and by the control plane (`narrowRowsForMoves` in
 * `apps/convex/functions/lib/nodes/setAccess.ts`), so both answer alike.
 *
 * `was` and `there` are member visibilities as the rows render them (`rowAccess.js`): `team`, `private`, or the token
 * of the row whose list decides. `rows` are the access rows themselves, `{token, grantees}`, so two lists are compared
 * by who is on them and not by which row holds them.
 *
 * What is open to the whole team follows the folder it lands in, whatever that folder's list, as a note made there does
 * (decided by Product, 2026-12-24). A list that cannot be read counts as somebody new, so the answer fails closed.
 */
export function opensToSomebodyNew(was, there, rows) {
  if (was === "team" || was === there || there === "private") return false;
  if (there === "team") return true;
  const listOf = (visibility) => rows.find((row) => `@#${row.token}` === visibility)?.grantees ?? null;
  const landing = listOf(there);
  if (landing === null) return true;
  const held = listOf(was) ?? [];
  return landing.some((grantee) => !held.some((other) => other.kind === grantee.kind && other.id === grantee.id));
}

/**
 * What must happen to such a move:
 *
 *  - `null`: nothing. The row follows its new folder; whoever moves it was told first who that opens it to
 *    (`opening.js`; Seyi, 2026-12-24).
 *  - `"narrow"`: it goes from a narrower place into a folder open to the whole team, and stays private to owners.
 *  - `"MOVE_NOT_ALLOWED"`: the same, moved by somebody who isn't an owner, who would lose it.
 *  - `"MOVE_VIEW_ONLY"`: its mover may only view the folder it is in, and it would open to somebody new, or go where
 *    the mover may edit: a move is no way round being held to view.
 *
 * `names` are the access names the mover holds: the `!edit` one beside a row's token says they may edit there
 * (`editNameFor`).
 */
export function moveOutcome(was, there, rows, { owner, names }) {
  if (was === "team" || was === there) return null;
  if (there === "team") return owner ? "narrow" : "MOVE_NOT_ALLOWED";
  if (owner || names.has(`${was}!edit`)) return null;
  return names.has(`${there}!edit`) || opensToSomebodyNew(was, there, rows) ? "MOVE_VIEW_ONLY" : null;
}
