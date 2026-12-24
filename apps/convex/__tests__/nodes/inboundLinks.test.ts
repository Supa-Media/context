/**
 * The links to files an AI client moved, over random runs of moves with the queued passes landing at any point between
 * them (`fileOps/references.ts`, `inbound`; SUPA-346). Hand-picked orders kept hiding one more way to send a link to the
 * wrong note, so the rule itself is checked. Every link remembers the note it was written for, and:
 *
 *  - a pass changes a link only when the note it was written for is the one that moved, whatever has moved since;
 *  - at the end, every link in a note that never moved opens its note.
 *
 * Not promised: a moved note's own relative links follow it. They keep their text, as before SUPA-346.
 *
 * Sabotage, each failing here: read a moved note from its old place in an `inbound` pass; let `movedLinks` allow every
 * relative link; drop a file at an old name from the notes an `inbound`
 * pass visits, in `visibleNoteKeys` or `linkCandidates`; write `sub/a.md` for `./sub/a.md`.
 */

import { expect, test } from "vitest";
import { dirOf, indexByName, parseLinks, relativePath, resolveLink, type Link } from "@context/shared/src/links";
import { forwardPath, readForwarding, recordForwarding } from "../../../mcp/src/forwarding.js";
import { rewriteReferences } from "../../functions/lib/fileOps/references";
import { loadPrivacyState } from "../../functions/lib/fileOps/privacyState";
import type { FileStore } from "../../functions/lib/fileOps/store";
import { PRIVACY_KEY } from "../../functions/lib/privacy";
import { renderPrivacyManifest } from "../seededRules.helpers";
import { memoryStore, type MemoryStore } from "../storeStub.helpers";
import { OWNER } from "./moveFixture.helpers";

const FOLDERS = ["2-areas", "2-areas/sub", "3-resources"];
const NOTES = [...FOLDERS.map((folder) => `${folder}/about.md`), "2-areas/x.md", "2-areas/y.md", "2-areas/sub/s.md", "3-resources/z.md"];

/** The tree's link facts over what `store` holds, so a pass reads only the notes they name, as in production. */
function attachLinkFacts(store: MemoryStore) {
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
  if (seed % 2 === 0) attachLinkFacts(store);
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
  const steps: string[] = [];
  const wrong: string[] = [];

  const queue: Move[] = [];
  const pass = async () => {
    const entry = queue.shift();
    if (entry === undefined) return;
    const before = await Promise.all(at.map((_, note) => linksIn(note)));
    const renames = new Map(entry.pairs.map((pair) => [pair.from, pair.to]));
    const done = await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames, inbound: true });
    expect(done).toMatchObject({ capped: false, failed: [] });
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
      const to = `${pick(FOLDERS)}/${chance(0.8) ? from.slice(from.lastIndexOf("/") + 1) : `renamed-${step}.md`}`;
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
    await recordForwarding(store, [forward]);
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
  await rewriteReferences(store, { clearance: OWNER, state: await loadPrivacyState(store), renames, inbound: true });
  expect(await (await store.get("2-areas/sub/s.md"))!.text()).toBe("[about](3-resources/sub/about.md)\n");
});
