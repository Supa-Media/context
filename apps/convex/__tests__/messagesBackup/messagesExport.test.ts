/**
 * The Messages backup's log read back for its owner's Download as folders
 * (`functions/messagesExport.ts`, `lib/messagesBackup/exportLog.ts`), through
 * `runFileOperation` against a bound bucket, as production runs it.
 *
 * Sabotage, each confirmed to fail a case here (2026-10-26):
 *  - drop the owner check in `readLogForExport`: a member reads the texts;
 *  - drop the owner check in `deleteBackup`: a member deletes the backup;
 *  - stop erasing after the first page: texts are left behind;
 *  - erase the whole `.context/` prefix: other plumbing goes too;
 *  - leave `texts_fts` out of the erase: the index still finds the words;
 *  - drop the prefix check on `after`: a page reads notes after a chosen key;
 *  - answer `next: null` after the first page: the second page is never read;
 *  - record every page of a download as a read: the history shows two;
 *  - drop the owner check in `recentReads`: a member reads who read the texts.
 */

import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { PRIVACY_KEY } from "../../functions/lib/privacy";
import { CONSOLE_DOWNLOAD_READER, ERASE_PAGE_KEYS, LOG_PAGE_OBJECTS, MESSAGES_BACKUP_PREFIX, MESSAGES_LOG_PREFIX } from "../../functions/lib/messagesBackup/exportLog";
import { TEXTS_ERASE_STATEMENTS } from "../../functions/messagesExport";
import { TEXTS_STATEMENTS } from "../../../mcp/src/communications/textsIndex.js";
import { FAKE_STORAGE, addMember, asUser, createUser, createWorkspace, drainScheduled, seedAppSecret, seedStorageBinding, setupTest, type TestConvex } from "../fixtures.helpers";
import { seedRow } from "../fastSearch/fixtures.helpers";
import { memoryS3 } from "../storeStub.helpers";
import { renderPrivacyManifest } from "../seededRules.helpers";

const deployments: TestConvex[] = [];

afterEach(async () => {
  for (const t of deployments.splice(0)) {
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
      }
    });
  }
  vi.unstubAllGlobals();
});

const line = (id: string) => JSON.stringify({ v: 1, kind: "message", id, chat: "chat-ada", at: "2026-10-21T09:00:00.000Z", me: false, from: "+15550100", text: `words of ${id}`, service: "iMessage" });

async function backedUp(objects: number) {
  const t = setupTest();
  deployments.push(t);
  const ownerId = await createUser(t, "owner@example.invalid");
  const memberId = await createUser(t, "member@example.invalid");
  const workspaceId = await createWorkspace(t, ownerId, "texts-owner");
  await addMember(t, workspaceId, memberId, "member");
  const bucket = memoryS3(FAKE_STORAGE.bucket);
  bucket.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  bucket.seed("notes/zz-after-the-log.md", "# Not a text\n");
  const keys: string[] = [];
  for (let n = 0; n < objects; n += 1) {
    const key = `${MESSAGES_LOG_PREFIX}2026/10/${String(1_760_000_000_000 + n).padStart(13, "0")}-aa.jsonl`;
    bucket.seed(key, `${line(`m-${n}`)}\n`);
    keys.push(key);
  }
  vi.stubGlobal("fetch", bucket.fetchImpl);
  await seedStorageBinding(t, { workspaceId, boundBy: ownerId });
  return { workspaceId, keys, owner: asUser(t, ownerId), member: asUser(t, memberId) };
}

test("the owner reads the whole log, page after page, in arrival order", async () => {
  const f = await backedUp(LOG_PAGE_OBJECTS + 3);
  const first = await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId });
  expect(first.objects.map((object) => object.key)).toEqual(f.keys.slice(0, LOG_PAGE_OBJECTS));
  expect(first.next).toBe(f.keys[LOG_PAGE_OBJECTS - 1]);
  const second = await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId, after: first.next ?? undefined });
  expect(second.objects.map((object) => object.key)).toEqual(f.keys.slice(LOG_PAGE_OBJECTS));
  expect(second.objects[2].text).toContain("words of m-52");
  expect(second.next).toBeNull();
});

test("anyone but the owner is answered nothing", async () => {
  const f = await backedUp(2);
  expect(await f.member.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId })).toEqual({ objects: [], next: null });
});

test("a page never starts outside the log, wherever it is asked to", async () => {
  const f = await backedUp(2);
  for (const after of ["notes/", "", ".context/messages/imessage/files/"]) {
    const page = await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId, after });
    expect(page.objects.every((object) => object.key.startsWith(MESSAGES_LOG_PREFIX))).toBe(true);
    expect(page.objects.some((object) => object.text.includes("Not a text"))).toBe(false);
  }
});

async function withBackup() {
  const t = setupTest();
  deployments.push(t);
  const ownerId = await createUser(t, "owner@example.invalid");
  const memberId = await createUser(t, "member@example.invalid");
  const workspaceId = await createWorkspace(t, ownerId, "texts-delete");
  await addMember(t, workspaceId, memberId, "member");
  const bucket = memoryS3(FAKE_STORAGE.bucket);
  bucket.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  bucket.seed("notes/kept.md", "# Mine\n");
  bucket.seed(".context/other/kept.json", "{}");
  for (let n = 0; n < ERASE_PAGE_KEYS + 20; n += 1) bucket.seed(`${MESSAGES_LOG_PREFIX}2026/10/${String(n).padStart(13, "0")}-aa.jsonl`, `${line(`m-${n}`)}\n`);
  bucket.seed(`${MESSAGES_BACKUP_PREFIX}files/${"a".repeat(32)}/${"b".repeat(32)}`, "picture bytes");
  bucket.seed(`${MESSAGES_BACKUP_PREFIX}pending/2026/10/x.json`, "{}");
  vi.stubGlobal("fetch", bucket.fetchImpl);
  await seedStorageBinding(t, { workspaceId, boundBy: ownerId });
  return { t, bucket, workspaceId, owner: asUser(t, ownerId), member: asUser(t, memberId) };
}

/** What a reader of the bucket gets back under the backup: bytes that are still a text or a picture. */
function backupLeft(bucket: ReturnType<typeof memoryS3>): string[] {
  return Object.entries(bucket.snapshot())
    .filter(([key, body]) => key.startsWith(MESSAGES_BACKUP_PREFIX) && (body.includes("words of") || body.includes("picture") || body === "{}"))
    .map(([key]) => key);
}

test("Delete the backup erases every key under it, page after page, and nothing else", async () => {
  const f = await withBackup();
  await f.owner.action(api.functions.messagesExport.deleteBackup, { workspaceId: f.workspaceId });
  await drainScheduled(f.t);
  expect(backupLeft(f.bucket)).toEqual([]);
  expect(f.bucket.snapshot()["notes/kept.md"]).toBe("# Mine\n");
  expect(f.bucket.snapshot()[".context/other/kept.json"]).toBe("{}");
  const audit = await f.t.run(async (ctx) => await ctx.db.query("auditEvents").collect());
  expect(audit.some((event) => event.action === "file.delete" && event.details?.messagesBackup === true)).toBe(true);
});

test("the index in the workspace's own tables goes last, once every key has, and a gateway that is down is asked again", async () => {
  const f = await withBackup();
  const asked: { path: string; left: number; ticket: boolean }[] = [];
  let up = false;
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.test");
  vi.stubEnv("GATEWAY_SECRET", "a-gateway-secret-for-tests");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://gateway.test") return await f.bucket.fetchImpl(input as never, init as never);
    asked.push({ path: url.pathname, left: backupLeft(f.bucket).length, ticket: new Headers(init?.headers).has("x-search-ticket") });
    return up ? Response.json({ ok: true, wiped: true, empty: true }) : Response.json({ error: "not_found" }, { status: 404 });
  });
  try {
    await f.t.action(internal.functions.messagesExport.eraseBackupPage, { workspaceId: f.workspaceId, after: undefined });
    for (let pages = 0; pages < 3 && asked.length === 0; pages += 1) await drainScheduled(f.t);
    expect(asked).toEqual([{ path: "/internal/search-store/texts-erase", left: 0, ticket: true }]);
    const waiting = await f.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending" && job.name.endsWith("eraseBackupPage")));
    expect(waiting.map((job) => job.args[0].attempt)).toEqual([1]);
    up = true;
    await f.t.action(internal.functions.messagesExport.eraseBackupPage, { workspaceId: f.workspaceId, attempt: 1 });
    expect(asked).toHaveLength(2);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the texts an old search database still holds go too, and one that refuses is asked again", async () => {
  const f = await withBackup();
  await seedRow(f.t, f.workspaceId);
  await seedAppSecret(f.t, "SEARCH_D1_API_TOKEN", "d1_operator_obviously_fake");
  await seedAppSecret(f.t, "SEARCH_D1_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.test");
  vi.stubEnv("GATEWAY_SECRET", "a-gateway-secret-for-tests");
  const ran: { path: string; sql: string; params: unknown[] }[] = [];
  let success = false;
  let status = 200;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === "https://gateway.test") return Response.json({ ok: true, wiped: true, empty: true });
    if (url.origin !== "https://api.cloudflare.com") return await f.bucket.fetchImpl(input as never, init as never);
    ran.push({ path: url.pathname, ...(JSON.parse(String(init?.body)) as { sql: string; params: unknown[] }) });
    return Response.json({ success: success && status === 200, result: [] }, { status });
  });
  const again = async () => (await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).filter((job) => job.state.kind === "pending").map((job) => job.args[0].attempt);
  try {
    await f.t.action(internal.functions.messagesExport.eraseBackupPage, { workspaceId: f.workspaceId, after: `${MESSAGES_BACKUP_PREFIX}~` });
    expect(ran).toHaveLength(1);
    expect(await again()).toEqual([1]);
    ran.length = 0;
    success = true;
    await f.t.action(internal.functions.messagesExport.eraseBackupPage, { workspaceId: f.workspaceId, after: `${MESSAGES_BACKUP_PREFIX}~`, attempt: 1 });
    const path = "/client/v4/accounts/0123456789abcdef0123456789abcdef/d1/database/db-storage/query";
    expect(ran).toEqual(TEXTS_ERASE_STATEMENTS.map(({ sql, params }) => ({ path, sql, params: params ?? [] })));
    expect(await again()).toEqual([1]);
    // One already deleted holds no texts.
    status = 404;
    ran.length = 0;
    await f.t.action(internal.functions.messagesExport.eraseBackupPage, { workspaceId: f.workspaceId, after: `${MESSAGES_BACKUP_PREFIX}~`, attempt: 1 });
    expect(ran).toHaveLength(1);
    expect(await again()).toEqual([1]);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a deployment that cannot ask the gateway tries again and never counts the index as gone", async () => {
  const f = await withBackup();
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "");
  try {
    await f.t.action(internal.functions.messagesExport.eraseBackupPage, { workspaceId: f.workspaceId, after: undefined });
    await drainScheduled(f.t);
    const waiting = await f.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending" && job.name.endsWith("eraseBackupPage")));
    expect(waiting.map((job) => job.args[0].attempt)).toEqual([1]);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("anyone but the owner is refused, and nothing goes", async () => {
  const f = await withBackup();
  await expect(f.member.action(api.functions.messagesExport.deleteBackup, { workspaceId: f.workspaceId })).rejects.toThrow();
  await drainScheduled(f.t);
  expect(backupLeft(f.bucket).length).toBe(ERASE_PAGE_KEYS + 22);
});

test("the index is emptied by statements that run on a database that never had it", async () => {
  // Through `require`: Vite does not resolve `node:sqlite` as a builtin.
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  for (const filled of [true, false]) {
    const db = new DatabaseSync(":memory:");
    if (filled) {
      for (const sql of TEXTS_STATEMENTS) db.exec(sql);
      db.prepare("INSERT INTO texts_records (key, kind, seq, words, body) VALUES (?, ?, ?, ?, ?)").run("message:m-1", "message", "1", "hello", "{}");
      db.prepare("INSERT INTO texts_fts (key, words) VALUES (?, ?)").run("message:m-1", "hello");
      db.prepare("INSERT INTO index_state (key, value) VALUES (?, ?), (?, ?)").run("texts_ready", "1", "search_other", "kept");
    }
    for (const { sql, params } of TEXTS_ERASE_STATEMENTS) db.prepare(sql).run(...((params ?? []) as string[]));
    expect(db.prepare("SELECT COUNT(*) AS n FROM texts_records").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM texts_fts").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT key FROM index_state").all()).toEqual(filled ? [{ key: "search_other" }] : []);
  }
});

test("Who reads them: the owner's download is written down once, and only the owner reads the history", async () => {
  const f = await backedUp(LOG_PAGE_OBJECTS + 3);
  const first = await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId });
  await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId, after: first.next ?? undefined });
  await f.member.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId });
  const reads = await f.owner.action(api.functions.messagesExport.recentReads, { workspaceId: f.workspaceId });
  expect(reads.map(({ who, how }) => ({ who, how }))).toEqual([{ who: CONSOLE_DOWNLOAD_READER, how: "downloaded" }]);
  expect(await f.member.action(api.functions.messagesExport.recentReads, { workspaceId: f.workspaceId })).toEqual([]);
});

test("Who reads them: a download with no backup to read is not a read", async () => {
  const f = await backedUp(0);
  await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId });
  expect(await f.owner.action(api.functions.messagesExport.recentReads, { workspaceId: f.workspaceId })).toEqual([]);
});

test("Delete the backup takes its read history with it", async () => {
  const f = await withBackup();
  await f.owner.action(api.functions.messagesExport.readLogForExport, { workspaceId: f.workspaceId });
  expect(await f.owner.action(api.functions.messagesExport.recentReads, { workspaceId: f.workspaceId })).toHaveLength(1);
  await f.owner.action(api.functions.messagesExport.deleteBackup, { workspaceId: f.workspaceId });
  await drainScheduled(f.t);
  expect(await f.owner.action(api.functions.messagesExport.recentReads, { workspaceId: f.workspaceId })).toEqual([]);
});
