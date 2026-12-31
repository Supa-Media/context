/**
 * The check on every save of a CSV file an app declared (`sheetCatalog.js`), from a tool (`saveHooks.js`) or from the
 * app (`live/sheetWrite.js`). A file no app declared, one of that name outside its app's own folders
 * (`bindings/sheets.js`), or one whose app is off here, is a plain CSV: nothing is asked of it.
 */
import { sheetSaveProblem, withRowIds } from "../../../../packages/sdk/sheets.js";
import { sheetFolders } from "./bindings/sheets.js";
import { sheetCatalog } from "./sheetCatalog.js";
import { appSwitches } from "./switch.js";

/**
 * `{content}` to save, or `{refusal}` in a person's words. A tool's row without an ID is given one. A person `typing` in
 * the app gets back exactly what they typed, since the next save is made from the text they still have, and may leave a
 * row half filled in.
 *
 * @param {{path: string, previous: string | null, content: string, typing?: boolean, switchOf?: Function}} save `previous`
 *   is null for a new file
 */
export async function checkDeclaredSheet(store, { path, previous, content, typing = false, switchOf }, catalog = sheetCatalog, folders = sheetFolders) {
  const found = catalog.of(path);
  if (found === null || !(await (folders[found.app.id]?.(store, path) ?? true)) || !(await (switchOf ?? appSwitches(store))(found.app)())) return { content };
  const filled = typing ? content : withRowIds(found.sheet, previous, content);
  const problem = sheetSaveProblem(found.sheet, previous, filled, found.app.name, { typing });
  return problem === null ? { content: filled } : { refusal: `nothing was written: ${problem}.` };
}
