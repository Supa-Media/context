/**
 * WHAT CONTEXT STILL ANSWERS FOR A TEXTED YES TO SHARING WITH THE DEVS (`/agent-texts/review-sharing`, Dev2,
 * 2026-10-29). Tex keeps the yeses (the Tex/Context split, 2026-11-30); Context answers only facts:
 *
 *  1. `mode: "facts"` answers each number by account id and team only, and sets nothing.
 *  2. The old switch (no mode) and the retired `mode: "gone"` are a bad request.
 *  3. Every mode needs the Worker's own secret.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record
 *
 *   `mode: "facts"` falling through to the old switch              1 failed ("the old switch is gone")
 */

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { asUser, createUser, createWorkspace, setupTest, TEST_GATEWAY_SECRET } from "./fixtures.helpers";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const ADA = "+15555550100";
const BO = "+15555550111";
const CY = "+15555550122";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown, secret: string | null = AGENT_SECRET) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret !== null) headers.Authorization = `Bearer ${secret}`;
  const response = await t.fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: response.status, json: JSON.parse((await response.text()) || "null") as Record<string, unknown> };
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).json.status).toBe("linked");
  return userId;
}

describe("a texted yes to sharing, answered with facts", () => {
  test("the old switch is gone: a yes or no with no mode is a bad request, and needs the Worker's secret", async () => {
    const t = setupTest();
    await texter(t, "ada", ADA);
    expect((await agentPost(t, "/agent-texts/review-sharing", { phone: ADA, share: true })).status).toBe(400);
    expect((await agentPost(t, "/agent-texts/review-sharing", { phone: ADA })).status).toBe(400);
    expect((await agentPost(t, "/agent-texts/review-sharing", { phone: ADA, share: true }, TEST_GATEWAY_SECRET)).status).toBe(401);
  });

  test("the facts mode answers ids and team only, and sets nothing", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada", ADA);
    const bo = await texter(t, "bo", BO);
    const facts = (body: Record<string, unknown>) => agentPost(t, "/agent-texts/review-sharing", { mode: "facts", ...body });
    expect((await facts({ phone: CY, share: true })).json).toEqual({ status: "unlinked" });
    expect((await facts({ phone: ADA, share: true })).json).toEqual({ status: "ok", userId: ada, team: false });
    expect((await facts({ phone: ADA, participants: [ADA, BO, CY, BO] })).json).toEqual({
      status: "ok",
      userId: ada,
      team: false,
      participants: [
        { userId: ada, team: false },
        { userId: bo, team: false },
        { userId: null, team: false },
      ],
    });
    expect((await agentPost(t, "/agent-texts/review-sharing", { mode: "facts", phone: ADA }, TEST_GATEWAY_SECRET)).status).toBe(401);
  });

  test("the retired gone mode is a bad request", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada", ADA);
    expect((await agentPost(t, "/agent-texts/review-sharing", { mode: "gone", userIds: [ada] })).status).toBe(400);
  });
});
