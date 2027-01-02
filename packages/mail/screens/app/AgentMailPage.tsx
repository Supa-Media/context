/**
 * Agent Mail as a full-page app (SUPA-290, on the rows of SUPA-292). `screens/page/MailSlot.tsx` draws this in the document
 * slot for a person with the `mail.agent-mail-app` flag; everyone else gets the older page.
 */

import type { ComponentType } from "react";
import type { FolderListSource } from "@context/mail/host/notes";
import type { Presence } from "@context/mail/host/people";
import { lazyView, loadWorkspaceViews, workspaceViewsNow } from "@context/mail/host/start";
import type { MailRoute } from "../page/MailRouteContext";
import { MailFrame } from "./MailFrame";

/** The flag that opens this page in place of the older mail page (`flags.cjs`). */
export const AGENT_MAIL_APP_FLAG = "mail.agent-mail-app";

export type AgentMailPageProps = {
  route: MailRoute;
  compact: boolean;
  /** Open a note in the document slot, leaving the page. */
  onOpen: (path: string) => void;
  onClose: () => void;
  /** The live room of the note in the console's editor, which a page opened over a thread is typed through. */
  presence?: Presence;
  /** The workspace's notes by folder, where a bot's card and files are found. */
  folderLists?: FolderListSource;
};

/**
 * Nothing of the page runs until someone with the flag opens it. Where the build splits, it loads with the note and
 * folder views it shares an editor with (`apps/mobile/features/console/files/workspaceViews.ts`): a chunk of its own would move everything the
 * two share into the first load. Where it doesn't split, as in the phone apps, the `require` stays inside the branch: in a
 * function of its own it would be in every build's first load. Until it is here, `MailFrame` holds its place.
 */
export const AgentMailPage: ComponentType<AgentMailPageProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => loadWorkspaceViews!().then((m) => m.LiveAgentMail), MailFrame, () => workspaceViewsNow()?.LiveAgentMail ?? null)
    : lazyView(
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        async () => (require("./live/LiveAgentMail") as typeof import("./live/LiveAgentMail")).LiveAgentMail,
        MailFrame,
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        () => (require("./live/LiveAgentMail") as typeof import("./live/LiveAgentMail")).LiveAgentMail,
      );
