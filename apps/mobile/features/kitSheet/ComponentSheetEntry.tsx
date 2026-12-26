import type { ComponentType } from "react";
import { lazyView } from "../app/lazyView";

/**
 * The component sheet, as `app/preview/kit.tsx` reaches it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the sheet and what only it uses are their
 * own chunk, fetched when `/preview/kit` opens. Nothing in the app links to
 * that page, so no first load should carry it. With the flag off it is a plain
 * `require` and the build is what it was. The flag is written inline so Metro
 * folds it (see `../app/lazyView.tsx`).
 */
export const ComponentSheet: ComponentType =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./ComponentSheet").then((m) => m.ComponentSheet))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./ComponentSheet").ComponentSheet;
