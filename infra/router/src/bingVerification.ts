/**
 * Bing Webmaster Tools' proof of ownership (Dev2, 2026-12-30): a `meta` in the
 * homepage's head, for a person and a crawler alike, while
 * `BING_SITE_VERIFICATION` is set. The deploy passes it from the GitHub Actions
 * variable of the same name, so turning it on needs no code change. The code is
 * public by design; it proves nothing to anyone but Bing.
 */
import type { Env } from "./env";

/** Bing's codes are 32 hex characters; anything else is not put in the page. */
const CODE = /^[0-9A-F]{32}$/i;

export async function withBingVerification(response: Response, url: URL, env: Env): Promise<Response> {
  const code = env.BING_SITE_VERIFICATION?.trim() ?? "";
  if (url.pathname !== "/" || !CODE.test(code) || response.status !== 200 || response.body === null) return response;
  if (!response.headers.get("Content-Type")?.startsWith("text/html")) return response;
  const html = (await response.text()).replace(/<head[^>]*>/i, (head) => `${head}\n    <meta name="msvalidate.01" content="${code}">`);
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  headers.delete("ETag");
  return new Response(html, { status: 200, headers });
}
