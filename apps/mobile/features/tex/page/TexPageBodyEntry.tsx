import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import { workspaceViewsNow } from "../../console/files/workspaceViewsNow";

type TexPageBodyComponent = typeof import("./TexPageBody").TexPageBody;

/**
 * What the Tex page draws. In a split web build it comes from the workspace views' chunk, beside the Tex chat it shares
 * parts with, so a first load does not carry it; elsewhere it is a plain `require` (`../../app/lazyView.tsx`).
 */
export const TexPageBody: ComponentType<ComponentProps<TexPageBodyComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../../console/files/workspaceViews").then((m) => m.TexPageBody), undefined, () => workspaceViewsNow()?.TexPageBody ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./TexPageBody").TexPageBody;
