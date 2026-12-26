/** Public writing index. Publish essays only after their text is approved. */
export const WRITING_PATH = "/writing";
export const WRITING_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Writing | Context.LC</title><meta name="description" content="Essays from Context.">
<link rel="canonical" href="https://context.lc/writing"><link rel="icon" href="/favicon.ico" sizes="48x48">
<style>body{margin:0 auto;max-width:42rem;padding:32px 20px 64px;font:18px/1.5 ui-sans-serif,system-ui,sans-serif;color:#1A1714;background:#FFFDF9}h1{font-size:2rem;line-height:1.15;font-weight:500}a{color:#2A45CF}p{margin:.4em 0}</style>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"CollectionPage","url":"https://context.lc/writing","name":"Writing","description":"Essays from Context."}</script>
<script src="/first-touch.js" defer></script></head><body>
<nav><a href="/">Context.LC</a> · <a href="/mcp">Connect over MCP</a> · <a href="/guides">Guides</a></nav>
<main><h1>Writing</h1><p>Essays from Context.</p><p>No essays yet.</p></main></body></html>`;

export function writingResponse(method: string): Response {
  return new Response(method === "HEAD" ? null : WRITING_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
