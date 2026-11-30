import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { addMember, asUser, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

/**
 * WHO A GROUP CHAT'S TURN IS FROM AND WHO IS IN IT (`lib/texIdentity/chatPeople.ts`), which the gateway asks for the
 * marks it sets on that turn over Tex's MCP door (`apps/mcp/src/tools/texTurnMarks.js`;
 * `docs/decisions/texting-assistant/tex-service.md`): the tagger an email is held for, and whom one may be offered to.
 *
 * Through the real `/agent-texts/group` mint and `/gateway/agent/identity` with `chat: true`: only a group chat's
 * live grant, the tagger named only on their own newest tag, the people as that tag found them.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `chatPeopleHandler` naming the tagger on any token (the `ownTagToken` check dropped)
 *     → "an earlier token names no tagger once its person tagged again" fails
 *   `chatPeopleHandler` answering for any client (the `TEXTS_GROUP_CLIENT_ID` check dropped)
 *     → nothing fails: a 1:1 grant carries no `texGroup`, so it still names nobody. The client check is kept as the
 *       first refusal, not as the only one.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "5A1B2C3D-A5B7-4E9F-8C1D-2A3B4C5D6E70";
const ADA = "+15555550200";
const BO = "+15555550211";
const CY = "+15555550222";

type T = ReturnType<typeof setupTest>;

afterEach(() => {
  vi.unstubAllEnvs();
});

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return { userId, workspaceId };
}

/** Ada, Bo and Cy in one shared workspace. */
async function crew(t: T) {
  const ada = await texter(t, "ada", ADA);
  const bo = await texter(t, "bo", BO);
  const cy = await texter(t, "cy", CY);
  const studio = await createWorkspace(t, bo.userId, "studio", { kind: "shared" });
  await addMember(t, studio, ada.userId, "editor");
  await addMember(t, studio, cy.userId, "member");
}

async function tag(t: T, sender: string, participants: string[]) {
  return await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants, mint: true });
}

async function chat(t: T, accessToken: unknown) {
  const response = await gatewayPost(t, "/gateway/agent/identity", { accessToken, chat: true });
  expect(response.status).toBe(200);
  return ((await response.json()) as { chat: { from: string; people: string[] } | null }).chat;
}

describe("a group chat's people", () => {
  test("the tagger and everyone with an account the tag was minted for, by handle", async () => {
    const t = setupTest();
    await crew(t);
    const answer = await tag(t, ADA, [ADA, BO, CY, LINE]);
    expect(answer.status).toBe("ready");
    const named = await chat(t, answer.accessToken);
    expect(named?.from).toBe("ada");
    expect([...(named?.people ?? [])].sort()).toEqual(["ada", "bo", "cy"]);
  });

  test("someone who left is on no newer tag, and an earlier token names no tagger once its person tagged again", async () => {
    const t = setupTest();
    await crew(t);
    const first = await tag(t, ADA, [ADA, BO, CY, LINE]);
    const after = await tag(t, BO, [ADA, BO, LINE]);
    const bo = await chat(t, after.accessToken);
    expect(bo?.from).toBe("bo");
    expect([...(bo?.people ?? [])].sort()).toEqual(["ada", "bo"]);
    await tag(t, ADA, [ADA, BO, LINE]);
    expect((await chat(t, first.accessToken))?.from).toBe("");
  });

  test("a 1:1 texting grant names nobody, nor a dead, missing or malformed token", async () => {
    const t = setupTest();
    await crew(t);
    const linked = await agentPost(t, "/agent-texts/session", { phone: ADA });
    expect(typeof linked.accessToken).toBe("string");
    expect(await chat(t, linked.accessToken)).toBeNull();
    expect(await chat(t, "cat_unknown_token_000000000000000000")).toBeNull();
    expect(await chat(t, 42)).toBeNull();
  });
});
