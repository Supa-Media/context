import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type TexChatTabComponent = typeof import("./TexChatTab").TexChatTab;

/**
 * The right panel's Tex chat.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, it comes from the workspace views' chunk, because Agent Mail's Tex tile draws the
 * same chat from there: a chunk of its own would put what the two share back in the first load. The panel mounts it
 * hidden soon after the console has loaded (`AsidePanel`), which fetches it ahead of being opened. With the flag off it
 * is a plain `require`. The flag is written inline so Metro folds it (see `../../app/lazyView.tsx`).
 * Projects/app-code-split, S3.
 */
export const TexChatTab: ComponentType<ComponentProps<TexChatTabComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../../console/files/workspaceViews").then((m) => m.TexChatTab))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./TexChatTab").TexChatTab;
