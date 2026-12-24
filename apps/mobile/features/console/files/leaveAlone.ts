/** Whether a sideways drag begun here is somebody else's: the text's while they write, or a wide table's own. */
export function leaveAlone(target: EventTarget | null, until: HTMLElement): boolean {
  const at = document.activeElement as HTMLElement | null;
  if (at !== null && (at.isContentEditable || at.tagName === "INPUT" || at.tagName === "TEXTAREA")) return true;
  for (let node = target as HTMLElement | null; node !== null && node !== until; node = node.parentElement) {
    if (node.scrollWidth <= node.clientWidth + 1) continue;
    const flow = getComputedStyle(node).overflowX;
    if (flow === "auto" || flow === "scroll") return true;
  }
  return false;
}

/** Whether some words are selected, whose ends a finger may be moving. */
export function selecting(): boolean {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed;
}
