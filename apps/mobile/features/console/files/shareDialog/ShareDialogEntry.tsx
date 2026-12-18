import type { ComponentType } from "react";
import { lazyView } from "../../../app/lazyView";
import type { ShareDialogProps } from "./props";

/**
 * The share dialog, as its live wrapper opens it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the dialog (people, link options, general
 * access, the recipient picker) is its own chunk, fetched the first time a
 * person opens Share. While it loads nothing is drawn, so no empty frame
 * flashes over the page. With the flag off it is a plain `require` and the
 * build is what it was. The flag is written inline so Metro folds it (see
 * `../../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */
export const ShareDialog: ComponentType<ShareDialogProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../ShareDialog").then((m) => m.ShareDialog), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("../ShareDialog").ShareDialog;

function NoPlaceholder() {
  return null;
}
