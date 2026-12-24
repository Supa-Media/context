import type { IconName } from "../../../design/components/icons/names";
import type { ColumnType } from "./sheetModel";

/** The kinds a drawing says better than a letter does; text, numbers and money keep "Aa", "#" and "$". */
export const TYPE_ICON: Partial<Record<ColumnType, IconName>> = {
  date: "calendar",
  person: "person",
  select: "tag",
  multiselect: "bulletList",
  checkbox: "check",
  link: "link",
  comments: "chat",
};
