import type { ComponentType } from "react";
import { lazyView } from "../app/lazyView";
import type { LocationProps } from "./locationProps";

// Settings and creation both use this Mac-only screen. Keep its illustrations
// out of the shared web entry even when both pages are separate lazy chunks.
export const WorkspaceLocation: ComponentType<LocationProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./WorkspaceLocation").then((m) => m.WorkspaceLocation))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./WorkspaceLocation").WorkspaceLocation;
