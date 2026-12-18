/**
 * The seat menu, on every surface: the shared `Menu` (UI guide 3-components,
 * Menu), opened at the press point. The seat's head, the area and who holds
 * it, and how to reach them, sits above the actions (`header`, at every width), because
 * that is what the person opening it is usually triaging.
 */

import { useWindowDimensions } from "react-native";
import { Menu } from "../../../../design/components/Menu";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { densityFor } from "../../../../app/frame";
import { writeClipboard } from "../../../../design/clipboard";
import { SeatMenuHead, type SeatMenuId, type SeatMenuModel } from "./seatMenuParts";

export interface SeatMenuProps {
  model: SeatMenuModel;
  anchor?: Anchor;
  onSelect: (id: SeatMenuId) => void;
  onDismiss: () => void;
}

export function SeatMenu({ model, anchor, onSelect, onDismiss }: SeatMenuProps) {
  const items = [...model.items];
  const touch = densityFor(useWindowDimensions().width) === "compact";
  return (
    <Menu<SeatMenuId>
      items={items}
      {...(anchor === undefined ? {} : { anchor })}
      header={<SeatMenuHead model={model} touch={touch} onCopy={(text) => void writeClipboard(text)} />}
      onSelect={onSelect}
      onDismiss={onDismiss}
    />
  );
}
