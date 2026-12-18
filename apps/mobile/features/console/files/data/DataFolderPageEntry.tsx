import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../../app/lazyView";

type DataFolderPageComponent = typeof import("./DataFolderPage").DataFolderPage;

/**
 * The data folder's pages, as the folder view draws them.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the Data page, a source's page, the
 * metrics page and the sheets they show load with the folder page, as one
 * chunk (`../folderPage/folderViews.ts`), fetched the first time either opens. With the flag off it is a plain `require` and the build is
 * what it was. The flag is written inline so Metro folds it (see
 * `../../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */
export const DataFolderPage: ComponentType<ComponentProps<DataFolderPageComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../folderPage/folderViews").then((m) => m.DataFolderPage))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./DataFolderPage").DataFolderPage;

export { isDataPage } from "./isDataPage";
