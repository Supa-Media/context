import { createPageMemory, type PageMemory } from "@context/sdk/page";
import { currentEpoch } from "../offline/epoch";
import { onForgetPages } from "./forgetPages";

/**
 * What the console's pages were last drawn from, for the session it was made in. Signing out can wait for a connection
 * with the console still up, so it is emptied there and then (`forgetPages`), and keeps nothing once the session is over.
 */
export function sessionPageMemory(): { memory: PageMemory; stop: () => void } {
  const epoch = currentEpoch();
  const pages = createPageMemory();
  const memory = { ...pages, keep: (...page: Parameters<PageMemory["keep"]>) => void (epoch === currentEpoch() && pages.keep(...page)) };
  return { memory, stop: onForgetPages(pages.clear) };
}
