/**
 * The note reader: a note shown read-only while the app boots underneath it.
 *
 * Opening a note link on a phone used to cold-start the whole web app before
 * the note appeared, five seconds and more. For a document navigation to a
 * note's console address, the shell carries one more element and three
 * small same-origin scripts (`apps/mobile/public/note-reader*.js`), which draw
 * the app's bars at once, read the note through the gateway exactly as the app
 * does and draw it between them until the app's own editor shows that note and removes it.
 *
 * Nothing about the policy changes: the scripts are files on this origin, which
 * the shell's `script-src 'self'` already allows, and the element is inert
 * markup with no inline script or style. Every other response, and every shell
 * at any other address, is left byte for byte as it was. `NOTE_READER=off`
 * turns it off.
 *
 * The element carries the two addresses the script cannot know on its own:
 * the control plane's client URL (the `.convex.cloud` twin of
 * `CONVEX_ORIGIN`, as `cspReport.ts` derives it) and the gateway's MCP
 * endpoint (`MCP_ENDPOINT`, the app's own default when unset).
 */

import { isNotePath, kindOf } from "@context/shared/src/fileKinds.cjs";
import type { Env } from "./env";
import { mailAheadAddress, withMailAhead } from "./mailAhead";

/** The app's MCP endpoint when the build names none (`MCP_ENDPOINT` in the app's `placeholderData.ts`). */
export const DEFAULT_MCP_ENDPOINT = "https://mcp.context.lc/mcp";

/** In the order they run: the note's text, the page around it, then the reader that uses both. */
export const NOTE_READER_SCRIPTS = ["/note-reader-text.js", "/note-reader-page.js", "/note-reader.js"] as const;

/** On unless the variable says `off`. */
export function isNoteReaderOn(env: Pick<Env, "NOTE_READER">): boolean {
  return (env.NOTE_READER ?? "").trim().toLowerCase() !== "off";
}

const SLUG = /^@?([a-z0-9][a-z0-9-]{0,62})$/;

function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** The workspace a path segment names, with or without its `@`, or `null`. */
export function slugOf(segment: string): string | null {
  const name = decoded(segment);
  return name === null ? null : SLUG.exec(name.toLowerCase())?.[1] ?? null;
}

/**
 * The note a console address opens, or `null`: `/console/@slug?note=<path>`,
 * or `/console/<slug>/<note path>`. The script is handed the answer on its
 * element (`data-slug`, `data-path`) and only re-checks it.
 */
export function noteReaderAddress(url: URL): { slug: string; path: string } | null {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] !== "console" || segments.length < 2) return null;
  const slug = slugOf(segments[1]!);
  if (slug === null) return null;
  let path: string | null = null;
  if (segments.length === 2) {
    const note = url.searchParams.get("note");
    path = note === null ? null : note.split("#")[0]!;
  } else {
    const rest = segments.slice(2).map(decoded);
    if (rest.some((part) => part === null)) return null;
    path = (rest as string[]).join("/");
    if (!isNotePath(path)) return null;
  }
  if (path === null || path === "" || path.length > 512) return null;
  if (path.startsWith("/") || path.includes("\\")) return null;
  if (path.split("/").some((part) => part === "" || part.startsWith("."))) return null;
  return { slug, path };
}

/** The client URL beside `CONVEX_ORIGIN` (`.convex.site` → `.convex.cloud`), or `null`. */
export function convexClientUrl(convexOrigin: string | undefined): string | null {
  if (!convexOrigin) return null;
  try {
    const site = new URL(convexOrigin);
    if (site.protocol !== "https:" || !site.hostname.endsWith(".convex.site")) return null;
    return `https://${site.hostname.replace(/\.convex\.site$/, ".convex.cloud")}`;
  } catch {
    return null;
  }
}

export function attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** `html` with the reader's element and scripts right after `<body…>`, or `null` when there is no body tag. */
export function withNoteReader(
  html: string,
  addresses: { convexUrl: string | null; mcpEndpoint: string },
  note: { slug: string; path: string },
): string | null {
  const body = /<body(\s[^>]*)?>/i.exec(html);
  if (body === null) return null;
  const data = [
    addresses.convexUrl === null ? "" : ` data-convex-url="${attribute(addresses.convexUrl)}"`,
    ` data-mcp-endpoint="${attribute(addresses.mcpEndpoint)}"`,
    ` data-slug="${attribute(note.slug)}"`,
    ` data-path="${attribute(note.path)}"`,
    // The file's kind, asked here of the one list (`docs/decisions/file-kinds.md`), which a plain script cannot import.
    ` data-kind="${attribute(kindOf(note.path))}"`,
  ].join("");
  const inject =
    `\n    <div id="note-reader" data-state="loading"${data} hidden></div>` +
    NOTE_READER_SCRIPTS.map((script) => `\n    <script src="${script}" defer></script>`).join("");
  const at = body.index + body[0].length;
  return html.slice(0, at) + inject + html.slice(at);
}

/**
 * The shell `served` for `request`, with the reader added when the request is
 * a GET navigation to a note's console address and the answer is the shell,
 * or with Agent Mail's early start at its address (`mailAhead.ts`).
 * Anything else is `served`, untouched.
 */
export async function withNoteReaderShell(request: Request, served: Response, env: Pick<Env, "NOTE_READER" | "CONVEX_ORIGIN" | "MCP_ENDPOINT">): Promise<Response> {
  if (!isNoteReaderOn(env) || request.method !== "GET" || served.status !== 200) return served;
  if (!(served.headers.get("Content-Type") ?? "").startsWith("text/html")) return served;
  const url = new URL(request.url);
  const note = noteReaderAddress(url);
  const mail = note === null ? mailAheadAddress(url) : null;
  if (note === null && mail === null) return served;
  // The shell is the document `styleNonce.ts` gave the shell's enforced policy; anything else passes untouched.
  if (!served.headers.has("Content-Security-Policy")) return served;
  const html = await served.text();
  const mcpEndpoint = env.MCP_ENDPOINT?.trim() || DEFAULT_MCP_ENDPOINT;
  const addresses = { convexUrl: convexClientUrl(env.CONVEX_ORIGIN), mcpEndpoint };
  const body = !html.includes('<div id="root">') ? null : note !== null ? withNoteReader(html, addresses, note) : withMailAhead(html, addresses, mail!);
  const headers = new Headers(served.headers);
  headers.delete("Content-Length");
  return new Response(body ?? html, { status: served.status, statusText: served.statusText, headers });
}
