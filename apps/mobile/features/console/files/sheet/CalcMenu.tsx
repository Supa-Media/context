/**
 * A footer's calculation, picked from what fits the column's type: text has
 * the counts (Count, Empty, Filled), a number or money column also has Sum,
 * Average, Min and Max above a rule, a date also has Latest. Each choice shows
 * its figure on the right, so a person sees what they are picking. A view
 * choice for this session, like sort and filter.
 *
 * The shared `Menu` (UI guide 3-components, Menu), anchored under the footer
 * cell it opens from.
 */

import { Menu } from "../../../design/components/Menu";
import type { MenuItem } from "../menuItem";
import { calcsFor, calcValue, type CalcKind, type SheetColumn, type SheetData } from "./sheetModel";
import type { Anchor } from "../../../design/components/Popover";

export function CalcMenu({
  current,
  column,
  sheet,
  shown,
  anchor,
  onPick,
  onClose,
}: {
  current: CalcKind;
  column: SheetColumn;
  sheet: SheetData;
  /** The rows that show, whose figures the choices preview. */
  shown: number[];
  anchor: Anchor | null;
  onPick: (kind: CalcKind) => void;
  onClose: () => void;
}) {
  const { figures, counts } = calcsFor(column.type);
  const row = (kind: CalcKind, separatorBefore: boolean): MenuItem<CalcKind> => ({
    id: kind,
    label: kind,
    checked: kind === current,
    ...(separatorBefore ? { separatorBefore } : {}),
    ...(kind === "None" ? {} : { value: String(calcValue(kind, sheet, column, shown)) }),
  });
  const items: MenuItem<CalcKind>[] = [
    ...figures.map((kind) => row(kind, false)),
    ...counts.map((kind, index) => row(kind, index === 0 && figures.length > 1)),
  ];
  return (
    <Menu<CalcKind>
      items={items}
      {...(anchor === null ? {} : { anchor: anchor.button })}
      sheet={{ items }}
      onSelect={onPick}
      onDismiss={onClose}
    />
  );
}
