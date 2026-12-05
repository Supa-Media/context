/**
 * TEX IN MAIL FROM A GROUP CHAT (`functions/noteMail.ts` `texSeatMailbox`, `askChatMail`, `jobMailboxes`;
 * `lib/textGroupLooks.ts` `wakeChatReplyLook`). A group chat's Tex sends note mail unjoined, which keeps a mailbox
 * row for the CHAT on that note. Someone else replying there marks the chat and brings its check-in forward with the
 * reply's note as a fact. Nothing is ever posted to the chat from here (the owner, 2026-11-29: mail replies go through
 * the chat's check-in, so people are not pulled into every AI thread).
 *
 * ## Sabotage record (run by hand)
 * - `texSeatMailbox` without the chat branch: the five cases that need the chat's row fail.
 * - the mute guard in `wakeChatReplyLook` (`speaksUpOf` off or `mutedAt`) removed: "a muted chat is marked, not woken" fails.
 */

import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { addMember, asUser, createUser, createWorkspace, gatewayPost, setupTest } from "../fixtures.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { LOOK_DELAY_MS } from "../../functions/lib/textGroupLooks";
import { TEXTS_GROUP_CLIENT_ID } from "../../functions/textGroups";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "9D3E4F5A-C7D9-4A1B-8E3F-4C5D6E7F8091";
const NORA = "+15555550120";
const DAD = "+15555550131";
const FULL = ["context:read", "context:write", "context:private"];
const DAD_BOT = token("dad_bot");
const STRANGER = token("stranger");
const PATH = "areas/growth/mail/chat.md";

type T = ReturnType<typeof setupTest>;
type Box = { mailboxId: string; name: string; chat?: true; own: boolean };

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return { userId, workspaceId };
}

/** Nora and Dad in one chat; Nora owns @harbor-care and Dad edits it. Returns the chat's grant token from a turn. */
async function world() {
  const t = setupTest();
  const nora = await texter(t, "nora", NORA);
  const dad = await texter(t, "dad", DAD);
  const care = await createWorkspace(t, nora.userId, "harbor-care", { kind: "shared" });
  await addMember(t, care, dad.userId, "editor");
  await registerClient(t, "mcp_dad");
  await seedConnectedClient(t, { workspaceId: care, userId: dad.userId, clientId: "mcp_dad", accessToken: DAD_BOT, scopes: FULL });
  const ready = await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: NORA, participants: [NORA, DAD, LINE], mint: true });
  expect(ready.status).toBe("ready");
  const chatToken = ready.accessToken as string;
  const chat = await t.run(async (ctx) => (await ctx.db.query("textGroups").first())!);
  const grant = await t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).find((row) => row.clientId === TEXTS_GROUP_CLIENT_ID)!);
  return { t, nora, dad, care, chatToken, chat, grant };
}

async function seat(t: T, accessToken: string, workspaceId: Id<"workspaces">, path = PATH) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/tex-seat", { accessToken, workspaceId, path }))) as { mailboxId: string | null }).mailboxId;
}

async function chatReply(t: T, accessToken: string, workspaceId: Id<"workspaces">, mailboxId: string, path = PATH) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/chat", { accessToken, workspaceId, path, mailboxId }))) as { woken: boolean }).woken;
}

async function boxes(t: T, accessToken: string, workspaceId: Id<"workspaces">, path = PATH) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/jobs", { accessToken, workspaceId, path }))) as { mailboxes: Box[] }).mailboxes;
}

describe("a group chat's Tex in note mail", () => {
  test("a group chat's Tex keeps a mailbox row for the chat on the note", async () => {
    const { t, care, chatToken, chat } = await world();
    const mailboxId = await seat(t, chatToken, care);
    expect(mailboxId).toMatch(/^mb_/);
    const row = await t.run((ctx) => ctx.db.query("noteMailboxes").withIndex("by_mailboxId", (q) => q.eq("mailboxId", mailboxId!)).unique());
    expect(row).toMatchObject({ name: "tex-group-chats", chatId: chat._id, path: PATH, workspaceId: care });
    // Asked again for the same chat, the same box comes back.
    expect(await seat(t, chatToken, care)).toBe(mailboxId);
  });

  test("the chat's mailbox is listed with chat: true even after its group grant has been revoked", async () => {
    const { t, care, chatToken, grant } = await world();
    const mailboxId = await seat(t, chatToken, care);
    await t.run((ctx) => ctx.db.patch(grant._id, { status: "revoked" }));
    expect(await boxes(t, DAD_BOT, care)).toEqual([{ mailboxId, name: "tex-group-chats", chat: true, own: false }]);
  });

  test("another member's reply brings the chat's check-in forward with the note, and the reply is marked", async () => {
    const { t, care, chatToken, chat } = await world();
    const mailboxId = (await seat(t, chatToken, care))!;
    expect(await chatReply(t, DAD_BOT, care, mailboxId)).toBe(true);
    const row = await t.run((ctx) => ctx.db.get(chat._id))!;
    expect(row!.mailReplies).toEqual([{ workspaceId: care, path: PATH, at: expect.any(Number) }]);
    expect(row!.nextLookAt).toBeLessThanOrEqual(Date.now() + LOOK_DELAY_MS + 1000);
  });

  test("the chat's own line never wakes its own check-in, and a stranger wakes nothing", async () => {
    const { t, care, chatToken, chat } = await world();
    const mailboxId = (await seat(t, chatToken, care))!;
    expect(await chatReply(t, chatToken, care, mailboxId)).toBe(false);
    expect(await chatReply(t, await seedStranger(t), care, mailboxId)).toBe(false);
    expect((await t.run((ctx) => ctx.db.get(chat._id)))!.mailReplies).toBeUndefined();
  });

  test("a claimed look hands out the reply as @slug and path, and clears the marks", async () => {
    const { t, care, chatToken, chat } = await world();
    const mailboxId = (await seat(t, chatToken, care))!;
    expect(await chatReply(t, DAD_BOT, care, mailboxId)).toBe(true);
    await t.run((ctx) => ctx.db.patch(chat._id, { nextLookAt: Date.now() - 1 }));
    const runs = ((await agentPost(t, "/agent-texts/routines/due", {})).runs ?? []) as Array<Record<string, unknown>>;
    expect(runs).toEqual([expect.objectContaining({ chat: chat.groupKey, replies: [{ context: "@harbor-care", path: PATH }] })]);
    expect((await t.run((ctx) => ctx.db.get(chat._id)))!.mailReplies).toBeUndefined();
  });

  test("a muted chat is marked but not woken", async () => {
    const { t, care, chatToken, chat } = await world();
    const mailboxId = (await seat(t, chatToken, care))!;
    await t.run((ctx) => ctx.db.patch(chat._id, { mutedAt: Date.now(), nextLookAt: undefined }));
    expect(await chatReply(t, DAD_BOT, care, mailboxId)).toBe(false);
    const row = await t.run((ctx) => ctx.db.get(chat._id));
    expect(row!.mailReplies).toEqual([{ workspaceId: care, path: PATH, at: expect.any(Number) }]);
    expect(row!.nextLookAt).toBeUndefined();
  });
});

/** A stranger's own connection, on their own workspace: reaches neither the note nor the chat. */
async function seedStranger(t: T): Promise<string> {
  const userId = await createUser(t, "stranger@example.invalid");
  const workspaceId = await createWorkspace(t, userId, "strangeling", { kind: "personal" });
  await registerClient(t, "mcp_stranger");
  await seedConnectedClient(t, { workspaceId, userId, clientId: "mcp_stranger", accessToken: STRANGER, scopes: FULL });
  return STRANGER;
}
