import { describe, expect, test, vi } from "vitest";
import { MEANING_STATE_KEY } from "../../mcp/src/search/meaning/catchup.js";
import { MEANING_CENSUS_MS, projectMeaningIndex } from "../functions/lib/fileOps/meaningProjection";
import type { FileStore } from "../functions/lib/fileOps";
import type { PrivacyState } from "../functions/lib/fileOps/privacyState";
import { memoryStore, type MemoryStore } from "./storeStub.helpers";
import { seedNotes } from "./meaningProgress.helpers";

const DIMENSIONS = 1024;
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
    return { pass, listings, tiers, again, writes, store, link };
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

  test.each([0, 3])("a late vector write is recovered even after %i further conflicts", async clashes => {
    const expectRepair = clashes === 3;
    const store = memoryStore({ conditional: true });
    store.seed("note.md", "# Before");
    let value = 0;
    const client = {
      upsert: async (vectors: unknown[]) => {
        value = (vectors[0] as { values: number[] }).values[0]!;
        return vectors.length;
      },
      deleteByIds: async (ids: string[]) => ids.length,
      existingIds: async () => new Set<string>(),
      getByIds: async () => [],
    };
    const runNew = () => projectMeaningIndex(store, {
      client, generation: "g1", embed: async texts => texts.map(() => new Array(DIMENSIONS).fill(2)),
    });
    const delayed = await projectMeaningIndex(store, {
      client, generation: "g1", embed: async texts => {
        store.seed("note.md", "# After");
        await runNew();
        const put = store.put.bind(store);
        vi.spyOn(store, "put").mockImplementation(async (key, bytes, options) => {
          if (key === MEANING_STATE_KEY && options?.onlyIf?.etagMatches && clashes-- > 0) return null;
          return put(key, bytes, options);
        });
        return texts.map(() => new Array(DIMENSIONS).fill(1));
      },
    });
    expect(value).toBe(1);
    expect(delayed.failure).toBe("STORE_FAILED");
    const repairs = () => Object.keys(store.snapshot()).filter(key => key.startsWith(MEANING_STATE_KEY + ".retry/"));
    expect(repairs()).toHaveLength(expectRepair ? 1 : 0);
    expect((await runNew()).ready).toBe(true);
    expect(value).toBe(2);
    expect(repairs()).toHaveLength(0);
  });
  test("a replacement generation clears obsolete repairs without replaying their paths", async () => {
    const store = memoryStore({ conditional: true });
    const { link } = await run(() => 0, plain, undefined, store);
    const key = MEANING_STATE_KEY + ".retry/" + crypto.randomUUID();
    const state = JSON.parse(store.snapshot()[MEANING_STATE_KEY]);
    store.seed(key, JSON.stringify({ ...state, generation: "obsolete", notes: { "old.md": "v1" } }));
    expect(await link()).toMatchObject({ ready: true, embedded: 0 });
    expect(store.snapshot()[key]).toBeUndefined();
    expect(store.snapshot()[MEANING_STATE_KEY]).not.toContain("old.md");
  });


  test("a concurrent replacement wins over this run's progress", async () => {
    let calls = 0;
    const store = memoryStore({ conditional: true });
    const { pass, link } = await run(() => 0, async texts => {
      if (++calls === 6) store.seed(MEANING_STATE_KEY, "replacement");
      return plain(texts);
    }, undefined, store);
    expect(store.snapshot()[MEANING_STATE_KEY]).toBe("replacement");
    expect(pass).toMatchObject({ failure: "STORE_FAILED", ready: false });
    expect((await link()).ready).toBe(true);
    expect(Object.keys(store.snapshot()).some(key => key.startsWith(MEANING_STATE_KEY + ".retry/"))).toBe(false);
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
