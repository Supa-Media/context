import { Menu } from "../design/components/Menu";
import type { Anchor } from "../design/components/popoverPlacement";
import { contextMenuItems } from "./contextMenu";
import type { MenuItem } from "./files/menuItem";
import type { ConsoleRoute } from "./nav";

/**
 * The child that actually leaves, under Leave.
 *
 * Leaving is recoverable only by being re-invited, so it takes two presses. The
 * shared `Menu` closes on every leaf it dispatches, so the confirmation cannot
 * be a row that re-labels itself and stays open. It is the one row of a
 * submenu instead: the first press on Leave pushes a page whose only other row
 * is "Press again to leave", which is the same two presses with the same words.
 */
const LEAVE_CONFIRM = "leave-confirm";

/**
 * The per-context menu, opened from the context's pill by a long press.
 *
 * Drawn by the shared `Menu` (UI guide 3-components, "Menu"): it opens from the
 * pill the person pressed, at the pill's rect, on a pointer layout and on a
 * phone alike. The pill measures itself and passes that rect as `anchor`; this
 * file only decides the rows. Dismissal (outside press, Escape, scroll) belongs
 * to `Menu`, so it is not repeated here.
 *
 * The rows are `contextMenuItems`: Open and Settings… for every context, and
 * Leave where the server would allow it. Each row keeps its `context-menu-<key>`
 * test id.
 */
export function ContextRowMenu({
  slug,
  anchor,
  canLeave = false,
  pinned = false,
  onSelect,
  onLeave,
  onDismiss,
}: {
  slug: string;
  /** The pill's rect, from `useMenuAnchor` on the pill. */
  anchor: Anchor;
  /** True when the viewer is not this context's owner — see `contextMenuItems`. */
  canLeave?: boolean;
  /** True for the pinned context, which offers Open and nothing else. */
  pinned?: boolean;
  /** Receives the chosen destination; closing is the caller's move. */
  onSelect: (route: ConsoleRoute) => void;
  /** Fires on the second press of Leave. See `LEAVE_CONFIRM`. */
  onLeave?: () => void;
  onDismiss: () => void;
}) {
  const offered = contextMenuItems(slug, { canLeave, pinned });
  const items: MenuItem<string>[] = offered.map((item) =>
    item.key === "leave"
      ? {
          id: item.key,
          label: item.label,
          danger: true,
          testID: "context-menu-leave",
          items: [
            {
              id: LEAVE_CONFIRM,
              label: "Press again to leave",
              danger: true,
              testID: "context-menu-leave-confirm",
            },
          ],
        }
      : { id: item.key, label: item.label, testID: `context-menu-${item.key}` },
  );
  return (
    <Menu
      items={items}
      anchor={anchor}
      onSelect={(id) => {
        if (id === LEAVE_CONFIRM) {
          onLeave?.();
          return;
        }
        const route = offered.find((item) => item.key === id)?.route;
        if (route !== undefined) onSelect(route);
      }}
      onDismiss={onDismiss}
    />
  );
}
