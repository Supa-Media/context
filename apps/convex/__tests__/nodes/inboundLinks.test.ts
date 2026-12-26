/**
 * The links to files an AI client moved, over random runs of moves with the queued passes landing at any point between
 * them (`fileOps/references.ts`, `inbound`; SUPA-346). Hand-picked orders kept hiding one more way to send a link to the
 * wrong note, so the rule itself is checked. Every link remembers the note it was written for, and:
 *
 *  - a pass changes a link only when the note it was written for is the one that moved, whatever has moved since;
 *  - at the end, every link in a note that never moved opens its note;
 *  - at the end, a link in any note whose first text would open its note still opens it, with no forwarding: nothing
 *    that would have worked untouched is broken.
 *
 * Sabotage, each failing here or in `linkRepair.test.ts`: drop the queue's paths or either end of the ledger's from `movedNotes`; keep a followed relative link relative; drop a
 * file at an old name from the notes an `inbound` pass visits, in `visibleNoteKeys` or `linkCandidates`; write
 * `sub/a.md` for `./sub/a.md` (the app's moves); ask the lookup for the old names alone, or drop a file at an old name
 * from what it reads (`lookedUp`).
 */

import { describe, expect, test } from "vitest";
import { dirOf, indexByName, looseName, parseLinks, relativePath, resolveLink, type Link } from "@context/shared/src/links";
import { forwardPath, readForwarding, recordForwarding } from "../../../mcp/src/forwarding.js";
import { rewriteReferences } from "../../functions/lib/fileOps/references";
import { objectMoveLinks } from "../../functions/lib/nodes/objectFacts";
import { loadPrivacyState } from "../../functions/lib/fileOps/privacyState";
import type { FileStore } from "../../functions/lib/fileOps/store";
import { PRIVACY_KEY } from "../../functions/lib/privacy";
import { renderPrivacyManifest } from "../seededRules.helpers";
import { memoryStore, type MemoryStore } from "../storeStub.helpers";
import { OWNER } from "./moveFixture.helpers";

const FOLDERS = ["2-areas", "2-areas/sub", "3-resources"];
const NOTES = [...FOLDERS.map((folder) => `${folder}/about.md`), "2-areas/x.md", "2-areas/y.md", "2-areas/sub/s.md", "3-resources/z.md"];

/** The tree's link facts over what `store` holds, so a pass reads only the notes they name, as in production. */
function attachLinkFacts(store: MemoryStore, lookup = false) {
  const notes = async () => await Promise.all(noteKeys(store).map(async (key) => ({ key, links: parseLinks(await (await store.get(key))!.text()) })));
  const { treeListing } = store as unknown as { treeListing: object };
  const facts = {
    ...treeListing,
    links: async ({ sources, names }: { sources: string[]; names: string[] }) => ({
      pointing: (await notes())
        .filter(({ key, links }) =>
          links.some((link) => {
            const path = resolveLink(link, key);
            return (path !== null && sources.includes(path)) || names.includes(link.target.replace(/\.md$/, ""));
          }),
        )
        .map(({ key }) => key),
      unparsed: [],
    }),
    linking: async (paths: string[]) => paths.filter((path) => store.objects.has(path)),
    // The workspace object's lookup (`moveLinks.js`), and no list of every file to fall back on.
    ...(!lookup ? {} : {
      list: async () => { throw new Error("the whole file list was asked for"); },
      moveLinks: async (ask: { sources: string[]; names: string[]; shared: string[] }) => {
        const wanted = new Set(ask.shared.map(looseName));
        const shared = noteKeys(store).filter((key) => wanted.has(looseName(key.slice(key.lastIndexOf("/") + 1, -3))));
        return { ...(await facts.links(ask)), shared, areas: [] };
      },
    }),
  };
  Object.defineProperty(store, "treeListing", { configurable: true, value: facts });
}
const noteKeys = (store: MemoryStore) =>
  [...store.objects.keys()].filter((key) => FOLDERS.some((folder) => key.startsWith(`${folder}/`)) && key.endsWith(".md"));

/** A small seeded generator, so a failing run is the same run again. */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  return { chance: (odds: number) => next() < odds, pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]! };
}

interface Move {
  pairs: { from: string; to: string }[];
  /** The notes it moved, by number. */
  notes: Set<number>;
  forward: { from: string; to: string; kind: "note" | "folder" };
}

async function run(seed: number) {
  const { chance, pick } = random(seed);
  const store = memoryStore() as MemoryStore & FileStore;
  store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  if (seed % 2 === 0) attachLinkFacts(store, seed % 4 === 0);
  // The gateway records a move's forwarding behind its answer, so a pass can run first.
  const lateLedger = seed % 3 === 0;
  const at = [...NOTES]; // where each note is now, by its number
  const moved = new Set<number>();
  NOTES.forEach((from, note) => {
    let text = "";
    NOTES.forEach((to, target) => {
      if (target === note) return;
      const relative = relativePath(dirOf(from), to);
      text += `[${target}](${relative.startsWith(".") ? relative : `./${relative}`}) [${target}](${to})`;
      if (!to.endsWith("about.md")) text += ` [${target}](${to.slice(to.lastIndexOf("/") + 1)})`;
      text += "\n";
    });
    store.seed(from, text);
  });

  // Each line of a note holds one target's links, in the order written.
  const targets = NOTES.map((_, note) =>
    NOTES.flatMap((to, target) => (target === note ? [] : Array<number>(to.endsWith("about.md") ? 2 : 3).fill(target))),
  );
  const linksIn = async (note: number) => {
    const links = parseLinks(await (await store.get(at[note]!))!.text());
    expect(links).toHaveLength(targets[note]!.length);
    return links;
  };
  const first = await Promise.all(at.map((_, note) => linksIn(note)));
  const steps: string[] = [];
  const wrong: string[] = [];

  const queue: Move[] = [];
  const pass = async () => {
    const entry = queue.shift();
    if (entry === undefined) return;
    const before = await Promise.all(at.map((_, note) => linksIn(note)));
    const renames = new Map(entry.pairs.map((pair) => [pair.from, pair.to]));
    const done = await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames, inbound: { queued: queue.flatMap(({ pairs }) => pairs.flatMap(({ from, to }) => [from, to])) } });
    expect(done).toMatchObject({ capped: false, failed: [] });
    if (lateLedger) await recordForwarding(store, [entry.forward]);
    for (const note of at.keys()) {
      const after = await linksIn(note);
      targets[note]!.forEach((target, index) => {
        const [was, now] = [before[note]![index]!.target, after[index]!.target];
        if (was !== now && !entry.notes.has(target)) wrong.push(`${seed}: ${at[note]}: ${was} became ${now}, meant ${at[target]} | ${steps.join("; ")}`);
      });
    }
  };
  for (let step = 0; step < 7; step += 1) {
    let forward: Move["forward"];
    if (chance(0.2)) {
      const from = at.some((path) => path.startsWith("2-areas/sub/")) ? "2-areas/sub" : "3-resources/sub";
      const to = from === "2-areas/sub" ? "3-resources/sub" : "2-areas/sub";
      if (!at.some((path) => path.startsWith(`${from}/`)) || at.some((path) => path.startsWith(`${to}/`))) continue;
      forward = { from, to, kind: "folder" };
    } else {
      const from = pick(at);
      const to = `${pick(FOLDERS)}/${chance(0.8) ? from.slice(from.lastIndexOf("/") + 1) : chance(0.5) ? "about.md" : `renamed ${step}# 5% (a).md`}`;
      if (at.includes(to)) continue;
      forward = { from, to, kind: "note" };
    }
    const notes = new Set<number>();
    const pairs = at.flatMap((path, note) => {
      if (path !== forward.from && !path.startsWith(`${forward.from}/`)) return [];
      const to = `${forward.to}${path.slice(forward.from.length)}`;
      moved.add(note);
      notes.add(note);
      at[note] = to;
      return [{ from: path, to }];
    });
    for (const { from, to } of pairs) {
      store.seed(to, await (await store.get(from))!.text());
      await store.delete(from);
    }
    if (!lateLedger) await recordForwarding(store, [forward]);
    queue.push({ pairs, notes, forward });
    steps.push(`${forward.from} -> ${forward.to}`);
    while (chance(0.4)) {
      await pass();
      steps.push("pass");
    }
  }
  while (queue.length > 0) await pass();

  const ledger = await readForwarding(store);
  const byName = indexByName(at);
  /** The number of the note a link opens, as a reader finds it: what is there, else where the ledger sends it. */
  const opens = (link: Link, from: string) => {
    const path = resolveLink(link, from, byName);
    if (path === null) return -1;
    return at.indexOf(at.includes(path) ? path : (forwardPath(ledger, path) ?? ""));
  };
  let followed = 0;
  for (const [note, path] of at.entries()) {
    const now = await linksIn(note);
    targets[note]!.forEach((target, index) => {
      const direct = (link: Link) => resolveLink(link, path, byName) === at[target];
      if (direct(first[note]![index]!) && !direct(now[index]!)) wrong.push(`${seed}: ${path}: ${first[note]![index]!.target} still opened ${at[target]}, but became ${now[index]!.target} | ${steps.join("; ")}`);
    });
    if (moved.has(note)) continue;
    const links = await linksIn(note);
    targets[note]!.forEach((target, index) => {
      if (opens(links[index]!, path) !== target) wrong.push(`${seed}: ${path}: ${links[index]!.target} at the end, meant ${at[target]} | ${steps.join("; ")}`);
      else if (moved.has(target)) followed += 1;
    });
  }
  return { followed, wrong };
}

test("no order of moves and passes sends a link to a note it was not written for", async () => {
  const wrong: string[] = [];
  let followed = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const done = await run(seed);
    wrong.push(...done.wrong);
    followed += done.followed;
  }
  expect(wrong.sort((a, b) => a.length - b.length).slice(0, 5)).toEqual([]);
  expect(followed).toBeGreaterThan(1_000);
}, 60_000);

test("a note back at its old name since its folder moved is still read, so its link follows what stayed behind", async () => {
  const store = memoryStore() as MemoryStore & FileStore;
  store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  store.seed("2-areas/sub/s.md", "[about](2-areas/sub/about.md)\n");
  store.seed("3-resources/sub/about.md", "About\n");
  attachLinkFacts(store);
  const renames = new Map(["s.md", "about.md"].map((name) => [`2-areas/sub/${name}`, `3-resources/sub/${name}`]));
  await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames, inbound: { queued: [] } });
  expect(await (await store.get("2-areas/sub/s.md"))!.text()).toBe("[about](3-resources/sub/about.md)\n");
});

describe("a pass that looks up what it needs", () => {
  const renames = new Map([["2-areas/sub/about.md", "3-resources/sub/about.md"]]);
  const found = { pointing: ["2-areas/x.md"], unparsed: [], shared: ["2-areas/about.md", "3-resources/sub/about.md"], areas: ["2-areas/y.md", "3-resources/about.md"] };
  async function looked(moveLinks: () => Promise<unknown>) {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed("2-areas/x.md", "[a](2-areas/sub/about.md)\n");
    for (const path of ["2-areas/y.md", "3-resources/about.md"]) store.seed(path, "---\narea: 2-areas/sub\n---\n");
    const { treeListing } = store as unknown as { treeListing: object };
    const asked: unknown[] = [];
    const listed: unknown[] = [];
    Object.defineProperty(store, "treeListing", {
      configurable: true,
      value: {
        ...treeListing,
        list: async (options: unknown) => (listed.push(options), await (treeListing as FileStore).list(options as never)),
        linking: async () => [],
        moveLinks: async (ask: unknown) => (asked.push(ask), await moveLinks()),
      },
    });
    const rewrite = async (more = {}) => await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames, ...more });
    return { store, asked, listed, rewrite, text: async (key: string) => await (await store.get(key))!.text() };
  }

  test("asks for the folder that moved, and follows a front note's area line, without the file list", async () => {
    const f = await looked(async () => found);
    expect(await f.rewrite()).toMatchObject({ notes: 2, capped: false, failed: [] });
    expect(f.asked).toEqual([{ sources: ["2-areas/sub/about.md"], names: ["about"], shared: ["about"], folders: ["2-areas/sub"] }]);
    expect(f.listed).toEqual([]);
    expect(await f.text("2-areas/x.md")).toBe("[a](3-resources/sub/about.md)\n");
    expect(await f.text("3-resources/about.md")).toContain("area: 3-resources/sub\n");
    // Not a front note: no pass has followed its line.
    expect(await f.text("2-areas/y.md")).toContain("area: 2-areas/sub\n");
  });

  test("takes only the notes an earlier pass left", async () => {
    const f = await looked(async () => found);
    expect(await f.rewrite({ only: ["3-resources/about.md"] })).toMatchObject({ notes: 1 });
    expect(await f.text("2-areas/x.md")).toBe("[a](2-areas/sub/about.md)\n");
  });

  test.each([["is not sure", async () => null], ["fails", async () => { throw new Error("away"); }]])("lists where the lookup %s", async (_, moveLinks) => {
    const f = await looked(moveLinks);
    expect(await f.rewrite()).toMatchObject({ capped: false });
    expect(f.listed.length).toBeGreaterThan(0);
    expect(await f.text("2-areas/x.md")).toBe("[a](3-resources/sub/about.md)\n");
  });

  test("an answer that is not one is no answer", async () => {
    const ask = { sources: [], names: [], shared: [], folders: [] };
    const answers = async (answer: Record<string, unknown>) => await objectMoveLinks(async () => answer, ask);
    expect(await answers({ served: true, links: found })).toEqual(found);
    expect(await answers({ served: false })).toBeNull();
    expect(await answers({ served: true, links: null })).toBeNull();
    expect(await answers({ served: true, links: { ...found, areas: undefined } })).toBeNull();
    expect(await objectMoveLinks(null, ask)).toBeNull();
  });
});

describe("a relative link", () => {
  const F = "2-areas/f";
  const G = "2-areas/g";
  const text = async (store: MemoryStore, key: string) => await (await store.get(key))!.text();
  type Pair = { from: string; to: string };
  /** The passes for `moves`, oldest first, over a store that already shows the last of them. */
  async function passes(store: MemoryStore & FileStore, moves: Pair[][]) {
    for (const [at, pairs] of moves.entries()) {
      const queued = moves.slice(at).flat().flatMap(({ from, to }) => [from, to]);
      await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames: new Map(pairs.map(({ from, to }) => [from, to])), inbound: { queued } });
    }
  }
  const folder = (from: string, to: string): Pair[] => ["s.md", "about.md"].map((name) => ({ from: `${from}/${name}`, to: `${to}/${name}` }));

  test.each([true, false])("between the notes of a folder moved there and back keeps its text (forwarding recorded: %s)", async (recorded) => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/s.md`, "[about](./about.md) [[./about]]\n");
    store.seed(`${F}/about.md`, "own\n");
    if (recorded) for (const [from, to] of [[F, G], [G, F]] as const) await recordForwarding(store, [{ from, to, kind: "folder" }]);
    await passes(store, [folder(F, G), folder(G, F)]);
    expect(await text(store, `${F}/s.md`)).toBe("[about](./about.md) [[./about]]\n");
  });

  test("between two notes moved out and back one by one keeps its text, though no forwarding is recorded yet", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[y](./y.md)\n");
    store.seed(`${F}/y.md`, "[x](./x.md)\n");
    const one = (name: string, from: string, to: string) => [{ from: `${from}/${name}.md`, to: `${to}/${name}.md` }];
    await passes(store, [one("x", F, G), one("y", F, G), one("x", G, F), one("y", G, F)]);
    expect(await text(store, `${F}/x.md`)).toBe("[y](./y.md)\n");
    expect(await text(store, `${F}/y.md`)).toBe("[x](./x.md)\n");
  });

  test("in a note that came back since the entry was taken keeps its text: forwarding still names the place it left", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/y.md`, "[x](./x.md)\n");
    await recordForwarding(store, [{ from: `${F}/y.md`, to: `${G}/y.md`, kind: "note" }]);
    await passes(store, [[{ from: `${F}/x.md`, to: `${G}/x.md` }]]);
    expect(await text(store, `${F}/y.md`)).toBe("[x](./x.md)\n");
  });

  test("in a note that never moved follows as a path from the root, so it still opens its note when that one moves next", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[y](./y.md#part) [[./y|why]]\n");
    store.seed("3-resources/y.md", "y\n");
    await passes(store, [[{ from: `${F}/y.md`, to: "3-resources/y.md" }]]);
    const followed = "[y](3-resources/y.md#part) [[3-resources/y|why]]\n";
    expect(await text(store, `${F}/x.md`)).toBe(followed);
    store.seed("3-resources/x.md", followed);
    await store.delete(`${F}/x.md`);
    await passes(store, [[{ from: `${F}/x.md`, to: "3-resources/x.md" }]]);
    expect(await text(store, "3-resources/x.md")).toBe(followed);
  });

  test("to a note moved to the root is left as written: a bare name there could mean another note", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[y](./y.md)\n");
    store.seed("y.md", "y\n");
    await passes(store, [[{ from: `${F}/y.md`, to: "y.md" }]]);
    expect(await text(store, `${F}/x.md`)).toBe("[y](./y.md)\n");
  });

  // Sabotage, each confirmed to fail: leave `%`, `#` or `\s` out of `encodeTarget`; drop `readsBackAs` from `rewriteLinks`.
  test.each([
    ["3-resources/C# notes.md", "[y](3-resources/C%23%20notes.md) [y](3-resources/C%23%20notes.md#part) [[./y]] [[./y#part|why]]"],
    ["3-resources/50% off.md", "[y](3-resources/50%25%20off.md) [y](3-resources/50%25%20off.md#part) [[3-resources/50% off]] [[3-resources/50% off#part|why]]"],
    ["3-resources/a%20b.md", "[y](3-resources/a%2520b.md) [y](3-resources/a%2520b.md#part) [[3-resources/a%20b]] [[3-resources/a%20b#part|why]]"],
    ["3-resources/a]b.md", "[y](3-resources/a]b.md) [y](3-resources/a]b.md#part) [[./y]] [[./y#part|why]]"],
    ["3-resources/a|b.md", "[y](3-resources/a|b.md) [y](3-resources/a|b.md#part) [[./y]] [[./y#part|why]]"],
    ["3-resources/v1.2.md", "[y](3-resources/v1.2.md) [y](3-resources/v1.2.md#part) [[./y]] [[./y#part|why]]"],
    ["3-resources/9.41\u202fAM\u00a0b.md", "[y](3-resources/9.41%E2%80%AFAM%C2%A0b.md) [y](3-resources/9.41%E2%80%AFAM%C2%A0b.md#part) [[3-resources/9.41\u202fAM\u00a0b]] [[3-resources/9.41\u202fAM\u00a0b#part|why]]"],
    ["Q1: plans/y.md", "[y](./y.md) [y](./y.md#part) [[./y]] [[./y#part|why]]"],
  ])("to a note moved to %s opens it, or keeps its text", async (to, expected) => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[y](./y.md) [y](./y.md#part) [[./y]] [[./y#part|why]]");
    store.seed(to, "y\n");
    await recordForwarding(store, [{ from: `${F}/y.md`, to, kind: "note" }]);
    await passes(store, [[{ from: `${F}/y.md`, to }]]);
    const now = await text(store, `${F}/x.md`);
    expect(now).toBe(expected);
    const ledger = await readForwarding(store);
    for (const link of parseLinks(now)) {
      const path = resolveLink(link, `${F}/x.md`)!;
      expect(path === to ? to : forwardPath(ledger, path)).toBe(to);
    }
  });

  // Sabotage, confirmed to fail: judge the bare name against the destination alone, or write no path in its place.
  test.each([true, false])("by bare name says the path when the note takes a name another note has (in a note that moved: %s)", async (hasMoved) => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[[foo]] [[foo#part|why]] [f](foo.md) [f](foo.md#part)");
    store.seed(`${F}/about.md`, "another\n");
    store.seed("3-resources/foo/about.md", "foo\n");
    if (hasMoved) await recordForwarding(store, [{ from: `${G}/x.md`, to: `${F}/x.md`, kind: "note" }]);
    await passes(store, [[{ from: "3-resources/foo.md", to: "3-resources/foo/about.md" }]]);
    const now = await text(store, `${F}/x.md`);
    expect(now).toBe("[[3-resources/foo/about]] [[3-resources/foo/about#part|why]] [f](3-resources/foo/about.md) [f](3-resources/foo/about.md#part)");
    const names = indexByName([`${F}/x.md`, `${F}/about.md`, "3-resources/foo/about.md"]);
    for (const link of parseLinks(now)) expect(resolveLink(link, `${F}/x.md`, names)).toBe("3-resources/foo/about.md");
  });

  test("by bare name stays a bare name when no other note has the new one", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[[foo]] [f](foo.md#part)");
    store.seed("3-resources/bar.md", "foo\n");
    await passes(store, [[{ from: "3-resources/foo.md", to: "3-resources/bar.md" }]]);
    expect(await text(store, `${F}/x.md`)).toBe("[[bar]] [f](bar.md#part)");
  });

  test("already encoded is encoded once, however often its note moves", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[y](./C%23%2050%25.md)");
    const at = (folder: string) => `${folder}/C# 50%.md`;
    store.seed(at("2-areas"), "y\n");
    await passes(store, [[{ from: at(F), to: at(G) }], [{ from: at(G), to: at("3-resources") }], [{ from: at("3-resources"), to: at("2-areas") }]]);
    expect(await text(store, `${F}/x.md`)).toBe("[y](2-areas/C%23%2050%25.md)");
  });

  test("is left as written while there are more queued moves than a pass is told of", async () => {
    const store = memoryStore() as MemoryStore & FileStore;
    store.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
    store.seed(`${F}/x.md`, "[y](./y.md) [y](2-areas/f/y.md)\n");
    store.seed(`${G}/y.md`, "y\n");
    await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames: new Map([[`${F}/y.md`, `${G}/y.md`]]), inbound: { queued: null } });
    expect(await text(store, `${F}/x.md`)).toBe("[y](./y.md) [y](2-areas/g/y.md)\n");
  });
});
