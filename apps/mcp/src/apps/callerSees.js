/**
 * Whether the caller may see a note, as two yes or no questions, for an app that reads nothing. Part of
 * `callerNotes.js`, and apart from it because the gateway's own read and save load what asks this
 * (`bindings/notes.js`).
 *
 *  - `sees(path)`: whether the caller may open it.
 *  - `seenAlike(paths, tier)`: whether the caller may open them all and each is seen by exactly `tier`, "team" or
 *    "private": what one says may then be repeated in another. False for a note shared any other way.
 */
import { canSee, effectiveVisibility } from "../privacy/engine.js";

export function seesAs({ scope, rules, overrides }) {
  const sees = (path) => canSee(path, scope, rules, overrides);
  return Object.freeze({
    sees,
    seenAlike: (paths, tier) => ["team", "private"].includes(tier)
      && paths.every((path) => sees(path) && effectiveVisibility(path, rules, overrides) === tier),
  });
}
