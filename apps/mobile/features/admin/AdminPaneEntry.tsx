import type { ComponentType } from "react";
import type { AdminPaneProps } from "./AdminPane";
import { lazyView } from "../app/lazyView";

/**
 * The staff console, as the `/admin` routes reach it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the console (the web one in
 * `console/StaffConsole.web.tsx`, and the phone app's `AdminPane`, with every
 * tab, chart and table under `features/admin/`) is one chunk (`adminViews.ts`), fetched
 * when a person opens `/admin`, so nobody else's first load carries it. With
 * the flag off each is a plain `require` and the build is what it was. The
 * flag is written inline so Metro folds it (see `../app/lazyView.tsx`).
 * Projects/app-code-split, S3.
 */
export const StaffConsole: ComponentType<object> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./adminViews").then((m) => m.StaffConsole))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./console/StaffConsole").StaffConsole;

export const AdminPane: ComponentType<AdminPaneProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./adminViews").then((m) => m.AdminPane))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./AdminPane").AdminPane;
