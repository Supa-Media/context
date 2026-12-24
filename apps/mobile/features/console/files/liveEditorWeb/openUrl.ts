/** Where a web link pressed in a note goes: to whoever takes links here (`linkTaker.ts`), or a new browser tab. */

import { useLinkTaker } from "../linkTaker";
import type { NoteLinkOpen } from "../noteLinks";
import { webUrl } from "../webUrl";

export function useOpenUrl(): (url: string, mode?: NoteLinkOpen) => void {
  const takeLink = useLinkTaker();
  return (url, mode) => {
    // A press for a new tab is never taken.
    if (mode === "background" || takeLink?.(url) !== true) openWebUrl(url);
  };
}

/**
 * A web link from the note, in a new browser tab.
 *
 * `noopener` so the page cannot reach back into this one through
 * `window.opener` — this tab holds somebody's notes. The desktop shell's
 * `setWindowOpenHandler` turns the same call into the person's real browser,
 * and allows only `http:`/`https:` itself.
 *
 * Checked again here although `noteLinks` only ever passes what `webUrl`
 * returned: this is the line that hands a string to the browser, and it should
 * not depend on its one caller staying careful.
 */
function openWebUrl(url: string): void {
  if (typeof window === "undefined" || webUrl(url) !== url) return;
  window.open(url, "_blank", "noopener,noreferrer");
}
