/** A preview's own copy of the scripts-off HTML frame (`previewStill.ts`), and that no other host has one. */
import { describe, expect, it } from "vitest";
import worker from "./index";
import { previewStillResponse } from "./previewStill";

const CTX = { waitUntil: (promise: Promise<unknown>) => void promise, passThroughOnException: () => {} } as unknown as ExecutionContext;
const HOST = "context-router-pr12.example.workers.dev";
const at = (host: string, path = "/v1/still") => {
  const url = new URL(`https://${host}${path}`);
  return previewStillResponse(new Request(url), url);
};

describe("the preview's scripts-off HTML frame", () => {
  it("is served on the preview's workers.dev host, framed only by that pull request's app", async () => {
    const response = await worker.fetch(new Request(`https://${HOST}/v1/still`), {} as never, CTX);
    expect(response.status).toBe(200);
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toContain(`frame-ancestors https://pr12.preview.context.lc https://${HOST};`);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("sandbox allow-scripts");
    expect(policy).not.toMatch(/unsafe-eval|allow-same-origin|script-src[^;]*unsafe-inline/);
    // It would tell an older browser to refuse the app, which is on another host.
    expect(response.headers.get("X-Frame-Options")).toBeNull();
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
  });

  it("is nowhere else", () => {
    for (const host of [
      "context.lc",
      "staging.context.lc",
      "pr12.preview.context.lc",
      "context-router.example.workers.dev",
      "context-router-staging.example.workers.dev",
      "context-router-pr12.example.workers.dev.evil.test",
      "evil-context-router-pr12.example.workers.dev",
    ]) {
      expect(at(host), host).toBeNull();
    }
    expect(at(HOST, "/v1/still/")).toBeNull();
  });
});
