import { forgetHeldGrants } from "./consoleGrantCache";
import { noteReaderHandoff } from "../console/files/noteReaderHandoff";
import { mailAhead } from "../console/mail/page/mailAhead";

/**
 * Drop every token this page holds, wherever it is waiting: the grant cache, the note reader's hand-over and Agent
 * Mail's early start. Called at each sign-out. The server ends them too, with the session
 * (`apps/convex/functions/lib/accessHandOff/signedOut.ts`); this is so the page has none to use, at once.
 */
export function forgetConsoleGrants(): void {
  forgetHeldGrants();
  noteReaderHandoff().forget();
  mailAhead().forget();
}
