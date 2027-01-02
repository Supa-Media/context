import type { NeedsMore, Nothing } from "../needsMore";
import { createElement, type ComponentProps } from "react";
import { FolderPage as Page } from "../../files/folderPage/FolderPageEntry";

export function FolderPage(props: ComponentProps<typeof Page>) {
  return createElement(Page, props);
}
export type { FolderPageHost } from "../../files/folderPage/useFolderPage";
export type { Listings } from "../../files/data/useDataWorkspace";

/** What Organization reads that is optional, so `Fits` alone would let the console rename it. Without `setProperties` the app turns read-only. */
type Host = import("../../files/folderPage/useFolderPage").FolderPageHost;
export type ReadByOrganization = Pick<Host, "me"> & { source: Pick<Host["source"], "loadAbouts" | "setProperties"> };

type Fits<Host extends Contract, Contract> = Host;
/** Everything Organization's contract declares, supplied and of a type that fits. */
export type HostFolder = Fits<typeof import("./folder"), typeof import("@context/organization/host/folder")>;
export type HostFolderAsks = Nothing<NeedsMore<typeof import("./folder"), typeof import("@context/organization/host/folder")>>;
