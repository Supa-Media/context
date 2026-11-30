/**
 * A GROUP'S SPEAK-UP STYLE, set from the texting Worker (`functions/lib/gatewayRoutes/textEngagement.ts`).
 *
 * Through the real routes and the Worker transport.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `agentWorkerRoute` dropped from the engagement route (no secret check)  1 failed ("refuses without the secret")
 *   `setGroupEngagement` creating a row for an unknown chat                  1 failed ("engagement set and get")
 */

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { addMember, asUser, createUser, createWorkspace, setupTest, TEST_GATEWAY_SECRET } from "./fixtures.helpers";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown, secret: string | null = AGENT_SECRET) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret !== null) headers.Authorization = `Bearer ${secret}`;
  const response = await t.fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: response.status, text: await response.text() };
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect(JSON.parse((await agentPost(t, "/agent-texts/link", { phone, code })).text).status).toBe("linked");
  return { userId, workspaceId };
}

/** Ada and Bo, linked, in one shared workspace the group is bound to by its first tag. */
async function boundGroup(t: T) {
  const ada = await texter(t, "ada", ADA);
  const bo = await texter(t, "bo", BO);
  const studio = await createWorkspace(t, bo.userId, "studio", { kind: "shared" });
  await addMember(t, studio, ada.userId, "editor");
  const ready = JSON.parse((await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA, BO, LINE], mint: true })).text);
  expect(ready.status).toBe("ready");
  return { ada, bo, studio, ready };
}
describe("the door", () => {
  test("refuses without the agent worker's own secret, with the existing refusal bytes", async () => {
    const t = setupTest();
    const reference = await agentPost(t, "/agent-texts/session", { phone: ADA }, null);
    for (const secret of [null, "wrong", TEST_GATEWAY_SECRET]) {
      const refused = await agentPost(t, "/agent-texts/group/engagement", { line: LINE, groupId: GROUP, style: "quiet", setBy: "@ada" }, secret);
      expect(refused.status).toBe(401);
      expect(refused.text).toBe(reference.text);
    }
  });
});

describe("a group's style", () => {
  test("engagement set and get", async () => {
    const t = setupTest();
    const { ready } = await boundGroup(t);
    expect(ready.engagementChosen).toBe(false);
    expect(ready.engagement).toBeUndefined();
    // A chat Tex has no row for is not given one.
    const unknown = await agentPost(t, "/agent-texts/group/engagement", { line: LINE, groupId: "OTHER-GROUP", style: "quiet", setBy: "@ada" });
    expect(JSON.parse(unknown.text)).toEqual({ ok: false });
    expect(await t.run((ctx) => ctx.db.query("textGroups").collect())).toHaveLength(1);

    const set = await agentPost(t, "/agent-texts/group/engagement", { line: LINE, groupId: GROUP, style: "helpful", setBy: ADA });
    expect(JSON.parse(set.text)).toEqual({ ok: true });
    const [row] = await t.run((ctx) => ctx.db.query("textGroups").collect());
    expect(row!.speaksUp).toBe("helpful");
    expect(row!.speaksUpSetBy).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(ADA);
    expect(typeof row!.speaksUpSetAt).toBe("number");

    const again = JSON.parse((await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: BO, participants: [ADA, BO, LINE], mint: true })).text);
    expect(again).toMatchObject({ status: "ready", engagement: "helpful", engagementChosen: true });
  });

  test("the closed set: anything else is refused", async () => {
    const t = setupTest();
    await boundGroup(t);
    for (const style of ["direct", "loud", "", 3, null]) {
      const refused = await agentPost(t, "/agent-texts/group/engagement", { line: LINE, groupId: GROUP, style, setBy: "@ada" });
      expect(refused.status).toBe(400);
    }
    const [row] = await t.run((ctx) => ctx.db.query("textGroups").collect());
    expect(row!.speaksUp).toBeUndefined();
  });
});

