import type { ComponentProps, ComponentType } from "react";
import { lazyView, loadWorkspaceViews } from "@context/mail/host/start";

type MailPageComponent = typeof import("./MailPage").MailPage;

// Mail owns the values the host keeps between visits and the views it loads on demand.
declare module "@context/mail/host/start" {
  interface MailTypes {
    BotView: import("../app/ports").BotView;
    draft: import("../app/data/compose").Draft;
    address: import("./mailAddress").MailAddress;
    MailPage: MailPageComponent;
    LiveAgentMail: typeof import("../app/live/LiveAgentMail").LiveAgentMail;
  }
}

/**
 * The older Mail page, for a person without the Agent Mail app. In a split web build it loads with the note itself
 * (`files/workspaceViews.ts`), so a first load does not carry it; elsewhere it is a plain `require` (`apps/mobile/features/app/lazyView.tsx`).
 */
export const MailPage: ComponentType<ComponentProps<MailPageComponent>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => loadWorkspaceViews!().then((m) => m.MailPage))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./MailPage").MailPage;
