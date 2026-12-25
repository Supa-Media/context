import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type AddEmojiDialogComponent = typeof import("./AddEmojiDialog").AddEmojiDialog;

/** The dialog that adds an emoji. In a split web build it loads when it is first opened (see `../../app/lazyView.tsx`). */
export const AddEmojiDialog: ComponentType<ComponentProps<AddEmojiDialogComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./AddEmojiDialog").then((m) => m.AddEmojiDialog), NoPlaceholder)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./AddEmojiDialog").AddEmojiDialog;

function NoPlaceholder() {
  return null;
}
