/**
 * Writing a form's empty response file, for `ensureFormResponseFiles` (`formOps.ts`): narrowed first when it is an
 * answers sheet, and written only where nothing is.
 */

import { emptyResponsesFile } from "../../../mcp/src/forms.js";
import { isCsvResponses } from "../../../mcp/src/forms/csvResponses.js";
import type { FileStore } from "./fileOps";

/** The access-rows slice of a store opened with the rules (`apps/mcp/src/store/privacyAuthority.js` `rowAccess`). */
interface RowAccess {
  setTier(path: string, tier: "private"): Promise<{ ok?: boolean } | undefined>;
  inherits(path: string, tier: "private"): boolean;
}

/**
 * Write the empty response file at `path`. Its etag when written, `null` when something was already there,
 * `"uncreatable"` when the store cannot create absent-only, and `"unnarrowed"` when it is an answers sheet that
 * could not be made the owners' alone, so nothing was written.
 */
export async function seedResponsesFile(
  store: FileStore,
  path: string,
  config: Parameters<typeof emptyResponsesFile>[0],
): Promise<{ etag: string } | null | "unnarrowed" | "uncreatable"> {
  /*
    A new answers sheet (`.csv`) is the owners' alone, whatever its folder says (Steve Jobs, 2026-12-04, option a:
    `docs/decisions/forms/answers-sheet.md`). Narrowed here, before its bytes land, as the gateway's
    `ensureFormResponseFiles` does, so every road that writes a form gets it (the console's save and an Obsidian
    plugin's `vault.create` alike) and no member ever reads the sheet at its folder's tier first.

    Fail closed: a narrowing that fails, or a store with no access rows to narrow in, creates no sheet. The form is
    then not collecting yet, which the author is told and a save mends; a sheet made at the folder's tier and
    narrowed after was the leak (Pass 21 F-C2), because the retry found it already made and never narrowed it.
  */
  const ownersOnly = isCsvResponses(config);
  // SUPA-484: the create is absent-only, and where the store cannot guarantee that there is no unconditional fallback.
  // Refuse visibly and write nothing; the author can save again to retry.
  if (store.capabilities?.conditionalCreate !== true) return "uncreatable";
  if (ownersOnly && !(await narrowNewSheet(store, path))) return "unnarrowed";
  // The new sheet's tier, so the workspace object may adopt its row as private (`store/objectLookup.js`).
  const tier = ownersOnly ? { tier: "private" as const } : {};

  /*
    Conditional on *absence* where the store has proven it honours one, which
    is the rule `importVaultFiles` states at length and this follows rather
    than restates: sending the precondition to a backend that ignores it is
    how a write that should have been skipped comes back reported as created,
    with somebody's file gone under it.

    The gap matters here for its own reason: two editors saving one form at
    once, or a submission landing in between, would otherwise have the later
    empty file erase the earlier responses.
  */
  return store.put(path, emptyResponsesFile(config) as string, { onlyIf: { absent: true }, ...tier });
}

/**
 * Make the row a new answers sheet will take private before it exists (a pending tier, adopted when the sheet is
 * made). True when it is private now; false when it could not be made so, which creates no sheet.
 */
async function narrowNewSheet(store: FileStore, path: string): Promise<boolean> {
  const rows = (store as { rowAccess?: RowAccess }).rowAccess;
  if (rows === undefined) return false;
  if (rows.inherits(path, "private")) return true;
  try {
    return (await rows.setTier(path, "private"))?.ok === true;
  } catch {
    return false;
  }
}
