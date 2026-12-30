import * as hooks from "../projects/saveHooks.js";
import { positionNumberForWrite } from "../projects/positionNumbering.js";
import { phase } from "../mcp/phase.js";

// Fixed bindings, one call per stage. A workspace cannot register code,
// and changing the offered MCP tools never switches off save integrity.
export const checkNoteSave = hooks.checkSave;
export const afterSheetSave = hooks.sheetSaved;

export function prepareNoteSave(store, save) {
  if (!save.stamp) return { content: save.content };
  return hooks.prepareSave(store, save, text => phase(store, "write_position_number", () =>
    positionNumberForWrite(store, save.path, text, save.previous)));
}
