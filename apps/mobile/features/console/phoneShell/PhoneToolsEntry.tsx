import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type PhoneToolsComponent = typeof import("./PhoneTools").PhoneTools;

/**
 * The drawer beside an open note. In a split web build it loads with the note itself (`files/workspaceViews.ts`),
 * which is the only page it opens on; elsewhere it is a plain `require` (see `../../app/lazyView.tsx`).
 */
export const PhoneTools: ComponentType<ComponentProps<PhoneToolsComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../files/workspaceViews").then((m) => m.PhoneTools))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PhoneTools").PhoneTools;
