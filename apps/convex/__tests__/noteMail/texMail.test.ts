import { describe, expect, test } from "vitest";
import { sessionSaid } from "../tokenSession.helpers";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest } from "../fixtures.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { TEXTS_CLIENT_ID } from "../../functions/textLinks";
import { TEXTS_GROUP_CLIENT_ID } from "../../functions/textGroups";
import { MAX_TEX_MAIL_RUNS_PER_HOUR } from "../../functions/noteMail";

/**
 * TEX IN MAIL (`functions/noteMail.ts` `askTexMail`, `functions/texMail.ts`): a line sent to a person's own Tex on a
 * note wakes their Tex, which answers with a texting session of theirs.
 *
 * ## Sabotage record
 * - `isTexBox` accepting any client: the group chat's "tex" box is woken, and "a group chat's Tex is never woken" fails.
 * - `askTexMail` without `mayUse`: Tex's own line wakes itself, and "Tex never wakes itself" fails.
 * - `askTexMail` without the reach check: a stranger's token wakes Dev's Tex, and "a stranger" fails.
 * - `askTexMail` without the owner check (`live.grant.userId !== grant.userId`): a teammate's line wakes Dev's Tex,
 *   which then runs with Dev's whole connection, and "another member of a shared note never wakes" fails.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const FULL = ["context:read", "context:write", "context:private"];
const TEX = token("dev_texts");
const BOT = token("dev_bot");
const GROUP = token("dev_group");
const STRANGER = token("stranger");
const PATH = "areas/growth/mail/tex.md";

type T = ReturnType<typeof setupTest>;
type Box = { mailboxId: string; name: string; texChat?: true; jobId?: string; own: boolean };

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` },
    body: JSON.stringify(body),
  });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function world() {
  const t = setupTest();
  const dev = await createUser(t, "dev@example.invalid");
  const devWs = await createWorkspace(t, dev, "devon", { kind: "personal" });
  const stranger = await createUser(t, "stranger@example.invalid");
  const strangerWs = await createWorkspace(t, stranger, "strangeling", { kind: "personal" });
  for (const clientId of [TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID, "mcp_bot", "mcp_stranger"]) await registerClient(t, clientId);
  await seedConnectedClient(t, { workspaceId: devWs, userId: dev, clientId: TEXTS_CLIENT_ID, accessToken: TEX, scopes: FULL });
  const groupGrant = await seedConnectedClient(t, { workspaceId: devWs, userId: dev, clientId: TEXTS_GROUP_CLIENT_ID, accessToken: GROUP, scopes: FULL });
  await seedConnectedClient(t, { workspaceId: devWs, userId: dev, clientId: "mcp_bot", accessToken: BOT, scopes: FULL });
  await seedConnectedClient(t, { workspaceId: strangerWs, userId: stranger, clientId: "mcp_stranger", accessToken: STRANGER, scopes: FULL });
  const joined = (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: TEX, workspaceId: devWs, path: PATH, name: "tex" }))) as { mailbox: { mailboxId: string } };
  return { t, dev, devWs, groupGrant, mailboxId: joined.mailbox.mailboxId };
}

async function boxes(t: T, accessToken: string, workspaceId: string, path = PATH) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/jobs", { accessToken, workspaceId, path }))) as { mailboxes: Box[] }).mailboxes;
}

async function ask(t: T, accessToken: string, workspaceId: string, mailboxId: string, path = PATH) {
  return ((await bodyOf(await gatewayPost(t, "/gateway/mail/tex", { accessToken, workspaceId, path, mailboxId }))) as { owner: string | null }).owner;
}

async function claim(t: T, owner: string) {
  return (await agentPost(t, "/agent-texts/mail-runs/due", { owner })).runs as Array<{ runId: string; accessToken: string; workspaceId: string; path: string; mailboxId: string }>;
}

describe("Tex in mail", () => {
  test("a person's own Tex's mailbox is listed as theirs, to everyone who reaches the note", async () => {
    const { t, devWs, mailboxId } = await world();
    expect(await boxes(t, BOT, devWs)).toEqual([{ mailboxId, name: "tex", texChat: true, own: false }]);
    expect(await boxes(t, TEX, devWs)).toEqual([{ mailboxId, name: "tex", texChat: true, own: true }]);
  });

  test("a line to it wakes the owner's Tex once, and the run claims a texting session of theirs", async () => {
    const { t, dev, devWs, mailboxId } = await world();
    expect(await ask(t, BOT, devWs, mailboxId)).toBe(devWs);
    expect(await ask(t, BOT, devWs, mailboxId)).toBe(devWs);
    const runs = await claim(t, devWs);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ workspaceId: devWs, path: PATH, mailboxId });
    const session = (await bodyOf(await sessionSaid(t, { accessToken: runs[0]!.accessToken }))) as { session: { clientId: string; actorUserId: string } | null };
    expect(session.session).toMatchObject({ clientId: TEXTS_CLIENT_ID, actorUserId: dev });
    // The texting token it replaced still works for the turn that holds it.
    expect(((await bodyOf(await sessionSaid(t, { accessToken: TEX }))) as { session: unknown }).session).not.toBeNull();
    expect(await claim(t, devWs)).toEqual([]);
  });

  test("the lines their person sent are noted on the mailbox, even while a run already waits", async () => {
    const { t, devWs, mailboxId } = await world();
    const line = async (accessToken: string, sent: string) =>
      await gatewayPost(t, "/gateway/mail/tex", { accessToken, workspaceId: devWs, path: PATH, mailboxId, line: sent });
    await line(BOT, "a".repeat(64));
    await line(BOT, "b".repeat(64));
    await line(STRANGER, "c".repeat(64));
    await line(TEX, "d".repeat(64));
    await line(BOT, "not a digest");
    const got = (await bodyOf(await gatewayPost(t, "/gateway/mail/get", { accessToken: TEX, mailboxId }))) as { mailbox: { ownerLines: string[] } };
    expect(got.mailbox.ownerLines).toEqual(["a".repeat(64), "b".repeat(64)]);
  });

  test("Tex never wakes itself", async () => {
    const { t, devWs, mailboxId } = await world();
    expect(await ask(t, TEX, devWs, mailboxId)).toBeNull();
    expect(await claim(t, devWs)).toEqual([]);
  });

  test("a stranger, another note's path, or an unknown mailbox wakes nothing", async () => {
    const { t, devWs, mailboxId } = await world();
    expect(await ask(t, STRANGER, devWs, mailboxId)).toBeNull();
    expect(await ask(t, BOT, devWs, mailboxId, "other.md")).toBeNull();
    expect(await ask(t, BOT, devWs, "mb_0000000000000000")).toBeNull();
    expect(await claim(t, devWs)).toEqual([]);
  });

  // Privacy rethink (Dev2, 2026-11-28): a run uses the access of whoever started it. A teammate who can write a shared
  // note once woke the owner's Tex, which answered with the owner's private notes and writes.
  test("another member of a shared note never wakes someone else's Tex", async () => {
    const t = setupTest();
    const dev = await createUser(t, "dev@example.invalid");
    const devWs = await createWorkspace(t, dev, "devon", { kind: "personal" });
    const jo = await createUser(t, "jo@example.invalid");
    const joWs = await createWorkspace(t, jo, "jolene", { kind: "personal" });
    const team = await createWorkspace(t, dev, "bandco", { kind: "shared" });
    await addMember(t, team, jo, "editor", dev);
    const JO = token("jo_bot");
    for (const clientId of [TEXTS_CLIENT_ID, "mcp_bot", "mcp_jo"]) await registerClient(t, clientId);
    await seedConnectedClient(t, { workspaceId: devWs, userId: dev, clientId: TEXTS_CLIENT_ID, accessToken: TEX, scopes: FULL });
    await seedConnectedClient(t, { workspaceId: devWs, userId: dev, clientId: "mcp_bot", accessToken: BOT, scopes: FULL });
    await seedConnectedClient(t, { workspaceId: joWs, userId: jo, clientId: "mcp_jo", accessToken: JO, scopes: FULL });
    const joined = (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: TEX, workspaceId: team, path: PATH, name: "tex" }))) as { mailbox: { mailboxId: string } };
    const mailboxId = joined.mailbox.mailboxId;
    expect((await boxes(t, JO, team)).map((box) => box.mailboxId)).toContain(mailboxId);
    expect(await ask(t, JO, team, mailboxId)).toBeNull();
    expect(await claim(t, devWs)).toEqual([]);
    // Dev's own other client still wakes it.
    expect(await ask(t, BOT, team, mailboxId)).toBe(devWs);
  });

  test("a group chat's Tex and a job's mailbox are never woken", async () => {
    const { t, devWs, groupGrant } = await world();
    // A group chat's Tex reaches only its home, so its box is put in place here rather than joined.
    await t.run((ctx) => ctx.db.insert("noteMailboxes", { mailboxId: "mb_group000000000", grantId: groupGrant, workspaceId: devWs, path: "g.md", name: "tex", createdAt: Date.now() }));
    expect((await boxes(t, BOT, devWs, "g.md")).some((box) => box.texChat)).toBe(false);
    expect(await ask(t, BOT, devWs, "mb_group000000000", "g.md")).toBeNull();
    const job = (await bodyOf(await gatewayPost(t, "/gateway/mail/join", { accessToken: TEX, workspaceId: devWs, path: "j.md", name: "builder", jobId: "job_0000000001" }))) as { mailbox: { mailboxId: string } };
    expect(await ask(t, BOT, devWs, job.mailbox.mailboxId, "j.md")).toBeNull();
  });

  test("at most a handful of runs an hour for one mailbox", async () => {
    const { t, devWs, mailboxId } = await world();
    for (let i = 0; i < MAX_TEX_MAIL_RUNS_PER_HOUR; i += 1) {
      expect(await ask(t, BOT, devWs, mailboxId)).toBe(devWs);
      expect(await claim(t, devWs)).toHaveLength(1);
    }
    expect(await ask(t, BOT, devWs, mailboxId)).toBeNull();
  });

  // Dev, 2026-11-29: a person's own agents no longer give their Tex a stand-in seat (it joined every note a Claude
  // session mailed and answered asks meant for others). Sabotage: restore the person-agent branch → this fails.
  test("an agent of the person's that mails unjoined gets no Tex mailbox on the note", async () => {
    const { t, devWs } = await world();
    const seat = async (accessToken: string, path: string) => ((await bodyOf(await gatewayPost(t, "/gateway/mail/tex-seat", { accessToken, workspaceId: devWs, path }))) as { mailboxId: string | null }).mailboxId;
    expect(await seat(BOT, "areas/ops/mail/claude-code.md")).toBeNull();
    expect(await boxes(t, BOT, devWs, "areas/ops/mail/claude-code.md")).toEqual([]);
    expect(await seat(TEX, "areas/ops/mail/other.md")).toBeNull();
    expect(await seat(STRANGER, "areas/ops/mail/other.md")).toBeNull();
  });

  test("a claim names a real owner or gets nothing", async () => {
    const { t } = await world();
    expect(await claim(t, "not-an-id")).toEqual([]);
  });
});
