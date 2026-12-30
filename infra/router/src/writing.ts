import { pageHtml } from "./pageShell";

/** Public writing index. Publish essays only after their text is approved. */
export const WRITING_PATH = "/writing";
export const WRITING_HTML = pageHtml({
  head: `<title>Writing | Context.LC</title><meta name="description" content="Essays from Context.">
<meta name="robots" content="noindex">
<link rel="canonical" href="https://context.lc/writing"><link rel="icon" href="/favicon.ico" sizes="48x48">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"CollectionPage","url":"https://context.lc/writing","name":"Writing","description":"Essays from Context."}</script>
<script src="/first-touch.js" defer></script>`,
  main: `<main class="wrap"><header class="top"><h1>Writing</h1><p>Essays from Context. No essays yet.</p></header></main>`,
});

export function writingResponse(method: string): Response {
  return new Response(method === "HEAD" ? null : WRITING_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
