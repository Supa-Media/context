import type { ComponentType } from "react";
import { lazyView } from "../app/lazyView";

/**
 * The vault link page, as `app/vault/[token].tsx` reaches it.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on it is its own chunk, fetched by somebody who opened a link Tex texted: nobody
 * else sees it, and it can do nothing without the network. With the flag off it is a plain `require` and the build
 * is what it was. The flag is written inline so Metro folds it (see `../app/lazyView.tsx`).
 */
export const VaultLinkScreen: ComponentType =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./VaultLinkScreen").then((m) => m.VaultLinkScreen))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./VaultLinkScreen").VaultLinkScreen;
