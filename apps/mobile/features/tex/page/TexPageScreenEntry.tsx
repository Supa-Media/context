import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type TexPageScreenComponent = typeof import("./TexPageScreen").TexPageScreen;

/**
 * The Tex page. In a split web build it loads with the note itself (`../../console/files/workspaceViews.ts`), so a first
 * load of anything else does not carry it; elsewhere it is a plain `require` (`../../app/lazyView.tsx`).
 */
export const TexPageScreen: ComponentType<ComponentProps<TexPageScreenComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../../console/files/workspaceViews").then((m) => m.TexPageScreen))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./TexPageScreen").TexPageScreen;
