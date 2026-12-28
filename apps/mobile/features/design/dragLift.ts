import type { Theme } from "./theme";

/** Room round the copy for its shadow, which a browser cuts off at the edge of what it is given. */
const ROOM = 40;

/**
 * What follows the pointer while a row or card is dragged: the thing itself,
 * lifted (UI guide, section 6). A browser's own picture of it is flat, and see
 * through where the row has no ground of its own.
 *
 * A copy on the menu's ground with the menu's depth, a hair larger, held by
 * the point it was picked up at. The browser photographs it as the drag
 * begins, so it is taken off the page straight after.
 */
export function liftDragged(event: DragEvent, node: HTMLElement, theme: Pick<Theme, "colors" | "shadows">): void {
  if (typeof event.dataTransfer?.setDragImage !== "function") return;
  const box = node.getBoundingClientRect();
  if (!(box.width > 0)) return;
  const copy = node.cloneNode(true) as HTMLElement;
  Object.assign(copy.style, {
    width: `${box.width}px`,
    height: `${box.height}px`,
    margin: "0",
    opacity: "1",
    borderRadius: "8px",
    overflow: "hidden",
    backgroundColor: theme.colors.menuSurface,
    boxShadow: theme.shadows.popup,
    transform: "scale(1.02)",
  });
  // It was under the pointer when it was picked up: its hover wash stays behind.
  for (const pressed of copy.querySelectorAll<HTMLElement>('[role="button"],button')) pressed.style.backgroundColor = "transparent";
  const frame = document.createElement("div");
  frame.setAttribute("aria-hidden", "true");
  Object.assign(frame.style, { position: "fixed", top: "-2000px", left: "0", padding: `${ROOM}px`, pointerEvents: "none" });
  frame.append(copy);
  document.body.append(frame);
  event.dataTransfer.setDragImage(frame, event.clientX - box.left + ROOM, event.clientY - box.top + ROOM);
  setTimeout(() => frame.remove(), 0);
}
