/**
 * Search by meaning's catch-up pass, as the control plane runs it: over a
 * bucket nothing has searched, at the tier `privacy.md` gives each note,
 * through the credential barrier, and restarted by the sweep when it stops.
 *
 * Cloudflare (Vectorize and Workers AI) is a fetch stub that records what it
 * was sent; the bucket is the in-memory S3 the other barrier tests use.
 *
 * Sabotage record (temporary local edits, reverted):
 *   the barrier falling through to open the bucket on a
 *     row that has no index to fill                         → "a row turned off is handed nothing, and no bucket is opened" fails
 *   `recordProgress` demoting a `ready` row to `backfilling` → "a ready index catching up stays ready" fails
 *   the sweep ignoring `enabled`                           → "the sweep restarts what stopped, and only that" fails
 *   the provisioner not scheduling the pass                → "provisioning schedules the first pass" fails
 *   the barrier not attaching the index to a search's store → "a console search through the barrier…" fails
 *   `meaningSearchDescriptor` recording NOT_CONFIGURED     → "a search with no credential searches words…" fails
 *   the listing's sizes not handed to the pass              → "re-embeds the notes the listing says are big…" fails
 *   the census keyed by path instead of note id             → "a renamed note is re-pathed from its stored vectors…" fails
 *   one pass to a listing, or the first pass's counts alone → "until nothing is left…" fails
 *   the rules read once for a whole run                    → "rules changed during a run…" fails
 *   the barrier handing a run the rules it opened with     → "a folder made private during a run…" fails
 *   the chain going on past a pass that got nowhere       → "a note that cannot be read ends the chain…" fails
 *   no end to a run but its last note                      → "until its time is up…" fails
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { freshenMeaningAfterActivity, MEANING_FRESHEN_MS, MEANING_REFRESH_MS } from "../functions/lib/meaningFns/rows";
import { D1_ACCOUNT_SECRET, D1_TOKEN_SECRET } from "../functions/lib/d1";
import { MEANING_CENSUS_MS, projectMeaningIndex } from "../functions/lib/fileOps/meaningProjection";
import { effectiveVisibility, PRIVACY_KEY } from "../functions/lib/privacy";
import { loadPrivacyState, type PrivacyState } from "../functions/lib/fileOps/privacyState";
import type { FileStore } from "../functions/lib/fileOps";
import { meaningTierFor } from "../../mcp/src/search/meaning/project.js";
import { MEANING_PASS_NOTE_CAP, MEANING_STATE_KEY } from "../../mcp/src/search/meaning/catchup.js";
import {
  FAKE_D1,
  FAKE_STORAGE,
  createUser,
  copyTree,
  createWorkspace,
  seedAppSecret,
  seedStorageBinding,
  setupTest,
  type TestConvex,
} from "./fixtures.helpers";
import { memoryS3, memoryStore, type MemoryStore } from "./storeStub.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";

const DIMENSIONS = 1024;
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

interface Cloudflare {
  upserted: { id: string; metadata: { path: string; chunk: number; tier: string } }[];
  deleted: string[];
  embedded: number;
  fail: number | null;
  /** What `/query` answers, best first. */
  matches: string[];
  fetchImpl: (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;
}

function cloudflare(next: (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>): Cloudflare {
  const state: Cloudflare = {
    upserted: [],
    deleted: [],
    embedded: 0,
    fail: null,
    matches: [],
    fetchImpl: async (input, init = {}) => {
      const url = typeof input === "string" ? input : String(input);
      if (!url.startsWith("https://api.cloudflare.com/")) return await next(input, init);
      const respond = (result: unknown, status = 200) =>
        new Response(JSON.stringify(status === 200 ? { success: true, result } : { success: false, errors: [] }), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (url.includes("/ai/run/")) {
        const { text } = JSON.parse(String(init.body)) as { text: string[] };
        state.embedded += text.length;
        return respond({ shape: [text.length, DIMENSIONS], data: text.map(() => new Array(DIMENSIONS).fill(0.5)) });
      }
      if (state.fail !== null) return respond(null, state.fail);
      if (url.endsWith("/upsert")) {
        for (const line of String(init.body).split("\n").filter(Boolean)) state.upserted.push(JSON.parse(line));
        return respond({ mutationId: "m" });
      }
      if (url.endsWith("/query")) {
        return respond({
          matches: state.matches.map((path, i) => ({ id: `v${i}`, score: 0.9 - i * 0.05, metadata: { path, chunk: 0, tier: "team" } })),
        });
      }
      if (url.endsWith("/delete_by_ids")) {
        state.deleted.push(...(JSON.parse(String(init.body)) as { ids: string[] }).ids);
        return respond({ mutationId: "m" });
      }
      return respond({});
    },
  };
  return state;
}

function seedNotes(seed: (key: string, body: string) => void, count: number) {
  seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  seed("index.md", "# Context\n");
  seed("2-areas/README.md", "# Areas\n");
  for (let n = 0; n < count; n += 1) seed(`1-projects/note-${n}.md`, `# Note ${n}\n\nWe are hiring two engineers.\n`);
}

async function workspace(
  options: { status?: Doc<"meaningIndexes">["status"]; enabled?: boolean; notes?: number; secrets?: boolean } = {},
) {
  const t = setupTest();
  deployments.push(t);
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "meaning-notes");
  const bucket = memoryS3(FAKE_STORAGE.bucket);
  seedNotes((key, body) => bucket.seed(key, body), options.notes ?? 3);
  const cf = cloudflare(bucket.fetchImpl);
  vi.stubGlobal("fetch", cf.fetchImpl);
  await seedStorageBinding(t, { workspaceId, boundBy: owner });
  if (options.secrets !== false) {
    await seedAppSecret(t, D1_TOKEN_SECRET, FAKE_D1.apiToken);
    await seedAppSecret(t, D1_ACCOUNT_SECRET, FAKE_D1.accountId);
  }
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("meaningIndexes", {
      workspaceId,
      enabled: options.enabled ?? true,
      enabledAt: 1_700_000_000_000,
      status: options.status ?? "backfilling",
      indexName: `context-meaning-${workspaceId}`,
      notesIndexed: 0,
      createdAt: now,
      updatedAt: now,
    });
  });
  return { t, workspaceId, bucket, cf };
}

const row = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run(
    async (ctx) =>
      await ctx.db
        .query("meaningIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique(),
  );

const queued = (t: TestConvex, name: string) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      (job) => job.state.kind === "pending" && job.name.includes(name),
    ),
  );

const pass = (t: TestConvex, workspaceId: Id<"workspaces">, passes = 0) =>
  t.action(internal.functions.files.runFileOperation, {
    workspaceId,
    scope: "private",
    operation: { kind: "projectMeaning", passes },
  });

describe("the pass itself", () => {
  test("embeds a bucket nothing has searched, at the tier privacy.md gives each note", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    seedNotes((key, body) => store.seed(key, body), 4);
    const upserted: { metadata: { path: string; tier: string } }[] = [];
    const client = {
      upsert: async (vectors: unknown[]) => {
        upserted.push(...(vectors as typeof upserted));
        return vectors.length;
      },
      deleteByIds: async (ids: string[]) => ids.length,
      existingIds: async () => new Set<string>(),
      getByIds: async () => [],
    };
    const embed = async (texts: string[]) => texts.map(() => new Array(DIMENSIONS).fill(0.5));

    let last = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    for (let links = 1; last.moved && !last.ready && links < 10; links += 1) {
      last = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    }
    expect(last.ready).toBe(true);
    expect(last.notesIndexed).toBe(6);
    expect(upserted.map((vector) => vector.metadata.path)).not.toContain(PRIVACY_KEY);

    const privacy = await loadPrivacyState(store);
    for (const vector of upserted) {
      const expected = meaningTierFor(effectiveVisibility(vector.metadata.path, privacy.rules, privacy.overrides));
      expect(vector.metadata.tier, vector.metadata.path).toBe(expected);
    }
    // The map lives with the other search plumbing in the customer's bucket.
    expect(JSON.parse(store.snapshot()[MEANING_STATE_KEY]).generation).toBe("g1");
  });
});

describe("the census is keyed by note id", () => {
  // A keyed workspace's rows keep their note id through a move or rename, and
  // the tree's listing carries it, so the pass sees the same note at a new
  // path and re-points its passages instead of embedding it again.
  test("a renamed note is re-pathed from its stored vectors, not embedded again", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed("1-projects/plan.md", "# Plan\n\nWe are hiring two engineers.\n");
    store.seed("2-areas/plan.md", "# Plan\n\nWe are hiring two engineers.\n");
    const noteId = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a51";
    let at = "1-projects/plan.md";
    Object.defineProperty(store, "treeListing", {
      enumerable: false,
      value: {
        list: async () => ({ objects: [{ key: at, etag: "row-v1", size: 40, noteId }], delimitedPrefixes: [], truncated: false }),
        taken: async () => ({}),
      },
    });
    const held = new Map<string, { id: string; values: number[]; metadata: Record<string, unknown> }>();
    let embedded = 0;
    const client = {
      upsert: async (vectors: unknown[]) => {
        for (const vector of vectors as { id: string; values: number[]; metadata: Record<string, unknown> }[]) held.set(vector.id, vector);
        return vectors.length;
      },
      deleteByIds: async (ids: string[]) => {
        for (const id of ids) held.delete(id);
        return ids.length;
      },
      existingIds: async (ids: string[]) => new Set(ids.filter((id) => held.has(id))),
      getByIds: async (ids: string[]) => ids.filter((id) => held.has(id)).map((id) => held.get(id)!),
    };
    const embed = async (texts: string[]) => {
      embedded += texts.length;
      return texts.map(() => new Array(DIMENSIONS).fill(0.5));
    };

    const first = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    expect(first).toMatchObject({ embedded: 1, ready: true });
    const embeddedOnce = embedded;
    expect([...held.values()].map((vector) => vector.metadata)).toEqual([
      { path: "1-projects/plan.md", noteId, chunk: 0, tier: expect.any(String) },
    ]);

    at = "2-areas/plan.md";
    const second = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    expect(second).toMatchObject({ embedded: 0, repathed: 1, deleted: 0, ready: true });
    expect(embedded).toBe(embeddedOnce);
    expect([...held.values()].map((vector) => vector.metadata.path)).toEqual(["2-areas/plan.md"]);
  });
});

describe("the census is a listing, not the bucket's search index", () => {
  // A large workspace's bucket index can fall behind or fail to build at all;
  // search by meaning must fill regardless, because it is what replaces it.
  test("a bucket whose search index cannot be written still fills completely", async () => {
    const store = memoryStore({ refuseWrite: (key) => key.startsWith(".context/search/v2/") }) as MemoryStore & FileStore;
    seedNotes((key, body) => store.seed(key, body), 60);
    const upserted = new Set<string>();
    const client = {
      upsert: async (vectors: unknown[]) => {
        for (const vector of vectors as { metadata: { path: string } }[]) upserted.add(vector.metadata.path);
        return vectors.length;
      },
      deleteByIds: async (ids: string[]) => ids.length,
      existingIds: async () => new Set<string>(),
      getByIds: async () => [],
    };
    const embed = async (texts: string[]) => texts.map(() => new Array(DIMENSIONS).fill(0.5));

    let last = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    for (let links = 1; last.moved && !last.ready && links < 10; links += 1) {
      last = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    }
    expect(last.failure).toBeNull();
    expect(last.ready).toBe(true);
    // 60 notes, index.md and the folder README; privacy.md is plumbing.
    expect(last.notesIndexed).toBe(62);
    expect(upserted.size).toBe(62);
    expect(Object.keys(store.snapshot()).some((key) => key.startsWith(".context/search/v2/"))).toBe(false);
  });
});

describe("one listing serves a run of passes", () => {
  // After a big move on 2026-12-26 a chain of passes listed one workspace's every file once for each 100 notes.
  const plain = async (texts: string[]) => texts.map(() => new Array(DIMENSIONS).fill(0.5));
  async function run(clock: () => number, embed = plain, rules?: () => Promise<PrivacyState>, store = memoryStore({ conditional: true }) as MemoryStore & FileStore) {
    const writes = vi.spyOn(store, "put");
    seedNotes((key, body) => store.seed(key, body), 20);
    const { treeListing } = store as unknown as { treeListing: FileStore };
    let listings = 0;
    Object.defineProperty(store, "treeListing", {
      configurable: true,
      value: { ...treeListing, list: async (options: { prefix?: string }) => {
        // A listing asks for each folder in turn; the top of the tree is asked for once.
        if (!options.prefix) listings += 1;
        return await treeListing.list(options);
      } },
    });
    const tiers: string[] = [];
    const client = {
      upsert: async (vectors: unknown[]) => {
        tiers.push(...(vectors as { metadata: { tier: string } }[]).map((vector) => vector.metadata.tier));
        return vectors.length;
      },
      deleteByIds: async (ids: string[]) => ids.length,
      existingIds: async () => new Set<string>(),
      getByIds: async () => [],
    };
    const link = async () => await projectMeaningIndex(store, { client, embed, generation: "g1" }, { noteCap: 5, now: clock, ...(rules ? { rules } : {}) });
    const pass = await link();
    const again = async () => ({ embedded: (await link()).embedded, listings });
    return { pass, listings, tiers, again, writes, store };
  }

  test("five passes share two durable progress writes and a repeat does no work", async () => {
    const { pass, again, writes, store } = await run(() => 0);
    expect(pass.ready).toBe(true);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(Object.keys(JSON.parse(store.snapshot()[MEANING_STATE_KEY]).notes)).toHaveLength(22);
    expect((await again()).embedded).toBe(0);
    expect(writes).toHaveBeenCalledTimes(2);
  });

  test("a failed last checkpoint cannot report ready and a retry resumes at the last successful save", async () => {
    let count = 0;
    const store = memoryStore({ conditional: true, refuseWrite: key => key === MEANING_STATE_KEY && ++count === 2 });
    const { pass, again } = await run(() => 0, plain, undefined, store);
    expect(pass).toMatchObject({ failure: "STORE_FAILED", ready: false });
    expect(Object.keys(JSON.parse(store.snapshot()[MEANING_STATE_KEY]).notes)).toHaveLength(20);
    expect((await again()).embedded).toBe(2);
  });

  test("a concurrent replacement wins over this run's progress", async () => {
    let calls = 0;
    const store = memoryStore({ conditional: true });
    const { pass } = await run(() => 0, async texts => {
      if (++calls === 6) store.seed(MEANING_STATE_KEY, "replacement");
      return plain(texts);
    }, undefined, store);
    expect(store.snapshot()[MEANING_STATE_KEY]).toBe("replacement");
    expect(pass).toMatchObject({ failure: "STORE_FAILED", ready: false });
  });

  test("an adapter without conditional writes still checkpoints each pass", async () => {
    const { pass, writes } = await run(() => 0, plain, undefined, memoryStore({ ignoreIfMatch: true }));
    expect(pass.ready).toBe(true);
    expect(writes).toHaveBeenCalledTimes(5);
  });

  test("until nothing is left, counting what every pass did", async () => {
    const { pass, listings } = await run(() => 0);
    expect(pass).toMatchObject({ embedded: 22, ready: true, moved: true, notesPending: 0, notesIndexed: 22, failure: null });
    expect(listings).toBe(1);
  });

  test("until its time is up, and the next link of the chain lists again", async () => {
    let at = 0;
    const { pass, listings, again } = await run(() => (at += MEANING_CENSUS_MS / 2));
    expect(pass).toMatchObject({ embedded: 10, ready: false, moved: true, notesPending: 12 });
    expect(listings).toBe(1);
    // The next link is a run of its own, over a listing of its own.
    expect(pass.stuck).toBe(false);
    expect(await again()).toEqual({ embedded: 10, listings: 2 });
  });

  const projects = (vis: "team" | "private"): PrivacyState => ({ rules: [{ prefix: "1-projects", vis }], overrides: new Map(), text: null, etag: "r", invalid: false });

  test("rules changed during a run are the ones its next pass writes by", async () => {
    let reads = 0;
    const { tiers } = await run(() => 0, plain, async () => projects((reads += 1) === 1 ? "team" : "private"));
    expect(tiers).toEqual([...new Array(5).fill("team"), ...new Array(17).fill("private")]);
  });

  test("rules that cannot be read again end the run with what it did", async () => {
    let reads = 0;
    const { pass } = await run(() => 0, plain, async () => {
      if ((reads += 1) > 1) throw new Error("away");
      return projects("team");
    });
    expect(pass).toMatchObject({ embedded: 5, moved: true, ready: false, failure: null, notesPending: 17 });
  });

  test("a failure ends the run with what the passes before it did", async () => {
    let calls = 0;
    const { pass } = await run(() => 0, async (texts) => {
      if ((calls += 1) > 5) throw new Error("away");
      return texts.map(() => new Array(DIMENSIONS).fill(0.5));
    });
    expect(pass).toMatchObject({ embedded: 5, moved: true, ready: false, failure: "REFUSED" });
  });
});

describe("a larger passage cap", () => {
  // 2026-10-10: the cap went from 12 passages to 48 so a long meeting's whole
  // transcript is searchable by meaning. The map recorded versions only, so
  // the notes big enough to have filled the old cap are found by the sizes
  // the census's own listing reports, and only they are embedded again.
  test("re-embeds the notes the listing says are big, and only those", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed("meetings/long.md", `# Long call\n\n${"We went over the plan again. ".repeat(1_500)}`);
    store.seed("notes/short.md", "# Short\n\nOne line.");
    const versions = new Map<string, string>();
    const first = { upsert: async (vectors: unknown[]) => vectors.length, deleteByIds: async (ids: string[]) => ids.length, existingIds: async () => new Set<string>(), getByIds: async () => [] };
    const embed = async (texts: string[]) => texts.map(() => new Array(DIMENSIONS).fill(0.5));
    await projectMeaningIndex(store, { client: first, embed, generation: "g1" });
    const written = JSON.parse(store.snapshot()[MEANING_STATE_KEY]);
    for (const [path, version] of Object.entries(written.notes as Record<string, string>)) versions.set(path, version);
    // As the build before this one wrote it: no `passages`.
    store.seed(MEANING_STATE_KEY, JSON.stringify({ v: 1, generation: "g1", notes: Object.fromEntries(versions) }));

    const upserted = new Set<string>();
    const client = {
      upsert: async (vectors: unknown[]) => {
        for (const vector of vectors as { metadata: { path: string } }[]) upserted.add(vector.metadata.path);
        return vectors.length;
      },
      deleteByIds: async (ids: string[]) => ids.length,
      existingIds: async () => new Set<string>(),
      getByIds: async () => [],
    };
    const result = await projectMeaningIndex(store, { client, embed, generation: "g1" });
    expect(result.failure).toBeNull();
    expect([...upserted]).toEqual(["meetings/long.md"]);
  });
});

describe("through the barrier", () => {
  test("a pass fills the index and the row reaches ready", async () => {
    const { t, workspaceId, cf, bucket } = await workspace({ notes: 3 });
    // The census is the tree's names, not the bucket's listing (`keyedCensus.test.ts`): the tree copies the notes first.
    await copyTree(t, workspaceId);
    const result = await pass(t, workspaceId, 5);
    expect(result).toMatchObject({ kind: "meaningProjected", ready: true, notesIndexed: 5 });
    expect(new Set(cf.upserted.map((vector) => vector.metadata.path)).size).toBe(5);
    const after = await row(t, workspaceId);
    expect(after?.status).toBe("ready");
    expect(after?.notesIndexed).toBe(5);
    expect(after?.notesPending).toBe(0);
    expect(JSON.parse(bucket.snapshot()[MEANING_STATE_KEY]).generation).toBe("1700000000000");
    // A finished pass schedules no next link. Only the pass's own links count: the copy queues its parity re-checks
    // (`nodesParity`) as `runFileOperation` too.
    const links = (await queued(t, "runFileOperation")).filter(
      (job) => (job.args[0] as { operation?: { kind?: string } }).operation?.kind === "projectMeaning",
    );
    expect(links).toHaveLength(0);
  }, 30_000); // the tree's first copy runs before the pass, which takes longer than the default five seconds

  test("a folder made private during a run is written private by the run's next pass", async () => {
    // One pass takes `MEANING_PASS_NOTE_CAP` notes, so these take two over one listing.
    const { t, workspaceId, cf } = await workspace({ notes: MEANING_PASS_NOTE_CAP + 10 });
    await copyTree(t, workspaceId);
    const setTo = async (base: "team" | "private") => {
      const done = await t.mutation(internal.functions.nodesAccess.setOperationTier, { workspaceId, path: "1-projects", base, kind: "folder" });
      expect(done).toMatchObject({ ok: true });
    };
    await setTo("team");
    const send = cf.fetchImpl;
    let hidden = false;
    vi.stubGlobal("fetch", async (input: URL | RequestInfo, init?: RequestInit) => {
      if (!hidden && String(input).includes("/ai/run/")) {
        hidden = true;
        await setTo("private");
      }
      return await send(input, init);
    });
    expect(await pass(t, workspaceId, 5)).toMatchObject({ ready: true, embedded: MEANING_PASS_NOTE_CAP + 12 });
    const tiers = cf.upserted.filter((vector) => vector.metadata.path.startsWith("1-projects/")).map((vector) => vector.metadata.tier);
    expect(tiers.filter((tier) => tier === "team")).toHaveLength(MEANING_PASS_NOTE_CAP);
    expect(tiers.filter((tier) => tier === "private")).toHaveLength(10);
  }, 60_000);

  test("a note that cannot be read ends the chain, and the notes that can are in", async () => {
    const { t, workspaceId } = await workspace({ notes: 3 });
    await copyTree(t, workspaceId);
    // Its row stays, so every listing names it.
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: URL | RequestInfo, init?: RequestInit) => {
      const answer = await send(input, init);
      const text = (init?.method ?? "GET") === "GET" ? await answer.clone().text() : "";
      return text.startsWith("# Note 1\n") ? new Response("", { status: 404 }) : answer;
    });
    expect(await pass(t, workspaceId, 5)).toMatchObject({ moved: true, ready: false, embedded: 4, notesPending: 1 });
    const links = (await queued(t, "runFileOperation")).filter((job) => (job.args[0] as { operation?: { kind?: string } }).operation?.kind === "projectMeaning");
    expect(links).toHaveLength(0);
  }, 30_000);

  test("a row turned off is handed nothing, and no bucket is opened", async () => {
    const { t, workspaceId, bucket } = await workspace({ enabled: false, status: "releasing" });
    // Without a binding, opening the bucket would throw: the order is the guard.
    await t.run(async (ctx) => {
      for (const binding of await ctx.db.query("storageBindings").collect()) await ctx.db.delete(binding._id);
    });
    const result = await pass(t, workspaceId, 5);
    expect(result).toMatchObject({ kind: "meaningProjected", moved: false, embedded: 0 });
    expect(bucket.requests).toHaveLength(0);
  });

  test("with no credential the row says so, and nothing is opened", async () => {
    const { t, workspaceId, bucket } = await workspace({ secrets: false });
    await pass(t, workspaceId, 5);
    const after = await row(t, workspaceId);
    expect(after?.status).toBe("failed");
    expect(after?.errorCode).toBe("NOT_CONFIGURED");
    expect(bucket.requests).toHaveLength(0);
  });

  test("a blip is retried later and the row keeps waiting; a refusal lands on the row", async () => {
    const blip = await workspace();
    await copyTree(blip.t, blip.workspaceId);
    blip.cf.fail = 503;
    await pass(blip.t, blip.workspaceId, 5);
    expect((await row(blip.t, blip.workspaceId))?.status).toBe("backfilling");
    // Only the pass's own retry: keying the fixture leaves later jobs of its own.
    const retries = (await queued(blip.t, "runFileOperation")).filter(
      (job) => (job.args[0] as { operation?: { kind?: string } }).operation?.kind === "projectMeaning",
    );
    expect(retries).toHaveLength(1);

    const refused = await workspace();
    await copyTree(refused.t, refused.workspaceId);
    refused.cf.fail = 403;
    await pass(refused.t, refused.workspaceId, 5);
    const after = await row(refused.t, refused.workspaceId);
    expect(after?.status).toBe("failed");
    expect(after?.errorCode).toBe("UNAUTHORIZED");
    expect(after?.error).not.toContain(FAKE_D1.apiToken);
  });

  test("a ready index catching up stays ready", async () => {
    const { t, workspaceId } = await workspace({ status: "ready" });
    await t.mutation(internal.functions.meaningSearch.recordProgress, {
      workspaceId,
      notesIndexed: 3,
      notesPending: 2,
      ready: false,
    });
    const after = await row(t, workspaceId);
    expect(after?.status).toBe("ready");
    expect(after?.notesPending).toBe(2);
  });

  test("provisioning schedules the first pass", async () => {
    const { t, workspaceId, cf } = await workspace({ status: "provisioning" });
    void cf;
    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("meaningIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
      await ctx.db.patch(existing!._id, { indexName: undefined });
    });
    await t.action(internal.functions.meaningProvision.provisionMeaningIndex, { workspaceId });
    expect((await row(t, workspaceId))?.status).toBe("backfilling");
    expect(await queued(t, "runFileOperation")).toHaveLength(1);
  });
});

describe("the sweep", () => {
  test("the daily pass waits for an imminent activity pass without recording progress", async () => {
    const { t, workspaceId } = await workspace({ status: "ready" });
    const id = (await row(t, workspaceId))!._id;
    const now = Date.now();
    const due = now - MEANING_REFRESH_MS - 1000;
    await t.run(ctx => ctx.db.patch(id, { updatedAt: due }));
    await t.mutation(internal.functions.files.markWorkspaceActivity, { workspaceId, at: now });
    expect((await t.mutation(internal.functions.meaningSearch.sweep, {})).started).toBe(0);
    expect(await queued(t, "runFileOperation")).toHaveLength(1);
    expect((await row(t, workspaceId))?.updatedAt).toBe(due);
    // Lost work must still be recovered, even with continuous edits.
    for (const fields of [
      { updatedAt: due, freshenAt: now },
      { updatedAt: due, freshenAt: now + 2 * MEANING_FRESHEN_MS },
      { updatedAt: due - 15 * 60_000, freshenAt: now + MEANING_FRESHEN_MS },
      { updatedAt: due, status: "backfilling" as const, freshenAt: now + MEANING_FRESHEN_MS },
    ]) {
      await t.run(ctx => ctx.db.patch(id, fields));
      expect((await t.mutation(internal.functions.meaningSearch.sweep, {})).started).toBe(1);
    }
  });

  test("a full page already queued for activity does not hide the next due workspace", async () => {
    const { t, workspaceId } = await workspace({ status: "ready" });
    const id = (await row(t, workspaceId))!._id;
    await t.run(async ctx => {
      const now = Date.now();
      const due = now - MEANING_REFRESH_MS - 1000;
      const source = (await ctx.db.get(workspaceId))!;
      for (let i = 0; i < 50; i++) {
        const other = await ctx.db.insert("workspaces", {
          displayName: "Queued", slug: "queued-" + i, createdAt: now, updatedAt: now,
          createdBy: source.createdBy, kind: "shared", structureTemplate: "para",
        });
        await ctx.db.insert("meaningIndexes", {
          workspaceId: other, enabled: true, enabledAt: 1, status: "ready", createdAt: 1,
          updatedAt: due - 1, freshenAt: now + MEANING_FRESHEN_MS,
        });
      }
      await ctx.db.patch(id, { updatedAt: due });
    });
    expect((await t.mutation(internal.functions.meaningSearch.sweep, {})).started).toBe(1);
    expect((await queued(t, "runFileOperation")).map(job => (job.args[0] as { workspaceId: string }).workspaceId)).toEqual([workspaceId]);
  });

  test("a refused schedule leaves no false activity marker", async () => {
    const { t, workspaceId } = await workspace({ status: "ready" });
    await t.run(async ctx => {
      const scheduler = { ...ctx.scheduler, runAfter: async () => { throw new Error("unavailable"); } };
      expect(await freshenMeaningAfterActivity({ ...ctx, scheduler }, workspaceId)).toBe(false);
    });
    expect((await row(t, workspaceId))?.freshenAt).toBeUndefined();
  });

  test("the sweep restarts what stopped, and only that", async () => {
    const t = setupTest();
    deployments.push(t);
    const long = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const rows: Array<Partial<Doc<"meaningIndexes">> & { slug: string }> = [
      { slug: "stalled", status: "backfilling", updatedAt: long },
      { slug: "fresh", status: "backfilling", updatedAt: Date.now() },
      { slug: "due-refresh", status: "ready", updatedAt: long },
      { slug: "switched-off", status: "backfilling", updatedAt: long, enabled: false },
      { slug: "waits", status: "failed", errorCode: "UNAVAILABLE", updatedAt: long },
      // Waiting cannot fix a refusal; somebody changing the credential can,
      // so it is tried again after hours rather than every sweep.
      { slug: "refused", status: "failed", errorCode: "UNAUTHORIZED", updatedAt: Date.now() - 60 * 60 * 1000 },
      { slug: "refused-long-ago", status: "failed", errorCode: "UNAUTHORIZED", updatedAt: long },
    ];
    for (const spec of rows) {
      const owner = await createUser(t, `${spec.slug}@example.invalid`);
      const workspaceId = await createWorkspace(t, owner, spec.slug);
      await t.run(async (ctx) => {
        await ctx.db.insert("meaningIndexes", {
          workspaceId,
          enabled: spec.enabled ?? true,
          enabledAt: 1,
          status: spec.status!,
          indexName: `context-meaning-${workspaceId}`,
          ...(spec.errorCode ? { errorCode: spec.errorCode } : {}),
          createdAt: 1,
          updatedAt: spec.updatedAt!,
        });
      });
    }
    const { started } = await t.mutation(internal.functions.meaningSearch.sweep, {});
    expect(started).toBe(4);
    expect(await queued(t, "runFileOperation")).toHaveLength(2);
    expect(await queued(t, "provisionMeaningIndex")).toHaveLength(2);
    // Touched, so the next sweep does not start a second chain.
    expect((await t.mutation(internal.functions.meaningSearch.sweep, {})).started).toBe(0);
  });
});

describe("activity freshens a ready index", () => {
  /*
   * Typing in the app, Obsidian and console moves embed nothing at the time,
   * and used to reach search by meaning on the daily refresh. Activity now
   * schedules a catch-up five minutes out, one per burst.
   *
   * Sabotage: `markWorkspaceActivityHandler` not calling
   * `freshenMeaningAfterActivity` fails the first; dropping the `freshenAt`
   * check fails "one per burst".
   */
  test("a change in a ready workspace schedules one catch-up, a burst still one", async () => {
    const { t, workspaceId } = await workspace({ status: "ready" });
    await t.mutation(internal.functions.files.markWorkspaceActivity, { workspaceId, at: Date.now() - 1000 });
    expect(await queued(t, "runFileOperation")).toHaveLength(1);
    expect((await row(t, workspaceId))?.freshenAt).toBeGreaterThan(Date.now());
    await t.mutation(internal.functions.files.markWorkspaceActivity, { workspaceId, at: Date.now() });
    expect(await queued(t, "runFileOperation")).toHaveLength(1);
  });

  test("a filling or switched-off index is left to its own chain", async () => {
    for (const options of [{ status: "backfilling" as const }, { status: "ready" as const, enabled: false }]) {
      const { t, workspaceId } = await workspace(options);
      await t.mutation(internal.functions.files.markWorkspaceActivity, { workspaceId, at: Date.now() });
      expect(await queued(t, "runFileOperation")).toHaveLength(0);
    }
  });
});

describe("a console search", () => {
  const search = (t: TestConvex, workspaceId: Id<"workspaces">, query: string) =>
    t.action(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "search", query },
    });

  test("a console search through the barrier merges what the index found", async () => {
    const { t, workspaceId, bucket, cf } = await workspace({ status: "ready", notes: 2 });
    bucket.seed("2-areas/garden.md", "# Garden\n\nTomatoes by the fence.\n");
    // Written before the copy, which is what the tree hears of: the census is the tree's names (`keyedCensus.test.ts`).
    await copyTree(t, workspaceId);
    await pass(t, workspaceId, 5);
    // The words half has its own index; the meaning pass no longer builds it.
    await t.action(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "maintainIndex" },
    });
    cf.matches = ["2-areas/garden.md"];
    const result = (await search(t, workspaceId, "hiring")) as {
      hits: { path: string; meaningOnly?: boolean }[];
    };
    expect(result.hits.filter((hit) => !hit.meaningOnly).length).toBeGreaterThan(0);
    expect(result.hits.find((hit) => hit.path === "2-areas/garden.md")?.meaningOnly).toBe(true);
  });

  test("a search with no credential searches words and leaves the row alone", async () => {
    const { t, workspaceId, cf } = await workspace({ status: "ready", notes: 2, secrets: false });
    await t.action(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private",
      operation: { kind: "maintainIndex" },
    }).catch(() => null);
    cf.matches = ["1-projects/note-0.md"];
    const result = (await search(t, workspaceId, "hiring")) as { hits: { meaningOnly?: boolean }[] };
    expect(result.hits.every((hit) => !hit.meaningOnly)).toBe(true);
    expect((await row(t, workspaceId))?.status).toBe("ready");
  });
});

test("only a confirmed search alarm with a stopped object copy replaces the activity job, never the stamp", async () => {
  for (const [home, stopped, scheduled] of [
    ["object", true, true], ["object", true, false], ["object", false, true], ["dual", true, true],
  ] as const) {
    const { t, workspaceId } = await workspace({ status: "ready" });
    await t.run(ctx => ctx.db.insert("workspaceObjectHomes", {
      workspaceId, home, since: 1, ...(stopped ? { treeCopyStoppedAt: 1 } : {}),
    }));
    const at = Date.now();
    await t.mutation(internal.functions.files.markWorkspaceActivity, { workspaceId, at, searchScheduled: scheduled });
    expect(await queued(t, "runFileOperation")).toHaveLength(home === "object" && stopped && scheduled ? 0 : 1);
    expect(await t.run(ctx => ctx.db.query("workspaceActivity").first())).toMatchObject({ workspaceId, activityAt: at });
  }
});
