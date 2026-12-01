import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import worker from "./index";

const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const CONVEX = "https://example-site.example";

let seen: Request[];
beforeEach(() => {
  seen = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push(request);
    if (request.url === `${CONVEX}/dev-sign-in/code`) return new Response('{"email":"alpha@supa.media","code":"123456"}', { status: 200 });
    return new Response("app", { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function codeRequest(host: string, init: RequestInit = {}) {
  return new Request(`https://${host}/dev-sign-in/code`, {
    method: "POST",
    headers: { "Cf-Access-Jwt-Assertion": "header.claims.signature", cookie: "session=secret", authorization: "Bearer secret", "content-type": "application/json" },
    body: '{"persona":"alpha"}',
    ...init,
  });
}

describe("dev sign-in's code request", () => {
  it("goes to the control plane with the Access token and the body only, on staging and previews", async () => {
    const response = await worker.fetch(codeRequest("staging.context.lc"), { DEV_SIGN_IN: "on", CONVEX_ORIGIN: CONVEX }, CTX);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(`${CONVEX}/dev-sign-in/code`);
    expect(seen[0]!.headers.get("Cf-Access-Jwt-Assertion")).toBe("header.claims.signature");
    expect(seen[0]!.headers.get("cookie")).toBeNull();
    expect(seen[0]!.headers.get("authorization")).toBeNull();
    expect(await seen[0]!.text()).toBe('{"persona":"alpha"}');
  });

  it("is never forwarded without DEV_SIGN_IN, which production does not set", async () => {
    await worker.fetch(codeRequest("context.lc"), { CONVEX_ORIGIN: CONVEX }, CTX);
    expect(seen.some((request) => request.url.startsWith(`${CONVEX}/dev-sign-in`))).toBe(false);
  });

  it("refuses anything but POST, and a large body", async () => {
    const env = { DEV_SIGN_IN: "on", CONVEX_ORIGIN: CONVEX };
    expect((await worker.fetch(codeRequest("staging.context.lc", { method: "GET", body: null }), env, CTX)).status).toBe(405);
    expect((await worker.fetch(codeRequest("staging.context.lc", { body: "x".repeat(2_000) }), env, CTX)).status).toBe(413);
    expect(seen).toHaveLength(0);
  });

  it("is on in the staging and preview configs and nowhere in production's", () => {
    const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const top = config.slice(0, config.indexOf('"env": {'));
    expect(top).not.toContain("DEV_SIGN_IN");
    expect(config.match(/"DEV_SIGN_IN": "on"/g)).toHaveLength(2);
  });
});
