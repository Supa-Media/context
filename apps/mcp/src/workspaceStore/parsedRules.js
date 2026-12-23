import { PrivacyOverrides } from "../privacy/engine.js";

/**
 * The held rules' parsed form, by the rules object itself: `rows.rules()` answers the same object until its stored text
 * changes, so the folded index of note rules (`PrivacyOverrides.narrowingFolds`) is built once for them, not per call.
 * Nobody changes either in place.
 */
const parsedOnce = new WeakMap();

/** The held rules as `canSee` takes them: folder rules and per-note overrides (as `store/privacyAuthority.js` renders them). */
export function parsedRules(rules) {
  const kept = parsedOnce.get(rules);
  if (kept !== undefined) return kept;
  const overrides = new PrivacyOverrides();
  for (const note of rules.notes) overrides.set(note.path, note.visibility);
  const parsed = { rules: rules.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides };
  parsedOnce.set(rules, parsed);
  return parsed;
}
