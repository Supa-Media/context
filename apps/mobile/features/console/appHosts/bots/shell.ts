import type { NeedsMore, Nothing } from "../needsMore";
export { useFrame } from "../../../app/AppFrame";
export { densityFor } from "../../../app/frame";
export { useOptionalGlobalSearchParams } from "../../../app/useOptionalLocalSearchParams";
export { useFillSide } from "../../aside/SideBody";
export { useAsideChoice } from "../../aside/asideChoice";
export { useOpenPanelApp } from "../../aside/openPanelApp";
export { useFocusBack } from "../../files/folderPage/tasks/usePanelBox";
export type { MenuItem } from "../../files/menuItem";

type Fits<Host extends Contract, Contract> = Host;
export type HostShell = Fits<typeof import("./shell"), typeof import("@context/bots/host/shell")>;
export type HostShellAsks = Nothing<NeedsMore<typeof import("./shell"), typeof import("@context/bots/host/shell")>>;
