/**
 * Agent Mail's early start: at its address the shell carries one hidden element and two small same-origin scripts, which
 * ask for the workspace's token and the page's first two lists while the app is still starting
 * (`apps/mobile/public/mail-ahead.js`; `docs/decisions/app-and-console/agent-mail-speed.md`). Nothing about the policy
 * changes, for the reasons `noteReader.ts` gives, and `NOTE_READER=off` turns this off with the reader it signs in through.
 */

import { attribute, slugOf } from "./noteReader";

/** In the order they run: the reader's sign-in, then the asks that use it. */
export const MAIL_AHEAD_SCRIPTS = ["/note-reader.js", "/mail-ahead.js"] as const;

/** The workspace whose mail an address opens: `/mail/<slug>/…`, or the older `/console/<slug>?mail=1`. */
export function mailAheadAddress(url: URL): { slug: string } | null {
  const segments = url.pathname.split("/").filter(Boolean);
  const mail = segments[0] === "mail" || (segments[0] === "console" && segments.length === 2 && url.searchParams.get("mail") === "1");
  const slug = mail && segments.length >= 2 ? slugOf(segments[1]!) : null;
  return slug === null ? null : { slug };
}

/** `html` with the element and scripts right after `<body…>`, or `null` where it has no body tag or no control plane is known. */
export function withMailAhead(html: string, addresses: { convexUrl: string | null; mcpEndpoint: string }, { slug }: { slug: string }): string | null {
  const body = /<body(\s[^>]*)?>/i.exec(html);
  if (body === null || addresses.convexUrl === null) return null;
  const at = body.index + body[0].length;
  const element = `\n    <div id="mail-ahead" data-convex-url="${attribute(addresses.convexUrl)}" data-mcp-endpoint="${attribute(addresses.mcpEndpoint)}" data-slug="${attribute(slug)}" hidden></div>`;
  // The two hosts it asks, met while the scripts load: opening a connection took 0.1 to 0.4 seconds of the first answer.
  const hosts = [addresses.convexUrl, addresses.mcpEndpoint].filter((address) => URL.canParse(address)).map((address) => `\n    <link rel="preconnect" href="${attribute(new URL(address).origin)}" crossorigin>`).join("");
  return html.slice(0, at) + hosts + element + MAIL_AHEAD_SCRIPTS.map((script) => `\n    <script src="${script}" defer></script>`).join("") + html.slice(at);
}
