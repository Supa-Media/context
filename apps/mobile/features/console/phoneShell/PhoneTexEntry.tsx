import type { ComponentProps, ComponentType } from "react";
import { lazyView } from "../../app/lazyView";

type PhoneTexComponent = typeof import("./PhoneTex").PhoneTex;

/** The Tex tab, which loads when it is first opened, with the chat it draws (`PhoneToolsEntry.tsx` says how). */
export const PhoneTex: ComponentType<ComponentProps<PhoneTexComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../files/workspaceViews").then((m) => m.PhoneTex))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./PhoneTex").PhoneTex;
