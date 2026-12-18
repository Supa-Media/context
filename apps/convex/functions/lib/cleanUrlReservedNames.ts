/**
 * The names Clean URLs (SUPA-233) puts at the top of the address. With `urls.clean-urls` on, `/<workspace>` sits where
 * the app and its Workers already serve pages (`/sign-in`, `/agents`, `/claude`, ...), so none of these may be newly
 * claimed as a handle or a slug (`RESERVED_NAMES` in `names.ts`).
 *
 * They are NOT group labels' business (`RESERVED_GROUP_LABELS` does not take them): a group is stored as
 * `<slug>-<label>` and never sits at the top of the address, so a label such as `claude` keeps working. A claim made
 * before the reservation keeps resolving for its members (`resolveMyName`); the `Reserved names occupancy` workflow
 * says whether any such claim exists before the flag goes on.
 */
export const CLEAN_URL_RESERVED_NAMES: readonly string[] = [
  "sign-in",
  "sign-up",
  "agents",
  "grokbot",
  "claude",
  "shared-ai-memory",
  "drawing-assets",
  "texts-simulator",
];
