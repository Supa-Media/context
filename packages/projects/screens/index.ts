/** What Projects draws. The host reaches these through its list of bundled apps, and nothing else here. */
import type { FolderAppViews } from "@context/sdk/folder";
import { PanelHealth } from "./PanelHealth";
import { PanelLinks } from "./PanelLinks";

export { Checks } from "./Checks";
export { projectsItems } from "./items";
export { projectsViews } from "./views";

/** The rebuilt pages. The host draws each in place of its old one in `projectsViews` for whoever has the switch on. */
export const projectsRebuilt = { panel: { Health: PanelHealth, Links: PanelLinks } } satisfies { panel: Partial<FolderAppViews["panel"]> };
