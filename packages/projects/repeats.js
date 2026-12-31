/**
 * Two projects with one number, and which of them keeps it (`docs/decisions/app-and-console/project-ids.md`).
 *
 * The older one keeps it and a copy gets the next, only when two things are certain. The number was given out before
 * Projects was last turned off (`n` is at most `off.last`), so the project it was given to was there by then. And exactly
 * one of the notes holding it was there by then, so that is the project and the newer ones are copies. Anything else may
 * be a number typed by hand into an old note, where the older note is the wrong one: nothing changes and the owner is told.
 *
 * `notes` is the notes holding `n`, `[{path, created}]`, `created` null when nobody knows. `off` is `{at, last}`, when
 * Projects was last turned off and the last number given out by then, or null for never. Answers `{keep, copies}`, or
 * null when it can't be told.
 */
export function settleRepeat(n, notes, off) {
  if (!Number.isFinite(off?.at) || !(n <= off.last) || !notes.every(({ created }) => Number.isFinite(created))) return null;
  const before = notes.filter(({ created }) => created < off.at);
  if (before.length !== 1 || notes.length < 2) return null;
  return { keep: before[0].path, copies: notes.filter((note) => note !== before[0]).map(({ path }) => path) };
}
