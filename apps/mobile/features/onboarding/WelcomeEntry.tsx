import type { ComponentType } from "react";
import { lazyView } from "../app/lazyView";

/**
 * The first run, as `app/(app)/welcome.tsx` reaches it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on it is its own chunk, fetched when a new person gets there: everybody else opens the
 * app on their notes and never sees it, and setting up an account needs the network anyway. With the flag off it is a
 * plain `require` and the build is what it was. The flag is written inline so Metro folds it (see `../app/lazyView.tsx`).
 */
export const WelcomeScreen: ComponentType =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./WelcomeScreen").then((m) => m.WelcomeScreen))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./WelcomeScreen").WelcomeScreen;
