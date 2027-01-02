import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "@context/organization/host/start";

type Editor = typeof import("./OrganizationFolder").OrganizationFolder;

// The Positions editor opens from both Settings and the organization folder.
// Both use this one lazy entry so the chart stays out of web startup.
export const OrganizationFolder: ComponentType<ComponentProps<Editor>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./OrganizationFolder").then((m) => m.OrganizationFolder))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./OrganizationFolder").OrganizationFolder;
