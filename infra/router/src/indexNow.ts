/** IndexNow keys are public ownership proofs, served at the origin root. */
export const INDEXNOW_KEY = "c570368c06e14de0a6153fa10b37e2a7";
export const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`;
export function indexNowKeyResponse(method: string): Response {
  return new Response(method === "HEAD" ? null : INDEXNOW_KEY, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
