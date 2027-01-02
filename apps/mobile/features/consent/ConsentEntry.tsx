import type { ComponentType } from "react";
import { lazyView } from "../app/lazyView";

/**
 * The consent page, as `app/authorize.tsx` reaches it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on it is its own chunk, fetched by somebody sent here by an AI client: nobody opens
 * the app on it, and it can do nothing without the network. Everything the page needs is in its address, so a page
 * that reloads for a lost chunk carries on.
 *
 * With the flag off it is a plain `require` and the build is what it was. The flag is written inline so Metro folds
 * it (see `app/lazyView.tsx`).
 */
export const ConsentScreen: ComponentType =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./ConsentScreen").then((m) => m.ConsentScreen))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./ConsentScreen").ConsentScreen;
