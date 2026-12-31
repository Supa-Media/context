/**
 * What the control plane does with each answer the workspace object can give while it follows moved links
 * (`lib/nodes/movedLinks.ts`, `lib/nodes/movedNames.ts`, SUPA-378), against an object that answers as each test says.
 * The real object refuses what these rules would get wrong, so a test over both (`movedLinks.test.ts`) passes without
 * them. Each rule here was taken out once, and its test failed.
 */

import { describe, expect, test } from "vitest";
import { type LinksInObject, type MoveRow, repairMovedLinks } from "../../functions/lib/nodes/movedLinks";
import { pairsNow, saveNames } from "../../functions/lib/nodes/movedNames";
import type { PrivacyState } from "../../functions/lib/fileOps/privacyState";
import { NO_NAMES } from "../../functions/lib/clearance";
import { rewriteLinks } from "@context/shared/src/linkRewrite";
import { indexByName } from "@context/shared/src/links";

type Fields = { skip?: string[]; since?: number; of?: string[]; [name: string]: unknown };
type Note = { key: string; path: string; etag: string; rev: number; record: { saved: number; flag: number; links: [string, unknown][] }; text: string };

const RULES: PrivacyState = { rules: ["a", "b", "c", "d", "e", "p"].map((prefix) => ({ prefix, vis: "team" as const })), overrides: new Map(), text: null, etag: null, invalid: false };
const row = (seq: number, from: string, to: string | null, vis: string | null = "team", rv?: number, visMap?: Record<string, string>): MoveRow => ({ seq, from, to, lost: false, vis, rv: rv ?? null, visMap: visMap ?? null });
const note = (path: string, text: string, more: Partial<Note> = {}): Note => ({ key: `notes/${path.replace(/\W/g, "-")}.md`, path, etag: "e1", rev: 0, record: { saved: 0, flag: 0, links: [] }, text, ...more });
/** `x.md` went from `a` to `b`, and its link means the note it left behind. */
const MOVED = [row(1, "a/x.md", "b/x.md")];
const X = note("b/x.md", "[y](./y.md)");

/** An object holding `notes`, each done with once it is saved or settled, that answers a save and a settle as told. */
function object(notes: Note[], { rows = MOVED, page = 50, save, settle, live = () => true, waiting, rulesVersion, ruleVis }: {
  rows?: MoveRow[]; page?: number; save?: (nth: number) => Record<string, unknown> | null; settle?: () => string[]; live?: (path: string) => boolean; waiting?: (nth: number) => unknown; rulesVersion?: number | null; ruleVis?: { kind: string; path: string; rv: number; vis: string; active?: number }[];
} = {}) {
  const left = new Map(notes.map((each) => [each.key, each]));
  const calls = { waiting: 0, saved: [] as Fields[], settled: [] as { key: string; record: Note["record"] }[] };
  const links = {
    async waiting({ skip = [], of }: Fields) {
      calls.waiting += 1;
      if (calls.waiting > 20) throw new Error("the repair never stops asking");
      const said = waiting?.(calls.waiting);
      if (said !== undefined) return said;
      const found = [...left.values()].filter((each) => !skip.includes(each.key) && (of === undefined || of.includes(each.path)));
      return { served: true, tip: rows.length, base: 0, losses: 0, rows, moved: rows, notes: found.slice(0, page), more: found.length > page, ...(rulesVersion === undefined ? {} : { rulesVersion }), ...(ruleVis === undefined ? {} : { ruleVis }) };
    },
    live: async ({ paths }: { paths: string[] }) => ({ served: true, live: paths.map(live) }),
    async settle({ notes: done }: { notes: { key: string; record: Note["record"] }[] }) {
      calls.settled.push(...done);
      const stale = settle?.() ?? [];
      for (const { key } of done) if (!stale.includes(key)) left.delete(key);
      return { served: true, stale };
    },
    async save(fields: Fields) {
      calls.saved.push(fields);
      const said = save?.(calls.saved.length) ?? null;
      if (said !== null) return { served: true, saved: false, ...said };
      const path = left.get(fields.key as string)?.path;
      left.delete(fields.key as string);
      return { served: true, saved: true, path };
    },
    expire: async () => ({ served: true }),
  } as unknown as LinksInObject;
  return { links, calls };
}
const repair = (links: LinksInObject, onRewritten?: (path: string) => void) =>
  repairMovedLinks(links, { clearance: { scope: "team", names: NO_NAMES }, rules: async () => RULES, onRewritten, pairs: pairsNow([], []) });

describe("the repair of links that are paths", () => {
  test("a rewritten note is told of, once it is saved", async () => {
    const { links, calls } = object([X]);
    const told: string[] = [];
    expect(await repair(links, (path) => told.push(path))).toEqual({ notes: 1, links: 1, failed: 0, behind: false });
    expect(calls.saved[0]!.text).toBe("[y](a/y.md)");
    expect(told).toEqual(["b/x.md"]);
  });

  test("every page is asked for", async () => {
    const { links } = object(["b/x.md", "b/x1.md", "b/x2.md"].map((path) => note(path, "[y](./y.md)")), { page: 1, rows: [row(1, "a", "b")], live: () => true });
    const carried = object(["c/x.md", "d/x.md", "e/x.md"].map((path) => note(path, "[y](./y.md)")), { page: 1, rows: [row(1, "a/x.md", "c/x.md"), row(2, "a/w.md", "d/x.md"), row(3, "a/v.md", "e/x.md")] });
    // Carried with what it names, a note keeps its text.
    expect(await repair(links)).toMatchObject({ notes: 0, failed: 0 });
    expect(await repair(carried.links)).toMatchObject({ notes: 3, failed: 0 });
  });

  test("a target its readers have lost is left alone, and the note's other links are saved", async () => {
    const both = note("b/x.md", "[y](./y.md) [z](./z.md)");
    const { links, calls } = object([both], { save: (nth) => (nth === 1 ? { reason: "readers", blocked: ["a/y.md"] } : null) });
    expect(await repair(links)).toMatchObject({ notes: 1, links: 1, failed: 0 });
    expect(calls.saved.map(({ text }) => text)).toEqual(["[y](a/y.md) [z](a/z.md)", "[y](./y.md) [z](a/z.md)"]);
    expect((calls.saved[1]!.record as Note["record"]).links).toEqual([["i./y.md", { mark: true }]]);
  });

  test("a private child carried in a moved folder's row stays unreachable after the folder opens", async () => {
    const held = note("e/x.md", "[k](/a/p/secret/k.md)");
    const moved = row(1, "a/p", "b/p", "team", 1, { "secret/k.md": "private" });
    const { links, calls } = object([held], { rows: [moved] });
    await repair(links);
    expect(calls.saved).toEqual([]);
    expect(calls.settled[0]!.record.links).toEqual([["i/a/p/secret/k.md", { mark: true }]]);
  });

  test("a row written before visibility was kept fails closed", async () => {
    const held = note("b/x.md", "[y](/a/y.md)");
    const { links, calls } = object([held], { rows: [row(1, "a/y.md", "b/y.md", null)] });
    await repair(links);
    expect(calls.saved).toEqual([]);
    expect(calls.settled[0]!.record.links).toEqual([["i/a/y.md", { mark: true }]]);
  });

  test("rows from an object older than move-row visibility are followed as before", async () => {
    const held = note("b/x.md", "[y](/a/y.md)");
    // The base object's page has rows carrying no visibility fields at all (deploy window).
    const old = { seq: 1, from: "a/y.md", to: "b/y.md", lost: false } as unknown as MoveRow;
    const { links, calls } = object([held], { rows: [old] });
    await repair(links);
    expect(calls.saved.map(({ text }) => text)).toEqual(["[y](b/y.md)"]);
  });

  test("a target private by rule history at the note's move is left alone when the rule later opens", async () => {
    const held = note("b/x.md", "[k](/a/k.md)");
    const moved = row(1, "a/x.md", "b/x.md", "team", 5);
    const ruleVis = [
      { kind: "folder", path: "a", rv: 5, vis: "private", active: 1 },
      { kind: "folder", path: "a", rv: 6, vis: "team", active: 1 },
    ];
    const { links, calls } = object([held], { rows: [moved], rulesVersion: 6, ruleVis });
    await repair(links);
    expect(calls.saved).toEqual([]);
    expect(calls.settled[0]!.record.links).toEqual([["i/a/k.md", { mark: true }]]);
  });

  test("a target that no longer stands is left alone", async () => {
    const { links, calls } = object([X], { live: () => false });
    expect(await repair(links)).toMatchObject({ notes: 0, failed: 0 });
    expect(calls.saved).toEqual([]);
    expect(calls.settled[0]!.record.links).toEqual([["i./y.md", { mark: true }]]);
  });

  test("a pass waits a moment for the mirror before it hands back", async () => {
    const { links } = object([X], { waiting: (nth) => (nth <= 2 ? { served: true, behind: true } : undefined) });
    expect(await repair(links)).toMatchObject({ notes: 1, behind: false });
  });

  test("a save refused because a move is on its way is no try of the note's", async () => {
    const { links } = object([X], { save: (nth) => (nth <= 4 ? { reason: "behind" } : null) });
    expect(await repair(links)).toMatchObject({ notes: 1, failed: 0 });
  });

  test("a note that changes under every try is given up on, and said to have failed", async () => {
    const { links, calls } = object([X, note("b/w.md", "[y](./y.md)", { record: { saved: 1, flag: 0, links: [] } })], { save: () => ({ reason: "changed" }) });
    expect(await repair(links)).toMatchObject({ notes: 0, failed: 1 });
    expect(calls.saved).toHaveLength(3);
  });

  test("so is one whose text stays, where what was decided of it no longer holds", async () => {
    const still = note("b/x.md", "[y](/a/y.md)");
    const { links, calls } = object([still], { settle: () => [still.key] });
    expect(await repair(links)).toMatchObject({ failed: 1 });
    expect(calls.settled).toHaveLength(3);
  });

  test("an encrypted note has no links to follow and is settled with every link left alone", async () => {
    const sealed = note("b/x.md", "---\ncontext_encryption: v1\n---\n\n```context-encrypted\nAAAA\n```\n\n[y](./y.md)\n");
    const { links, calls } = object([sealed]);
    await repair(links);
    expect(calls.saved).toEqual([]);
    expect(calls.settled[0]!.record).toMatchObject({ flag: 2, links: [] });
  });
});

describe("where a renamed note's name leads now", () => {
  const page = (moved: MoveRow[], tip: number, base = 0) => ({ moved, tip, base });
  const PAIR = [{ from: "a/foo.md", to: "b/foo.md" }];
  const first = page([row(1, "a/foo.md", "b/foo.md")], 1);

  test("a move read on a later page is followed", () => {
    const pairs = pairsNow(PAIR, []);
    pairs.follow(first);
    expect(pairs.follow(page([row(2, "b/foo.md", "c/foo.md")], 2))).toBe(true);
    expect([...pairs.renames()]).toEqual([["a/foo.md", "c/foo.md"]]);
  });

  test("a name two notes left is dropped: nothing says which was meant", () => {
    const pairs = pairsNow(PAIR, []);
    pairs.follow(page([row(1, "a/foo.md", "c/foo.md"), row(2, "a/foo.md", "b/foo.md")], 2));
    expect([...pairs.renames()]).toEqual([]);
  });

  test("a file a later entry moves on is left to that entry", () => {
    const pairs = pairsNow(PAIR, ["b/foo.md"]);
    pairs.follow(page([], 5, 5));
    expect([...pairs.renames()]).toEqual([]);
  });

  test("a log emptied by somebody else since the last page says nothing any more", () => {
    const pairs = pairsNow(PAIR, []);
    pairs.follow(first);
    pairs.follow(page([], 4, 4));
    expect([...pairs.renames()]).toEqual([]);
  });
});

describe("a sealed note the log reached", () => {
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";

  test("through a link's target only keeps its flag and marks, not flag 2", async () => {
    const held = note("a/n.md", sealed, { record: { saved: 0, flag: 1, links: [["i./t.md", { since: 0, pin: ".context/trash/t.md" }], ["i./m.md", { mark: true }]] } });
    const { links, calls } = object([held], { rows: [row(1, ".context/trash/t.md", "a/t.md")] });
    const done = await repair(links);
    expect(done).toMatchObject({ notes: 0, links: 0, failed: 0 });
    expect(calls.settled).toHaveLength(1);
    expect(calls.settled[0]!.record).toEqual({
      saved: 1,
      flag: 1,
      links: [
        ["i./t.md", { since: 1, pin: "a/t.md" }],
        ["i./m.md", { mark: true }],
      ],
    });
  });

  test("a pinned target restored elsewhere is carried on the record, and one erased is left alone", async () => {
    const held = note("a/n.md", sealed, {
      record: {
        saved: 0,
        flag: 0,
        links: [
          ["i./t.md", { since: 0, pin: ".context/trash/t.md" }],
          ["i./gone.md", { since: 0, pin: ".context/trash/gone.md" }],
        ],
      },
    });
    const { links, calls } = object([held], { rows: [row(1, ".context/trash/t.md", "a/restored/t.md"), row(2, ".context/trash/gone.md", null)] });
    await repair(links);
    expect(calls.settled).toHaveLength(1);
    expect(calls.settled[0]!.record).toEqual({
      saved: 2,
      flag: 0,
      links: [
        ["i./t.md", { since: 2, pin: "a/restored/t.md" }],
        ["i./gone.md", { mark: true }],
      ],
    });
  });

  test("a pinned target behind a private path is left alone, not followed", async () => {
    const held = note("a/n.md", sealed, { record: { saved: 0, flag: 0, links: [["i./k.md", { since: 0, pin: ".context/trash/k.md" }]] } });
    const { links, calls } = object([held], { rows: [row(1, ".context/trash/k.md", "z/k.md")] });
    await repair(links);
    expect(calls.settled).toHaveLength(1);
    expect(calls.settled[0]!.record).toEqual({ saved: 1, flag: 0, links: [["i./k.md", { mark: true }]] });
  });

  test("a pinned target private at its move stays left alone after the rules open it before the repair runs", async () => {
    const held = note("b/n.md", sealed, { record: { saved: 0, flag: 0, links: [["i./k.md", { since: 0, pin: ".context/trash/k.md" }]] } });
    const { links, calls } = object([held], { rows: [row(1, ".context/trash/k.md", "a/k.md", "private", 1)] });
    await repair(links);
    expect(calls.settled).toHaveLength(1);
    expect(calls.settled[0]!.record).toEqual({ saved: 1, flag: 0, links: [["i./k.md", { mark: true }]] });
  });

  test("a pinned link is judged by rule history at the linking note's own move", async () => {
    const held = note("b/n.md", sealed, { record: { saved: 1, flag: 0, links: [["i./k.md", { since: 0, pin: "a/k.md" }]] } });
    const rows = [row(1, "a/n.md", "b/n.md", "team", 5), row(2, "a/k.md", "c/k.md", "team", 6)];
    const ruleVis = [
      { kind: "folder", path: "a", rv: 5, vis: "private", active: 1 },
      { kind: "folder", path: "a", rv: 6, vis: "team", active: 1 },
    ];
    const { links, calls } = object([held], { rows, rulesVersion: 6, ruleVis });
    await repair(links);
    expect(calls.settled).toHaveLength(1);
    expect(calls.settled[0]!.record).toEqual({ saved: 2, flag: 0, links: [["i./k.md", { mark: true }]] });
  });

  test("by its own move while sealed leaves every link alone", async () => {
    const held = note("b/n.md", sealed, { record: { saved: 0, flag: 0, links: [] } });
    const { links, calls } = object([held], { rows: [row(1, "a/n.md", "b/n.md")] });
    await repair(links);
    expect(calls.settled).toHaveLength(1);
    expect(calls.settled[0]!.record).toEqual({ saved: 1, flag: 2, links: [] });
  });
});

describe("a queued move against the log's start", () => {
  const PAIR = [{ from: "a/foo.md", to: "b/foo.md" }];
  const answering = (logged: boolean | null | undefined) =>
    ({
      live: async ({ paths }: { paths: string[] }) => ({
        served: true,
        live: paths.map(() => false),
        ...(logged === undefined ? {} : { logged: paths.map(() => logged) }),
      }),
    }) as unknown as LinksInObject;

  test("a move the log held and emptied is not pre-log, even when the queue time reads before the start", async () => {
    const pairs = pairsNow(PAIR, [], 500);
    pairs.follow({ moved: [], base: 5, tip: 5, started: 1_000 });
    expect([...(await pairs.beforeLog(answering(true)))]).toEqual([]);
    expect([...pairs.renames()]).toEqual([["a/foo.md", "b/foo.md"]]);
  });

  test("a move the log never held is pre-log, even when the queue time reads after the start", async () => {
    const pairs = pairsNow(PAIR, [], 5_000);
    pairs.follow({ moved: [], base: 5, tip: 5, started: 1_000 });
    expect([...(await pairs.beforeLog(answering(false)))]).toEqual([["a/foo.md", "b/foo.md"]]);
    expect([...pairs.renames()]).toEqual([]);
  });

  test("an object that cannot say whether it held the move falls back to the queue time and start", async () => {
    for (const said of [undefined, null] as const) {
      for (const [queuedAt, started, pre] of [[500, 1_000, true], [1_500, 1_000, false], [5_000, undefined, false], [5_000, 0, false]] as const) {
        const pairs = pairsNow(PAIR, [], queuedAt);
        pairs.follow({ moved: [], base: 5, tip: 5, ...(started === undefined ? {} : { started }) });
        expect([...(await pairs.beforeLog(answering(said)))], `${said} ${queuedAt} against ${started}`).toEqual(pre ? [["a/foo.md", "b/foo.md"]] : []);
        expect([...pairs.renames()]).toEqual(pre ? [] : [["a/foo.md", "b/foo.md"]]);
      }
    }
  });
});

describe("the save of a note's rewritten names", () => {
  const PAIR = [{ from: "a/foo.md", to: "b/foo.md" }];
  const ROWS = [row(1, "a/foo.md", "b/foo.md")];
  const rewrite = (text: string) => ({ text: text.replace("[[foo]]", "[[b/foo]]"), changed: 1 });
  const saveOne = async (text: string, record: Partial<Note["record"]> = {}, live: (path: string) => boolean = () => true) => {
    const { links, calls } = object([note("p/x.md", text, { record: { saved: 1, flag: 0, links: [], ...record } })], { rows: ROWS, live });
    const pairs = pairsNow(PAIR, []);
    pairs.follow({ moved: ROWS, base: 0, tip: 1 });
    return { changed: await saveNames(links, pairs)("p/x.md", rewrite), saved: calls.saved.map((fields) => fields.text) };
  };

  test("a name is written as the path its note is at", async () => {
    expect(await saveOne("[[foo]]")).toEqual({ changed: 1, saved: ["[[b/foo]]"] });
  });

  test("never as a path nothing stands at: it is tried again", async () => {
    expect(await saveOne("[[foo]]", {}, () => false)).toEqual({ changed: null, saved: [] });
  });

  test("never as a text the note already holds for a link left alone", async () => {
    expect(await saveOne("[[foo]] [[b/foo]]", { links: [["wb/foo", { mark: true }]] })).toEqual({ changed: 0, saved: [] });
  });

  test("not before the note's paths that wait have been followed", async () => {
    expect(await saveOne("[[foo]] [[a/foo]]", { saved: 0 })).toEqual({ changed: null, saved: [] });
  });

  test("a name rewritten to a target that moved while private is not saved after it opens", async () => {
    const moved = [row(1, "a/foo.md", "b/bar.md", "private", 5)];
    const { links, calls } = object([note("p/x.md", "[[foo]]")], { rows: moved });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 1 });
    const rewrite = (text: string) => ({ text: text.replace("[[foo]]", "[[b/bar]]"), changed: 1 });
    const save = saveNames(links, pairs, undefined, { clearance: { scope: "team", names: NO_NAMES }, rules: async () => RULES });
    expect(await save("p/x.md", rewrite)).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a path link left alone is not rewritten by the names pass", async () => {
    const { links, calls } = object([note("p/x.md", "[f](/a/foo.md)", { record: { saved: 1, flag: 0, links: [["i/a/foo.md", { mark: true }]] } })], { rows: ROWS });
    const pairs = pairsNow(PAIR, []);
    pairs.follow({ moved: ROWS, base: 0, tip: 1 });
    const save = saveNames(links, pairs, undefined, { clearance: { scope: "team", names: NO_NAMES }, rules: async () => RULES });
    expect(await save("p/x.md", (text) => ({ text: text.replace("/a/foo.md", "/b/foo.md"), changed: 1 }))).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  const privacy = { clearance: { scope: "team" as const, names: NO_NAMES }, rules: async () => RULES };
  const realRewrite = (from: string, to: string, all: string[]) => {
    const renames = new Map([[from, to]]);
    const before = all.includes(from) ? all : [...all, from];
    const byName = indexByName(before, []);
    const names = indexByName(all, []);
    return (text: string) =>
      rewriteLinks(text, { fromPath: "p/x.md", toPath: "p/x.md", renames, byName, names, inbound: { relative: "rooted", names, namesOnly: true } });
  };

  test("the real unique-name rewrite output (bare name and inline name) is judged, not only a rooted path", async () => {
    const moved = [row(1, "a/foo.md", "b/bar.md", "private", 5)];
    const { links, calls } = object([note("p/x.md", "[[foo]] and [f](foo.md)")], { rows: moved });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 1 });
    const rewrite = realRewrite("a/foo.md", "b/bar.md", ["p/x.md", "b/bar.md"]);
    expect(rewrite("[[foo]] and [f](foo.md)")).toEqual({ text: "[[bar]] and [f](bar.md)", changed: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("p/x.md", rewrite, { names: indexByName(["p/x.md", "b/bar.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a target that moved while private and then moved again is not followed when it opens", async () => {
    const moved = [row(1, "a/foo.md", "b/bar.md", "private", 5), row(2, "b/bar.md", "c/bar.md", "team", 6)];
    const { links, calls } = object([note("p/x.md", "[[foo]]")], { rows: moved });
    const pairs = pairsNow([{ from: "a/foo.md", to: "c/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = realRewrite("a/foo.md", "c/bar.md", ["p/x.md", "c/bar.md"]);
    expect(rewrite("[[foo]]")).toEqual({ text: "[[bar]]", changed: 1 });
    expect(await save("p/x.md", rewrite, { names: indexByName(["p/x.md", "c/bar.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a legacy row with unknown visibility and a lost row naming the target fail closed", async () => {
    for (const rows of [
      [row(1, "a/foo.md", "b/bar.md", null)],
      [{ seq: 1, from: "a/foo.md", to: "b/bar.md", lost: true, vis: "team", rv: 5, visMap: null } as MoveRow],
    ]) {
      const { links, calls } = object([note("p/x.md", "[[foo]]")], { rows });
      const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
      pairs.follow({ moved: rows, base: 0, tip: 1 });
      const save = saveNames(links, pairs, undefined, privacy);
      expect(await save("p/x.md", realRewrite("a/foo.md", "b/bar.md", ["p/x.md", "b/bar.md"]), { names: indexByName(["p/x.md", "b/bar.md"], []) })).toBe(0);
      expect(calls.saved).toEqual([]);
    }
  });

  test("a folder row's visMap suffix follows the path at that row when the target later moves", async () => {
    const moved = [
      row(1, "a/p", "b/p", "team", 1, { "secret/old.md": "private" }),
      row(2, "b/p/secret/old.md", "c/new.md", "team", 2),
    ];
    const { links, calls } = object([note("p/x.md", "[[old]]")], { rows: moved });
    const pairs = pairsNow([{ from: "a/p/secret/old.md", to: "c/new.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const rewrite = realRewrite("a/p/secret/old.md", "c/new.md", ["p/x.md", "c/new.md"]);
    expect(rewrite("[[old]]")).toEqual({ text: "[[new]]", changed: 1 });
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("p/x.md", rewrite, { names: indexByName(["p/x.md", "c/new.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a folder row followed by another folder row keeps each row's own visMap suffix", async () => {
    const moved = [
      row(1, "a/p", "b/p", "team", 1, { "about.md": "private" }),
      row(2, "b/p", "c/p", "team", 2),
    ];
    const notePath = "p/n.md";
    const held = note(notePath, "---\narea: a/p\n---\n");
    const { links, calls } = object([held], { rows: moved });
    const pairs = pairsNow([{ from: "a/p/about.md", to: "c/p/about.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = (text: string) => ({ text: text.replace("a/p", "c/p"), changed: 1 });
    expect(await save(notePath, rewrite, { renames: new Map([["a/p/about.md", "c/p/about.md"]]) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a file row followed by its parent folder's row is not refused", async () => {
    const moved = [
      row(1, "a/old.md", "b/old.md", "team", 1),
      row(2, "b", "c", "team", 2, { "old.md": "team" }),
    ];
    const { links, calls } = object([note("p/x.md", "[f](old)")], { rows: moved });
    const pairs = pairsNow([{ from: "a/old.md", to: "c/old.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = (text: string) => ({ text: text.replace("old", "/c/old.md"), changed: 1 });
    expect(await save("p/x.md", rewrite, { renames: new Map([["a/old.md", "c/old.md"]]) })).toBe(1);
    expect(calls.saved.map(({ text }) => text)).toEqual(["[f](/c/old.md)"]);
  });

  test("the lineage page's rule history is used, not the first page's stale rules", async () => {
    const moved = [row(1, "p/x.md", "p/y.md", "team", 5), row(2, "a/foo.md", "b/bar.md", "team", 6)];
    const ruleVis = [
      { kind: "folder", path: "a", rv: 4, vis: "team", active: 1 },
      { kind: "folder", path: "a", rv: 5, vis: "private", active: 1 },
      { kind: "folder", path: "a", rv: 6, vis: "team", active: 1 },
    ];
    const held = note("p/y.md", "[[foo]]", { record: { saved: 3, flag: 0, links: [] } });
    let calls = 0;
    const { links, calls: recorded } = object([held], {
      rows: moved,
      waiting: (nth) => {
        calls += 1;
        if (nth === 1) return { served: true, tip: 2, base: 0, losses: 0, rulesVersion: 4, ruleVis: [ruleVis[0]], rows: [], rowsOmitted: true, moved, notes: [held], more: false };
        return { served: true, tip: 2, base: 0, losses: 0, rulesVersion: 6, ruleVis, rows: moved, moved: [], notes: [held], more: false };
      },
    });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = realRewrite("a/foo.md", "b/bar.md", ["p/y.md", "b/bar.md"]);
    expect(rewrite("[[foo]]")).toEqual({ text: "[[bar]]", changed: 1 });
    expect(await save("p/y.md", rewrite, { names: indexByName(["p/y.md", "b/bar.md"], []) })).toBe(0);
    expect(calls).toBe(2);
    expect(recorded.saved).toEqual([]);
  });

  test("a legacy own move row is not judged at rule version 0", async () => {
    const moved = [
      { seq: 1, from: "a/n.md", to: "b/n.md", lost: false } as unknown as MoveRow,
      row(2, "a/foo.md", "b/bar.md", "team", 5),
    ];
    const ruleVis = [{ kind: "folder", path: "a", rv: 5, vis: "team", active: 1 }];
    const held = note("b/n.md", "[[foo]]");
    const { links, calls } = object([held], { rows: moved, rulesVersion: 5, ruleVis });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const rewrite = realRewrite("a/foo.md", "b/bar.md", ["b/n.md", "b/bar.md"]);
    expect(rewrite("[[foo]]")).toEqual({ text: "[[bar]]", changed: 1 });
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("b/n.md", rewrite, { names: indexByName(["b/n.md", "b/bar.md"], []) })).toBe(1);
    expect(calls.saved.map(({ text }) => text)).toEqual(["[[bar]]"]);
  });

  test("a note with every link left alone keeps its bare names", async () => {
    const moved = [row(1, "a/foo.md", "b/bar.md", "team", 5)];
    const held = note("p/x.md", "[[foo]]", { record: { saved: 1, flag: 2, links: [] } });
    const { links, calls } = object([held], { rows: moved });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 1 });
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("p/x.md", realRewrite("a/foo.md", "b/bar.md", ["p/x.md", "b/bar.md"]), { names: indexByName(["p/x.md", "b/bar.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("an area line moved while private is not rewritten after the area folder opens", async () => {
    const moved = [row(1, "a/finance", "a/secret", "private", 5)];
    const notePath = "a/p/about.md";
    const held = note(notePath, "---\narea: a/finance\n---\n");
    const { links, calls } = object([held], { rows: moved });
    const pairs = pairsNow([{ from: "a/finance/about.md", to: "a/secret/about.md" }], []);
    pairs.follow({ moved, base: 0, tip: 1 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = (text: string) => ({ text: text.replace("a/finance", "a/secret"), changed: 1 });
    expect(await save(notePath, rewrite, { renames: new Map([["a/finance/about.md", "a/secret/about.md"]]) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a cut names page saves nothing", async () => {
    const moved = [row(1, "a/foo.md", "b/bar.md", "team", 5)];
    const held = note("p/x.md", "[[foo]]");
    let callsWaiting = 0;
    const { links, calls } = object([held], {
      rows: moved,
      waiting: (nth) => {
        callsWaiting += 1;
        if (nth === 1) return { served: true, tip: 1, base: 0, losses: 0, rows: [], rowsOmitted: true, moved, notes: [held], more: false };
        return { served: true, tip: 1, base: 0, losses: 0, rows: [], rowsCut: true, moved: [], notes: [held], more: false };
      },
    });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("p/x.md", realRewrite("a/foo.md", "b/bar.md", ["p/x.md", "b/bar.md"]), { names: indexByName(["p/x.md", "b/bar.md"], []) })).toBe(null);
    expect(callsWaiting).toBe(2);
    expect(calls.saved).toEqual([]);
  });

  test("a bare name in a note decrypted after moving while sealed is judged by rule history at its move", async () => {
    const moved = [row(1, "p/x.md", "p/y.md", "team", 5), row(2, "a/foo.md", "b/bar.md", "team", 6)];
    const ruleVis = [
      { kind: "folder", path: "a", rv: 5, vis: "private", active: 1 },
      { kind: "folder", path: "a", rv: 6, vis: "team", active: 1 },
    ];
    const unsealed = note("p/y.md", "[[foo]]", { record: { saved: 3, flag: 0, links: [["i./other.md", { mark: true }]] } });
    const { links, calls } = object([unsealed], { rows: moved, rulesVersion: 6, ruleVis });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("p/y.md", realRewrite("a/foo.md", "b/bar.md", ["p/y.md", "b/bar.md"]), { names: indexByName(["p/y.md", "b/bar.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a works_in entry moved while private is not rewritten after the area folder opens", async () => {
    const moved = [row(1, "a/finance", "a/secret", "private", 5)];
    const notePath = "a/bot/about.md";
    const held = note(notePath, "---\nworks_in:\n  - a/finance\n---\n");
    const { links, calls } = object([held], { rows: moved });
    const pairs = pairsNow([{ from: "a/finance/about.md", to: "a/secret/about.md" }], []);
    pairs.follow({ moved, base: 0, tip: 1 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = (text: string) => ({ text: text.replace("a/finance", "a/secret"), changed: 1 });
    expect(await save(notePath, rewrite, { renames: new Map([["a/finance/about.md", "a/secret/about.md"]]) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("rule history at the linking note's move is judged even after the record is saved at the log tip", async () => {
    const moved = [row(1, "p/x.md", "p/y.md", "team", 5), row(2, "a/foo.md", "b/bar.md", "team", 6)];
    const ruleVis = [
      { kind: "folder", path: "a", rv: 5, vis: "private", active: 1 },
      { kind: "folder", path: "a", rv: 6, vis: "team", active: 1 },
    ];
    const { links, calls } = object([note("p/y.md", "[[foo]]", { record: { saved: 3, flag: 0, links: [] } })], { rows: moved, rulesVersion: 6, ruleVis });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    expect(await save("p/y.md", realRewrite("a/foo.md", "b/bar.md", ["p/y.md", "b/bar.md"]), { names: indexByName(["p/y.md", "b/bar.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });

  test("a target private by rule history at the linking note's move is not written by the names pass when it opens", async () => {
    const moved = [row(1, "p/x.md", "p/y.md", "team", 5), row(2, "a/foo.md", "b/bar.md", "team", 6)];
    const ruleVis = [
      { kind: "folder", path: "a", rv: 5, vis: "private", active: 1 },
      { kind: "folder", path: "a", rv: 6, vis: "team", active: 1 },
    ];
    const { links, calls } = object([note("p/y.md", "[[foo]]")], { rows: moved, rulesVersion: 6, ruleVis });
    const pairs = pairsNow([{ from: "a/foo.md", to: "b/bar.md" }], []);
    pairs.follow({ moved, base: 0, tip: 2 });
    const save = saveNames(links, pairs, undefined, privacy);
    const rewrite = realRewrite("a/foo.md", "b/bar.md", ["p/y.md", "b/bar.md"]);
    expect(rewrite("[[foo]]")).toEqual({ text: "[[bar]]", changed: 1 });
    expect(await save("p/y.md", rewrite, { names: indexByName(["p/y.md", "b/bar.md"], []) })).toBe(0);
    expect(calls.saved).toEqual([]);
  });
});
