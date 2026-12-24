import { drawnIcon } from "../drawnIcon";
import { TYPE_ICON } from "../sheet/typeIcons";
import { TYPE_GLYPH, type ColumnType } from "../sheet/sheetModel";

const TYPES = Object.keys(TYPE_GLYPH) as ColumnType[];

/** The mark before a drawn header's name, from its column's glyph: the same drawing the sheet's own header has, or the letters. */
export function typeMark(glyph: string): HTMLElement {
  const mark = document.createElement("span");
  mark.className = "cm-lp-csv-glyph";
  const type = TYPES.find((one) => TYPE_GLYPH[one] === glyph);
  const icon = type === undefined ? undefined : TYPE_ICON[type];
  if (icon === undefined) mark.textContent = glyph;
  else mark.append(drawnIcon(icon, "cm-lp-csv-type"));
  return mark;
}
