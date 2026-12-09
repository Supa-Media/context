import type { FrameApi } from "../../app/appFrame/context";
import { chooseAsideTab } from "./asideChoice";
import type { AsideTab } from "./tabs";

/**
 * Open the side panel on one of the rail's panel apps, as a press on its rail
 * button does: the tab chosen, and the panel unfolded if it was folded or
 * opened if it was shut. `null` unfolds the panel on whatever it last showed.
 *
 * The one path for this: the rail itself (`AsidePanel`) and anything in the
 * page that opens a panel app (the Ask Tex starter's button) both call it, so
 * the two never open the panel differently.
 */
export function openPanelApp(
  frame: Pick<FrameApi, "state" | "toggleAside" | "setAsideFolded">,
  tab: AsideTab | null,
  choose: (tab: AsideTab) => void = chooseAsideTab,
): void {
  if (tab !== null) choose(tab);
  if (frame.state.asideOpen) frame.setAsideFolded(false);
  else frame.toggleAside();
}
