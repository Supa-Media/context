/** Every area under a tree, once each, in the order it is read. */
import type { AreaNode, Seat } from "../../areaSeat";

export function flatSeats(tree: AreaNode): Seat[] {
  const found = new Map<string, Seat>();
  function visit(node: AreaNode) {
    for (const child of node.areas) {
      if (found.has(child.seat.folder) || child.seat.folder === tree.seat.folder) continue;
      found.set(child.seat.folder, child.seat);
      visit(child);
    }
  }
  visit(tree);
  return [...found.values()];
}
