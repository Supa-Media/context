/**
 * Whether a reader may see a path, remembered: the same `canSee` over the same rules, names and path gives the same
 * answer, and a listing asked it again for every file in the tree each time.
 *
 * An answer is kept under everything `canSee` reads, so nothing has to remember to drop one:
 * - the parsed rules, by the object itself: `rows.rules()` reads the stored text on every call and `parsedRules.js`
 *   gives new rules a new object, so the first ask after a rule changes starts with nothing remembered;
 * - the reader's scope and names, worked out again on each call (`serve.js` `judgeFor`), so someone taken out of a
 *   group, or out of the workspace, is another reader from their next ask;
 * - the path, so a moved note is asked about where it is now.
 */

import { canSee } from "../privacy/engine.js";

/** The readers remembered for one set of rules, the one longest unused going first, and the paths for each. */
export const READERS_REMEMBERED = 8;
export const PATHS_REMEMBERED = 50_000;

/** Parsed rules, then reader, then path: whether they may see it. */
const answers = new WeakMap();

function answersFor(parsed, reader) {
  if (!answers.has(parsed)) answers.set(parsed, new Map());
  const byReader = answers.get(parsed);
  const key = JSON.stringify([reader.scope, ...[...reader.tokens].sort()]);
  const kept = byReader.get(key) ?? new Map();
  byReader.delete(key);
  byReader.set(key, kept);
  if (byReader.size > READERS_REMEMBERED) byReader.delete(byReader.keys().next().value);
  return kept;
}

/**
 * `sees(row)` for one reader under one set of parsed rules.
 *
 * @param {{rules: object[], overrides: Map<string, string>}} parsed
 * @param {{scope: "private"|"team", tokens: ReadonlySet<string>}} reader
 */
export function rememberedSees(parsed, reader) {
  let kept = null;
  return (row) => {
    if (row === null) return false;
    kept ??= answersFor(parsed, reader);
    const before = kept.get(row.path);
    if (before !== undefined) return before;
    const seen = canSee(row.path, reader.scope, parsed.rules, parsed.overrides, reader.tokens);
    if (kept.size >= PATHS_REMEMBERED) kept.clear();
    kept.set(row.path, seen);
    return seen;
  };
}
