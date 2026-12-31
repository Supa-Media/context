// Which app a CSV file belongs to, by its name alone, from the bundled manifests' `sheets` (`packages/sdk/sheets.js`).
// The gateway checks a save with it and the workspace object indexes rows with it, so both mean the same file.
import { isDeclaredFile } from "../../../../packages/sdk/sheets.js";
import { bundledApps } from "./catalog.js";

export function compileSheets(manifests) {
  const found = manifests.flatMap(app => (app.sheets ?? []).map(sheet => Object.freeze({ key: `${app.id}/${sheet.id}`, app, sheet })));
  if (new Set(found.map(({ sheet }) => sheet.file)).size !== found.length) throw new TypeError("Two apps use one file name");
  return Object.freeze({
    all: Object.freeze(found),
    /** `{key, app, sheet}` for a file an app declared, else null. */
    of: path => found.find(({ sheet }) => isDeclaredFile(sheet, path)) ?? null,
  });
}

export const sheetCatalog = compileSheets(bundledApps.map(({ manifest }) => manifest));
