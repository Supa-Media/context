/**
 * Is Tex's browser open for this owner: the Tex page's "Tex's computer" tile
 * (`apps/mcp/src/http/texPage/serve.js`).
 *
 *   POST /view/status `{ owner }` → `{ running: false }` or `{ running: true }`
 *
 * The tile used to ask `/view/frame`, which connects to the browser and takes
 * a picture of it, 0.6 to 3 s, on every load of the page, only to say "Live";
 * and, like any frame, counted as using the browser, so a person merely
 * opening their page kept it awake (decided by the owner, 2026-11-04: "make
 * the hub page load fast ... a cheap browser check").
 *
 * So this reads the Browser Use ledger and nothing else: whether the owner tag
 * has a browser the person's view would show (./view.ts). It never calls the
 * vendor, never connects to the browser, never takes a picture, never touches
 * the idle timer (./idle.ts), and never returns a session id or a connect
 * address, which are bearer links to the browser. The page the browser is on
 * is not read here: that needs a connect, which `/view/frame` makes.
 */

import { browserUseRunning, type BrowserUseEnv } from "./browserUseRoute";
import { OWNER_TAG } from "./owner";

export interface ViewStatus {
  running: boolean;
  url?: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function viewStatus(env: BrowserUseEnv, body: unknown): Promise<Response> {
  const owner = (body as { owner?: unknown })?.owner;
  if (typeof owner !== "string" || !OWNER_TAG.test(owner)) return json({ error: "an owner is required" }, 400);
  const started = Date.now();
  const running = await browserUseRunning(env, owner).catch(() => false);
  // Timing only: never the address or the session.
  console.log(JSON.stringify({ event: "site_shots_view", action: "status", ms: Date.now() - started }));
  return json({ running } satisfies ViewStatus);
}
