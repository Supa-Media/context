import { describe, expect, test } from "vitest";
import { TEX_JOB_SIGNAL_PATH, postTexSignal } from "../functions/lib/texCheckIn";

/**
 * Signals to Tex's check-in schedule (`lib/texCheckIn.ts`): only to Tex's own Worker, behind its secret, and carrying
 * an id, a zone and a code. Sabotage (2026-12-01, local edit, reverted): sending without the `Authorization` header →
 * "carries the Worker's secret and only the signal" fails.
 */

const TEX = "https://tex-agent.test";
const SECRET = "test-agent-worker-secret-not-a-real-one";
const MAIL = { signal: "mail" as const, userId: "u1", timeZone: "America/New_York" };

describe("a signal to Tex", () => {
  test("carries the Worker's secret and only the signal", async () => {
    const sent: Array<{ url: string; auth: string | null; body: unknown }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      sent.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
      return Response.json({ status: "moved" });
    }) as unknown as typeof fetch;
    expect(await postTexSignal(MAIL, { env: { TEX_AGENT_ORIGIN: TEX, AGENT_WORKER_SECRET: SECRET }, fetcher })).toEqual({ status: "moved" });
    expect(sent).toEqual([{ url: `${TEX}${TEX_JOB_SIGNAL_PATH}`, auth: `Bearer ${SECRET}`, body: MAIL }]);
  });

  test("goes nowhere without a Tex Worker or its secret, and a refusal or junk is null", async () => {
    let calls = 0;
    const fetcher = (async () => (calls++, new Response("nope", { status: 503 }))) as unknown as typeof fetch;
    expect(await postTexSignal(MAIL, { env: { AGENT_WORKER_SECRET: SECRET }, fetcher })).toBeNull();
    expect(await postTexSignal(MAIL, { env: { TEX_AGENT_ORIGIN: TEX }, fetcher })).toBeNull();
    expect(await postTexSignal(MAIL, { env: { TEX_AGENT_ORIGIN: "http://tex-agent.test", AGENT_WORKER_SECRET: SECRET }, fetcher })).toBeNull();
    expect(calls).toBe(0);
    expect(await postTexSignal(MAIL, { env: { TEX_AGENT_ORIGIN: TEX, AGENT_WORKER_SECRET: SECRET }, fetcher })).toBeNull();
    const junk = (async () => Response.json([1])) as unknown as typeof fetch;
    expect(await postTexSignal(MAIL, { env: { TEX_AGENT_ORIGIN: TEX, AGENT_WORKER_SECRET: SECRET }, fetcher: junk })).toBeNull();
  });
});

test("staging Gmail signals reach the isolated test phone, other signals keep their route", async () => {
  const urls: string[] = [];
  const fetcher: typeof fetch = async input => {
    urls.push(String(input));
    return Response.json({ status: "queued" });
  };
  const env = { APP_ENV: "staging", AGENT_WORKER_SECRET: SECRET, TEX_AGENT_ORIGIN: "https://context-agent-staging.example.workers.dev" };
  await postTexSignal({ signal: "gmailConnected", userId: "u1", at: 123 }, { env, fetcher });
  await postTexSignal(MAIL, { env, fetcher });
  expect(urls).toEqual(["https://context-agent-fresh.example.workers.dev/jobs/signal", env.TEX_AGENT_ORIGIN + TEX_JOB_SIGNAL_PATH]);
});
