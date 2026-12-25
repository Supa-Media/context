import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type PhoneInboxComponent = typeof import("./PhoneInbox").PhoneInbox;

/**
 * Inbox, which only the demo still opens on a phone: anyone signed in gets the phone's tabs and their own Notes
 * (`../phoneShell/PhoneNotes.tsx`). So in a split web build it loads when it is opened (see `../../app/lazyView.tsx`).
 */
export const PhoneInbox: ComponentType<ComponentProps<PhoneInboxComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../files/workspaceViews").then((m) => m.PhoneInbox))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PhoneInbox").PhoneInbox;
