import { useCallback } from "react";
import { useFrame } from "../../app/AppFrame";
import { TEX_ROUTE } from "../../tex/texComputer";
import { openPanelApp } from "./openPanel";
import type { AsideTab } from "./tabs";

/**
 * `openPanelApp` for a component inside the frame. A phone has no side panel,
 * so Tex there opens as its own page with Back (UI guide section 5: "Side panel:
 * opens full screen"), the way `?tex=1` lands on a phone (`texAsk.ts`).
 */
export function useOpenPanelApp(): (tab: AsideTab) => void {
  const frame = useFrame();
  const compact = frame.density === "compact";
  return useCallback(
    (tab: AsideTab) => {
      if (compact) {
        // Loaded on the press, not with the note: the note editor is mounted in many places that
        // have no router (the landing page's demo console, tests), and none of them press this.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        if (tab === "tex") (require("expo-router") as typeof import("expo-router")).router.push(TEX_ROUTE);
        return;
      }
      openPanelApp(frame, tab);
    },
    [frame, compact],
  );
}
