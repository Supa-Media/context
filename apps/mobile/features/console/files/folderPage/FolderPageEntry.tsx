import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../../app/lazyView";
import { workspaceViewsNow } from "../workspaceViewsNow";

type FolderPageComponent = typeof import("./FolderPage").FolderPage;

/**
 * The folder page, as `FolderView` and the org page's bot panel reach it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the page and everything only it draws (the
 * Files · List · Board views, the areas chart, bot pages, project lifecycles,
 * task lanes and the side panel) loads with the other folder and note views
 * as one chunk (`../workspaceViews.ts`), fetched the first time one opens, so
 * a first load that never opens one doesn't carry it.
 * The small pieces other surfaces share (`areas/seat`, `pageCache`, `Glyphs`,
 * `statuses`, `taskProps`) stay where they are. With the flag off it is a
 * plain `require` and the build is what it was. The flag is written inline so
 * Metro folds it (see `../../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */
export const FolderPage: ComponentType<ComponentProps<FolderPageComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../workspaceViews").then((m) => m.FolderPage), undefined, () => workspaceViewsNow()?.FolderPage ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./FolderPage").FolderPage;

export type { FolderPageHost } from "./useFolderPage";
