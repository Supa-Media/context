import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import { workspaceViewsNow } from "../files/workspaceViewsNow";

type VaultListComponent = typeof import("./VaultList").VaultList;

/**
 * A workspace's keys, for the vault's page and the right panel's Vault tab.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the list and its forms load with the note and folder views: nobody's first screen
 * shows a key. With the flag off it is a plain `require` and the build is what it was. The flag is written inline so
 * Metro folds it (see `../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */
export const VaultList: ComponentType<ComponentProps<VaultListComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../files/workspaceViews").then((m) => m.VaultList), undefined, () => workspaceViewsNow()?.VaultList ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./VaultList").VaultList;
