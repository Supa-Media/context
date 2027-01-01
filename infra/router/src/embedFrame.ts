/**
 * The frame an outside embed stands in: `page.ctxlc.site/_page/embed?src=…`
 * (`packages/shared/src/siteDesign/embed.ts`, `docs/decisions/websites/embeds.md`).
 *
 * A site's page is drawn on context.lc, where people are signed in. So the page
 * frames this, on a domain with no session, and this frames the service. The
 * app's policy names no outside host, and an embed that sends itself on to
 * context.lc is refused there, as this page is its parent.
 *
 * It is ours alone: no script, nothing kept, no workspace looked up. Opened as
 * a page rather than a frame it shows nothing, so the address cannot pass
 * somebody else's page off as one of ours. Under the embed it says whose it is,
 * unless it is a video or map that says so itself: an embed can hold a form, and a
 * visitor sees context.lc in the address bar.
 */

import { EMBED_ALLOW, EMBED_SANDBOX, embedAddress, embedHost, embedSaysItself } from "@context/shared/src/siteDesign/embed";
import { escapeHtml } from "@context/shared/src/siteDesign/entities";

export const EMBED_PATH = "/_page/embed";

const STYLE =
  "html,body{height:100%;margin:0;background:transparent}body{display:flex;flex-direction:column}" +
  "iframe{flex:1;width:100%;min-height:0;border:0;display:block}" +
  "a{flex:none;box-sizing:border-box;height:24px;padding:4px 8px;font:12px/16px system-ui,sans-serif;color:#57534e;background:#f5f2ec;text-decoration:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}" +
  "@media (prefers-color-scheme:dark){a{color:#d6d0c7;background:#262421}}";

const POLICY = "default-src 'none'; style-src 'unsafe-inline'; frame-src https:; base-uri 'none'; form-action 'none'; frame-ancestors https:";

const HEADERS = { "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" };

function refused(status: number, text: string): Response {
  return new Response(text, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export function embedFrameResponse(request: Request, url: URL): Response {
  if (request.method !== "GET" && request.method !== "HEAD") return refused(405, "Method not allowed\n");
  const inside = request.headers.get("Sec-Fetch-Dest");
  if (inside !== null && inside !== "iframe") return refused(404, "Not found\n");
  const src = embedAddress(url.searchParams.get("src") ?? "");
  if (src === null) return refused(404, "Not found\n");
  const host = escapeHtml(embedHost(src));
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${host}</title><style>${STYLE}</style></head><body>` +
    // Sandboxed again, so it holds wherever this page is framed from.
    `<iframe src="${escapeHtml(src)}" title="${host}" allow="${EMBED_ALLOW}" sandbox="${EMBED_SANDBOX}"></iframe>` +
    `${embedSaysItself(src) ? "" : `<a href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer">From ${host}</a>`}</body></html>`;
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      ...HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": POLICY,
      // YouTube and some maps play only for a page that says where it is. This says our sites domain, never whose site.
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "public, max-age=3600",
      Vary: "Sec-Fetch-Dest",
    },
  });
}
