import { afterEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { api } from "../_generated/api";
import { addMember, asUser, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

/**
 * WHETHER A TEXT'S SENDER IS ONE OF A GROUP CHAT'S PEOPLE (`lib/texIdentity/sender.ts`), which the gateway asks before
 * it keeps that text's words as the sharing judge's for the chat's turn over Tex's MCP door
 * (`apps/mcp/src/tools/texTurnWords.js`; `docs/decisions/texting-assistant/tex-service.md`).
 *
 * Through the real `/agent-texts/group` mint and `/gateway/agent/identity` with `sender`: only an account holder's own
 * newest tag, only the people it was minted for, and never in a chat with a guest in it.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `chatSenderHandler` answering true for any phone link (the `people.includes` check dropped)
 *     → "a number that isn't one of the chat's people ..." and "someone who left ..." fail
 *   the chat's `reachGuests` check dropped
 *     → "a chat with a guest in it ..." fails
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "5A1B2C3D-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550200";
const BO = "+15555550211";
const CY = "+15555550222";
const DEE = "+15555550233";
const GUEST = "+15555550244";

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

/** Ada, Bo and Cy in one shared workspace; Dee linked but in none of theirs. */
async function crew(t: T) {
  const ada = await texter(t, "ada", ADA);
  const bo = await texter(t, "bo", BO);
  const cy = await texter(t, "cy", CY);
  await texter(t, "dee", DEE);
  const studio = await createWorkspace(t, bo.userId, "studio", { kind: "shared" });
  await addMember(t, studio, ada.userId, "editor");
  await addMember(t, studio, cy.userId, "member");
}

async function tag(t: T, sender: string, participants: string[]) {
  const answer = await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants, mint: true });
  return answer;
}

async function sender(t: T, accessToken: unknown, phone: string) {
  const response = await gatewayPost(t, "/gateway/agent/identity", { accessToken, sender: phone });
  expect(response.status).toBe(200);
  return ((await response.json()) as { sender: boolean }).sender;
}

describe("a group chat's sender", () => {
  test("is any of the people an account holder's own tag was minted for", async () => {
    const t = setupTest();
    await crew(t);
    const answer = await tag(t, ADA, [ADA, BO, CY, LINE]);
    expect(answer.status).toBe("ready");
    for (const phone of [ADA, BO, CY]) expect(await sender(t, answer.accessToken, phone)).toBe(true);
  });

  test("a number that isn't one of the chat's people is not, linked or not", async () => {
    const t = setupTest();
    await crew(t);
    const answer = await tag(t, ADA, [ADA, BO, CY, LINE]);
    expect(await sender(t, answer.accessToken, DEE)).toBe(false);
    expect(await sender(t, answer.accessToken, GUEST)).toBe(false);
    expect(await sender(t, answer.accessToken, "not a phone")).toBe(false);
  });

  test("someone who left is on no newer tag, and an earlier token names nobody once its person tagged again", async () => {
    const t = setupTest();
    await crew(t);
    const first = await tag(t, ADA, [ADA, BO, CY, LINE]);
    const after = await tag(t, BO, [ADA, BO, LINE]);
    expect(await sender(t, after.accessToken, CY)).toBe(false);
    expect(await sender(t, after.accessToken, ADA)).toBe(true);
    await tag(t, ADA, [ADA, BO, LINE]);
    expect(await sender(t, first.accessToken, ADA)).toBe(false);
  });

  test("a chat with a guest in it keeps nobody's words: a guest chat's turn stays in-process", async () => {
    const t = setupTest();
    // A chat with a guest gets a grant only through a home in the pinned workspace.
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
    const staff = await createUser(t, "staff@example.invalid");
    await createWorkspace(t, staff, "staff-personal");
    await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
    await crew(t);
    const answer = await tag(t, ADA, [ADA, BO, GUEST, LINE]);
    expect(answer.status).toBe("ready");
    expect(typeof answer.accessToken).toBe("string");
    for (const phone of [ADA, BO, GUEST]) expect(await sender(t, answer.accessToken, phone)).toBe(false);
    // The same chat without its guest keeps its people's words.
    const without = await tag(t, ADA, [ADA, BO, LINE]);
    expect(await sender(t, without.accessToken, BO)).toBe(true);
  });

  test("a dead, missing or malformed token is never a sender's", async () => {
    const t = setupTest();
    await crew(t);
    expect(await sender(t, "cat_unknown_token_000000000000000000", ADA)).toBe(false);
    expect(await sender(t, 42, ADA)).toBe(false);
  });
});
