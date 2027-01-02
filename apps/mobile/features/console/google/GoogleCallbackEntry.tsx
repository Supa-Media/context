import type { ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

/**
 * Google's way back, as `app/connect/google.tsx` reaches it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on it is its own chunk, fetched by somebody coming back from Google: nobody opens the
 * app on it, and it can do nothing without the network. The code and state are in its address and are only used once
 * the page is drawn, so a page that reloads for a lost chunk carries on.
 *
 * With the flag off it is a plain `require` and the build is what it was. The flag is written inline so Metro folds
 * it (see `app/lazyView.tsx`).
 */
export const GoogleCallbackScreen: ComponentType =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./GoogleCallbackScreen").then((m) => m.GoogleCallbackScreen))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./GoogleCallbackScreen").GoogleCallbackScreen;
