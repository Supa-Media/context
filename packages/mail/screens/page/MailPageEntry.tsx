import type { ComponentProps, ComponentType } from "react";
import { lazyView, loadWorkspaceViews } from "@context/mail/host/start";

type MailPageComponent = typeof import("./MailPage").MailPage;

/**
 * The older Mail page, for a person without the Agent Mail app. In a split web build it loads with the note itself
 * (`files/workspaceViews.ts`), so a first load does not carry it; elsewhere it is a plain `require` (`apps/mobile/features/app/lazyView.tsx`).
 */
export const MailPage: ComponentType<ComponentProps<MailPageComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => loadWorkspaceViews!().then((m) => m.MailPage))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./MailPage").MailPage;
