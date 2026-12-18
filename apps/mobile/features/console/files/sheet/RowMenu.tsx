/**
 * A row's menu, opened from its number in the gutter (a press on a pointer, a
 * long-press on a phone): insert a row above or below, or delete this one.
 *
 * The shared `Menu` (UI guide 3-components, Menu), anchored where the number
 * was pressed. Deleting drops every value in the row, so Delete is a parent
 * whose only child is "Delete row N and its values": the second press is a
 * page of its own, the same two-step the sheet has always had.
 */

import { Menu } from "../../../design/components/Menu";
import type { MenuItem } from "../menuItem";
import type { Anchor } from "./Popover";

type RowId = "above" | "below" | "delete" | "deleteNow";

export function RowMenu({
  number,
  label,
  anchor,
  onInsert,
  onDelete,
  onClose,
}: {
  /** The row's number as the gutter shows it. */
  number: number;
  /** The row's first value, to say which row this is. */
  label: string;
  anchor: Anchor | null;
  onInsert: (side: "above" | "below") => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const items: MenuItem<RowId>[] = [
    { id: "above", label: "Insert row above" },
    { id: "below", label: "Insert row below" },
    {
      id: "delete",
      label: "Delete row",
      danger: true,
      separatorBefore: true,
      items: [{ id: "deleteNow", label: `Delete row ${number} and its values`, danger: true }],
    },
  ];
  return (
    <Menu<RowId>
      items={items}
      {...(anchor === null ? {} : { anchor: { x: anchor.x, y: anchor.bottom } })}
      title={`Row ${number}`}
      {...(label === "" ? {} : { titleDetail: label })}
      sheet={{ items }}
      onSelect={(id) => {
        if (id === "above" || id === "below") onInsert(id);
        else if (id === "deleteNow") onDelete();
      }}
      onDismiss={onClose}
    />
  );
}
