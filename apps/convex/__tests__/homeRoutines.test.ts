import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { asUser, createUser, createWorkspace, gatewayPost } from "./fixtures.helpers";
import { chainAt, standFolders } from "../functions/lib/nodes/rowMove";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import { CHAT_HOMES_CLIENT_ID } from "../functions/lib/nodes/sealedChats";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";
import { nodeAt } from "../functions/lib/nodes/paths";
import { READS_AS_CHAT_NAME } from "../functions/lib/nodes/chatFolders";
import { RECONCILE_RETRY_MS } from "../functions/lib/routines/model";
import { due, makeDue, rowAt, runPendingScans } from "./routines.helpers";

/**
 * A GROUP CHAT'S ROUTINES LIVE IN ITS HOME (the owner, 2026-11-02; `functions/lib/routines/homes.ts`,
 * docs/decisions/texting-assistant.md).
 *
 * A routine at `tex/groups/<words>/routines/<how-often>/<name>.md` in the pin is found by the scan, which the seal
 * would otherwise answer with nothing; it answers into the home's own chat whatever its `chat:` says; its writer is
 * one of the chat's people, never a role in the pin; and its run is a chat routine's, with no grant of its own.
 *
 * ## Sabotage record
 *
 *   `homeRoutineFiles` answering nothing → "runs into its own chat" fails
 *   `homeScheduleFromNote` keeping the note's `chat:` → "answers into its home's chat" fails
 *   `mayWriteRoutine` asking `writingRole` for a home → "runs into its own chat" fails (no chat person has a pin role)
 *   `homeRoutineChat` without the people check → "a writer who left the chat runs nothing" fails
 *   `homeRoutineChat` without the muted check → "a muted chat's routine runs nothing" fails
 */

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const ADA = "+15555550100";
const BO = "+15555550111";
const CY = "+15555550122";

type T = PinnedWorld["t"];

async function agentPost(t: T, path: string, body: unknown) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return JSON.parse(await response.text()) as Record<string, unknown>;
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).status).toBe("linked");
  return userId;
}

const KEY = "ab".repeat(32);
const WORDS = "orbit-lamp-river";

/** Ada, Bo and Cy in one chat with a home, made as the chat homes' client makes it, and Dee, who is not in it. */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const ada = await texter(w.t, "ada", ADA);
  const bo = await texter(w.t, "bo", BO);
  const cy = await texter(w.t, "cy", CY);
  const dee = await texter(w.t, "dee", "+15555550133");
  const folder = `tex/groups/${WORDS}`;
  const people = [ada, bo, cy];
  await w.t.run(async (ctx) => {
    const m = ctx as unknown as MutationCtx;
    await standFolders(m, w.pinned, await chainAt(ctx.db, w.pinned, `${folder}/routines/-`), Date.now());
    const answer = await setAccessRow(m, {
      workspaceId: w.pinned,
      path: folder,
      base: "private",
      grantees: people.map((userId) => ({ kind: "user" as const, userId, role: "edit" as const })),
      kind: "folder",
      actor: { userId: w.staff, role: "owner", clientId: CHAT_HOMES_CLIENT_ID },
    });
    if (!answer.ok) throw new Error(`home refused: ${answer.code}`);
  });
  const home = (await w.t.run(async (ctx) => await nodeAt(ctx.db, w.pinned, folder)))!;
  return { ...w, ada, bo, cy, dee, people, folder, token: `#${home.noteId}`, chat: null as unknown as Doc<"textGroups"> };
}

type World = Awaited<ReturnType<typeof world>>;

const text = (chat: string | null = null) => `---\nat: 9:30 am\n${chat ? `chat: ${chat}\n` : ""}---\nPost who is on shift today.\n`;

/** The routine written in the home as the chat's own turn writes there, and the gateway's signal for it. */
async function homeRoutine(w: World, by: Id<"users">, content = text(), name = "shifts") {
  const path = `${w.folder}/routines/daily/${name}.md`;
  const written = await w.t.action(internal.functions.files.runFileOperation, {
    workspaceId: w.pinned,
    scope: "team",
    grantedNames: [READS_AS_CHAT_NAME, w.token, `${w.token}!edit`],
    operation: { kind: "write", path, text: content },
  });
  expect(written.kind).not.toBe("error");
  // The chat that owns the home, filed after its note: in production its notes are kept in the chat's own object,
  // which a test's file operation does not reach (`apps/mcp/src/store/idLayout.js`).
  const chatId = await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: KEY, lastSeenAt: Date.now(), homeWords: WORDS, homeUsers: w.people }));
  w.chat = (await w.t.run(async (ctx) => await ctx.db.get(chatId)))!;
  // Its front matter read into the tree's facts first, as the write's own fill does, so the scan below finds it current
  // (a fill that lands inside the scan asks for another scan, `nodeFacts.record`).
  for (let pass = 0; pass < 4; pass += 1) {
    await w.t.action(internal.functions.files.runFileOperation, { workspaceId: w.pinned, scope: "private", operation: { kind: "nodesFactFill" } });
  }
  await gatewayPost(w.t, "/gateway/routines", { workspaceId: w.pinned, userId: by, paths: [path] });
  await runPendingScans(w.t);
  return path;
}

describe("a chat's routine in its home", () => {
  test("runs into its own chat as its writer, with no grant of its own", async () => {
    const w = await world();
    const path = await homeRoutine(w, w.ada);
    const row = await rowAt(w.t, w.pinned, path);
    // Its time read from its front matter through the seal, not a default.
    expect(row).toMatchObject({ chat: w.chat.groupKey.slice(0, 16), writerUserId: w.ada, at: { hour: 9, minute: 30 } });
    expect(row?.nextRunAt).toBeGreaterThan(Date.now());
    await makeDue(w.t, w.pinned, path);
    const runs = await due(w.t);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ path, phones: [ADA], chat: w.chat.groupKey });
    expect(runs[0]!.accessToken).toBeUndefined();
  });

  test("answers into its home's chat, whatever its chat: line names", async () => {
    const w = await world();
    const path = await homeRoutine(w, w.ada, text("0123456789abcdef"));
    expect((await rowAt(w.t, w.pinned, path))?.chat).toBe(w.chat.groupKey.slice(0, 16));
  });

  test("is one of the chat's people's, never somebody else's", async () => {
    const w = await world();
    // Dee writes nothing there (the seal), but a signal naming her must not make her its writer.
    const path = await homeRoutine(w, w.dee);
    const row = await rowAt(w.t, w.pinned, path);
    expect(row === null || row.nextRunAt === null).toBe(true);
    expect(row?.writerUserId).not.toBe(w.dee);
    if (row !== null) {
      await w.t.run((ctx) => ctx.db.patch(row._id, { nextRunAt: Date.now() - 1000 }));
      expect(await due(w.t)).toEqual([]);
    }
  });

  test("a writer who left the chat runs nothing", async () => {
    const w = await world();
    const path = await homeRoutine(w, w.cy);
    // Cy leaves: the chat's next turn takes them off the home (`textGroupHome.ts`).
    await w.t.run((ctx) => ctx.db.patch(w.chat._id, { homeUsers: [w.ada, w.bo] }));
    await makeDue(w.t, w.pinned, path);
    expect(await due(w.t)).toEqual([]);
  });

  test("a muted chat's routine runs nothing", async () => {
    const w = await world();
    const path = await homeRoutine(w, w.ada);
    await w.t.run((ctx) => ctx.db.patch(w.chat._id, { mutedAt: Date.now() }));
    await makeDue(w.t, w.pinned, path);
    expect(await due(w.t)).toEqual([]);
    expect((await rowAt(w.t, w.pinned, path))?.lastOutcome).toBe("no_chat");
  });
});

describe("a home routine whose note the tree does not have yet", () => {
  const PHOTO = "photo";
  const once = "---\nat: 2099-01-05 12:30 pm\n---\nFamily photo.\n";

  /** The chat on file, so the signal finds its people, with the note itself not in the tree. */
  const fileChat = async (w: World) =>
    await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: KEY, lastSeenAt: Date.now(), homeWords: WORDS, homeUsers: w.people }));

  /** The note's row and facts land in the tree, as the workspace's object writes them behind the save. */
  async function noteLands(w: World, path: string, chatId: Id<"textGroups">) {
    await w.t.run(async (ctx) => await ctx.db.delete(chatId)); // a test's file operation can't reach a chat's own object
    const written = await w.t.action(internal.functions.files.runFileOperation, {
      workspaceId: w.pinned,
      scope: "team",
      grantedNames: [READS_AS_CHAT_NAME, w.token, `${w.token}!edit`],
      operation: { kind: "write", path, text: once },
    });
    expect(written.kind).not.toBe("error");
    await fileChat(w);
    for (let pass = 0; pass < 4; pass += 1) {
      await w.t.action(internal.functions.files.runFileOperation, { workspaceId: w.pinned, scope: "private", operation: { kind: "nodesFactFill" } });
    }
  }

  const scans = async (w: World) =>
    await w.t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect())
        .filter((job) => job.state.kind === "pending" && job.name.includes("reconcileRoutines"))
        .map((job) => job.args[0] as { workspaceId: Id<"workspaces"> }),
    );
  const cancelScans = async (w: World) =>
    await w.t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.state.kind === "pending" && job.name.includes("reconcileRoutines")) await ctx.scheduler.cancel(job._id);
      }
    });
  /** The writer held for `path` has had every retry it gets, as a chain still retrying for a note that never came. */
  const spendTries = async (w: World, path: string) =>
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("routineReconciles").collect()) {
        await ctx.db.patch(row._id, { writers: row.writers.map((entry) => (entry.path === path ? { ...entry, tries: RECONCILE_RETRY_MS.length } : entry)) });
      }
    });
  const writersHeld = async (w: World) => await w.t.run(async (ctx) => (await ctx.db.query("routineReconciles").collect()).flatMap((row) => row.writers));

  test("keeps its writer, scans again, and is scheduled for them", async () => {
    const w = await world();
    const path = `${w.folder}/routines/once/${PHOTO}.md`;
    const chatId = await fileChat(w);
    await gatewayPost(w.t, "/gateway/routines", { workspaceId: w.pinned, userId: w.ada, paths: [path] });
    await w.t.action(internal.functions.routines.reconcileRoutines, { workspaceId: w.pinned });
    expect(await rowAt(w.t, w.pinned, path)).toBeNull();
    expect(await writersHeld(w)).toEqual([{ path, userId: w.ada, tries: 1 }]);
    expect((await scans(w)).length).toBeGreaterThan(0);

    await noteLands(w, path, chatId);
    await w.t.action(internal.functions.routines.reconcileRoutines, { workspaceId: w.pinned });
    const row = await rowAt(w.t, w.pinned, path);
    expect(row).toMatchObject({ writerUserId: w.ada, writerSource: "signal" });
    expect(row!.lastOutcome).toBeUndefined();
    expect(row!.nextRunAt).toBe(Date.UTC(2099, 0, 5, 17, 30));
  });

  test("one that never arrives is let go after its last retry", async () => {
    const w = await world();
    const path = `${w.folder}/routines/once/${PHOTO}.md`;
    await fileChat(w);
    await gatewayPost(w.t, "/gateway/routines", { workspaceId: w.pinned, userId: w.ada, paths: [path] });
    await cancelScans(w);
    await spendTries(w, path);
    await w.t.action(internal.functions.routines.reconcileRoutines, { workspaceId: w.pinned });
    expect(await writersHeld(w)).toEqual([]);
    expect(await scans(w)).toEqual([]);
  });

  test("a new save keeps its own retries while another's chain is on its last (Bug Basher, 2026-12-25)", async () => {
    // A retry scan takes every pending writer. With the count kept on the scan, a save that came in while another
    // routine's chain was on its last retry got no retry at all, and was left `writer_unknown` once its note landed.
    const w = await world();
    const gone = `${w.folder}/routines/once/deleted.md`;
    const path = `${w.folder}/routines/once/${PHOTO}.md`;
    const chatId = await fileChat(w);
    await gatewayPost(w.t, "/gateway/routines", { workspaceId: w.pinned, userId: w.bo, paths: [gone] });
    await cancelScans(w);
    await spendTries(w, gone);
    // The new save's signal, before its note's row lands, and the old chain's last retry, which takes both.
    await w.t.mutation(internal.functions.routines.recordRoutineSignal, { workspaceId: w.pinned, userId: w.ada, paths: [path] });
    await cancelScans(w);
    await w.t.action(internal.functions.routines.reconcileRoutines, { workspaceId: w.pinned });
    expect(await writersHeld(w)).toEqual([{ path, userId: w.ada, tries: 1 }]);
    expect((await scans(w)).length).toBe(1);

    await noteLands(w, path, chatId);
    await cancelScans(w);
    await w.t.action(internal.functions.routines.reconcileRoutines, { workspaceId: w.pinned });
    const row = await rowAt(w.t, w.pinned, path);
    expect(row).toMatchObject({ writerUserId: w.ada, writerSource: "signal" });
    expect(row!.lastOutcome).toBeUndefined();
    expect(row!.nextRunAt).toBe(Date.UTC(2099, 0, 5, 17, 30));
  });

  test("a save that asks hears when it runs, and hears nothing taken when it isn't scheduled", async () => {
    const w = await world();
    const path = `${w.folder}/routines/once/${PHOTO}.md`;
    const chatId = await fileChat(w);
    const ask = async (body: object = {}) =>
      (await (await gatewayPost(w.t, "/gateway/routines", { workspaceId: w.pinned, userId: w.ada, paths: [path], confirm: true, ...body })).json()) as unknown;
    expect(await ask()).toEqual({ ok: true, taken: [] });
    // The save's quick looks spend no tries; only its last, which starts the retries, spends one.
    expect(await writersHeld(w)).toEqual([{ path, userId: w.ada, tries: 1 }]);
    await noteLands(w, path, chatId);
    expect(await ask()).toEqual({ ok: true, taken: [{ path, nextRunAt: Date.UTC(2099, 0, 5, 17, 30), timeZone: "America/New_York" }] });
    expect(await rowAt(w.t, w.pinned, path)).toMatchObject({ writerUserId: w.ada });
    // Without `confirm`, and for a path in no home, the answer is the one it always was.
    expect(await ask({ confirm: undefined })).toEqual({ ok: true });
    expect(await ask({ paths: ["tex/routines/once/other.md"] })).toEqual({ ok: true });
  });

  test("somebody not in the chat is no writer, and their ask schedules nothing", async () => {
    const w = await world();
    const path = `${w.folder}/routines/once/${PHOTO}.md`;
    await noteLands(w, path, await fileChat(w));
    const answer = await (await gatewayPost(w.t, "/gateway/routines", { workspaceId: w.pinned, userId: w.dee, paths: [path], confirm: true })).json();
    expect(answer).toEqual({ ok: true, taken: [{ path, nextRunAt: null, timeZone: "America/New_York" }] });
  });
});
