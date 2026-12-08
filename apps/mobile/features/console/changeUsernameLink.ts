import { settingsFromQuery } from "./nav";

/**
 * `?change=username` beside `?settings=profile`: Profile opens with the new-username box already open, so a link Tex
 * texts lands on the one step left, typing the name (Dev2, 2026-12-08: "why not give them a link where they can
 * directly change it"). Anything else is nothing.
 */
export function changeUsernameFromQuery(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw.trim() === "username";
}

/**
 * `href` with a `/console` link's settings ask carried on: `?settings=<a real section>` and, beside it,
 * `change=username`. A value that names no section is dropped, as `settingsFromQuery` would drop it.
 */
export function withSettingsAsk(href: string, settings: string | string[] | undefined, change: string | string[] | undefined): string {
  const section = settingsFromQuery(settings);
  if (section === null) return href;
  const hash = href.indexOf("#");
  const path = hash === -1 ? href : href.slice(0, hash);
  const tail = hash === -1 ? "" : href.slice(hash);
  if (/[?&]settings=/.test(path)) return href;
  const ask = `settings=${encodeURIComponent(section)}${changeUsernameFromQuery(change) ? "&change=username" : ""}`;
  return `${path}${path.includes("?") ? "&" : "?"}${ask}${tail}`;
}

/** The link that opens a person's own username change from anywhere, signed in: `/console` lands on their workspace. */
export const CHANGE_USERNAME_HREF = "/console?settings=profile&change=username";
