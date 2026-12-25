/**
 * The file tree folds away while the side panel is on screen, and comes back
 * when it goes — only if it was showing when the panel came.
 *
 * Notion's side peek, as the owner asked for it (2026-09-28): the panel wants
 * the width, and the tree is the one thing on the screen that can give it
 * without hiding what was pressed. Remembered here, for as long as the panel
 * is open, and nowhere else: somebody who had the tree folded keeps it
 * folded, and somebody who brings it back while the panel is open keeps it.
 *
 * The frame's own field, set through `setExplorerFolded` rather than flipped,
 * so a second run of this effect (React's development double effects) folds
 * nothing twice. Called by the panel itself, so it holds exactly while the
 * panel is drawn: moving from row to row keeps it, and closing it, switching
 * to Notes, or leaving the page — Expand, another folder — brings the tree
 * back the same way.
 *
 * Only where the panel lies beside the list. Drawn in place of it (a narrow
 * project List, `fold` false), the panel needs no width from the tree, and
 * folding it anyway is what made the page flip forever: the tree folded, the
 * page grew past the narrow line, the panel moved beside the list and the
 * in-place one unmounted and gave the tree back, the page narrowed again, and
 * round (Dev, 2026-12-07).
 */

import { useLayoutEffect, useRef } from "react";
import { useFrame } from "../../../../app/appFrame/context";

export function useFoldTree(fold = true): void {
  const frame = useFrame();
  // Read when the panel opens and closes, not a reason to run again.
  const latest = useRef(frame);
  latest.current = frame;
  // Before the page is drawn: coming back to a page with its panel open never shows the tree and then folds it.
  useLayoutEffect(() => {
    if (!fold) return;
    const shown = latest.current.regions.explorer === "column";
    if (shown) latest.current.setExplorerFolded(true);
    return () => {
      if (shown) latest.current.setExplorerFolded(false);
    };
  }, [fold]);
}
