import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type Views = typeof import("./homeViews");

/**
 * Home and Inbox on a phone, which only a visitor and the demo still open: anyone signed in gets the phone's tabs and
 * their own Notes (`../phoneShell/PhoneNotes.tsx`). A visit begins on a page, so in a split web build these load when
 * Home is first gone to and not with the first screen (see `../../app/lazyView.tsx`).
 */
export const PhoneHome: ComponentType<ComponentProps<Views["PhoneHome"]>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./homeViews").then((m) => m.PhoneHome))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PhoneHome").PhoneHome;

export const PhoneInbox: ComponentType<ComponentProps<Views["PhoneInbox"]>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./homeViews").then((m) => m.PhoneInbox))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PhoneInbox").PhoneInbox;
