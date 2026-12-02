/*
  `?tex=1`: open the console on Tex. A layout with a right panel opens the
  panel on its Tex tab, once, and the parameter comes off so a reload cannot
  reopen a panel somebody has since closed; a phone has no panel, so it goes to
  the person's own Tex page (`/tex`), as the switcher's Tex row does.

  tex.lc sends somebody who signed in there with no Tex line to show here
  (`/console?tex=1`), so signing in on Tex lands on Tex and not on a blank
  "Choose a note" (Urkel's onboarding audit, 2026-12-01). Bare `/console`
  resolves to a workspace and redirects, so the landing carries the ask across
  that redirect (`withTexAsk`).
*/

export const TEX_PANEL_HREF = "/console?tex=1";

/** Whether the address asks for Tex: `?tex=1`. */
export function texFromQuery(value: string | string[] | undefined): boolean {
  return (Array.isArray(value) ? value[0] : value) === "1";
}

/** `href` with `tex=1` added to its query, for the landing's redirect. */
export function withTexAsk(href: string): string {
  const hash = href.indexOf("#");
  const path = hash === -1 ? href : href.slice(0, hash);
  const tail = hash === -1 ? "" : href.slice(hash);
  if (/[?&]tex=1(?:&|$)/.test(path)) return href;
  return `${path}${path.includes("?") ? "&" : "?"}tex=1${tail}`;
}
