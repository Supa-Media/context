import { describe, expect, it } from "vitest";
import { CHALLENGE_ACTION, challengeHostAllowed, verifyHumanChallenge } from "../functions/lib/turnstile";

/** Cloudflare's siteverify, answering with what a test names. */
function cloudflare(answer: Record<string, unknown>): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
}

const env = { TURNSTILE_SECRET_KEY: "test-secret-not-a-real-key", APP_ORIGIN: "https://context.lc" };
const verify = (answer: Record<string, unknown>, over: Record<string, string | undefined> = {}) =>
  verifyHumanChallenge("token", { env: { ...env, ...over }, fetchImpl: cloudflare(answer) });

describe("a Turnstile token counts only where and for what it was solved", () => {
  it("passes a token solved on the app, a subdomain of it, or a workspace's site, for the collect action", async () => {
    for (const hostname of ["context.lc", "staging.context.lc", "acme.ctxlc.site"]) {
      expect([hostname, await verify({ success: true, hostname, action: CHALLENGE_ACTION })]).toEqual([hostname, "verified"]);
    }
  });

  it("refuses a token solved on another site that uses the same widget", async () => {
    for (const hostname of ["attacker-test.com", "context.lc.attacker-test.com", "notcontext.lc", "ctxlc.site.attacker-test.com", "", undefined]) {
      expect([hostname, await verify({ success: true, hostname, action: CHALLENGE_ACTION })]).toEqual([hostname, "failed"]);
    }
  });

  it("refuses a token solved for another action, or for none", async () => {
    expect(await verify({ success: true, hostname: "context.lc", action: "login" })).toBe("failed");
    expect(await verify({ success: true, hostname: "context.lc" })).toBe("failed");
  });

  it("still refuses a failed challenge wherever it was solved", async () => {
    expect(await verify({ success: false, hostname: "context.lc", action: CHALLENGE_ACTION })).toBe("failed");
  });

  it("reads the app's host from APP_ORIGIN, so a self-hosted deployment checks its own", async () => {
    const own = { APP_ORIGIN: "https://notes.example-test.org" };
    expect(await verify({ success: true, hostname: "notes.example-test.org", action: CHALLENGE_ACTION }, own)).toBe("verified");
    expect(await verify({ success: true, hostname: "context.lc", action: CHALLENGE_ACTION }, own)).toBe("failed");
    expect(challengeHostAllowed("context.lc", { APP_ORIGIN: "not a url" })).toBe(false);
  });
});
