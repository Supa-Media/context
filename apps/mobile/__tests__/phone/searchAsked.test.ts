/** A search on a phone finds its notes in the database. SABOTAGE: drop the GLOB half of `search.js`, or its look inside the note's own text. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { currentEpoch, endSession } from "../../features/offline/epoch";
import { memoryStore } from "../../features/offline/memory";
import { NOTHING_NEEDED, putMirroredNotes } from "../../features/offline/mirror";
import { queryTerms, searchMirror } from "../../features/offline/mirrorSearch";
import { LOOKED_AT_ONCE, patternsOf, RANKED_NOTES } from "../../features/offline/mirrorSearchAsked";
import { layeredStore } from "../../features/offline/mirrorStoreLayered";
import { guardMirror, kvMirrorStore, memoryMirrorStore, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { testDb } from "./sqliteDb";

const WS = "ws_one";
let phone: MirrorStore;
/** Every note's words in memory: the answer the phone's is held to. */
let whole: MirrorStore;
type Note = { path: string; text: string; encrypted?: true };
const put = async (notes: Note[], scope: "private" | "team" = "private") => {
  const rows = notes.map(({ path, text, encrypted }, n) => ({
    path, text, etag: `e${n}`, updatedAt: n, visibility: scope, inherited: scope, exception: false, readOnly: false, ...(encrypted ? { encrypted } : {}),
  }));
  for (const store of [phone, whole]) await putMirroredNotes(store, currentEpoch(), scope, WS, rows, NOTHING_NEEDED, 1);
};
const search = (query: string, store = phone, scope: "private" | "team" = "private") => searchMirror(store, scope, WS, query);

beforeEach(async () => {
  phone = guardMirror(await openSqlNotes(testDb().db));
  whole = memoryMirrorStore();
});

test("answers as reading every note does, for any words, accents, scripts and punctuation", async () => {
  const words = ["Café", "cafe", "budget", "BUDGET", "Dvořák", "naïve", "path", "etag", "text", "note", "ÉTÉ", "été", "Привет", "ПРИВЕТ", "한국어", "が", "かき", "İstanbul", "100%", "a_b", "[x]", "\"quoted\"", "—", "x\ny", "𝒜b", "Ångström", "Ελλάδα", "أحمد", "احمد", "ＡＢＣ", "Ⅳ"];
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const some = (n: number) => Array.from({ length: n }, () => words[pick(words.length)]).join([" ", "\n", ""][pick(3)]);
  await put(Array.from({ length: 120 }, (_, n) => ({
    path: `${["a", "Été", "b/cafe"][pick(3)]}/${n}${pick(4) === 0 ? " budget" : ""}.md`,
    text: `${pick(3) === 0 ? "" : `${"#".repeat(1 + pick(3))} ${some(2)}\n`}${some(1 + pick(5))}`,
    ...(pick(10) === 0 ? { encrypted: true as const } : {}),
  })));
  const read = jest.spyOn(phone, "readIndex");
  let found = 0;
  for (const query of [...words, "cafe budget", "dvorak naive", "ete", "привет budget", "nnote", "b cafe", "", "  ", "nothing here"]) {
    const answer = await search(query);
    expect({ query, ...answer }).toEqual({ query, ...(await search(query, whole)) });
    found += answer.matchCount;
  }
  expect(found).toBeGreaterThan(200);
  expect(read).not.toHaveBeenCalled();
});

test("every letter is found as it is written", () => {
  const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (path: string) => { prepare(sql: string): { get(...args: string[]): { found: number } } } };
  const ask = new DatabaseSync(":memory:").prepare("SELECT ? GLOB ? AS found");
  const missed: string[] = [];
  for (let code = 0xa0; code < 0xffff; code += 1) {
    const letter = String.fromCharCode(code);
    if ((code >= 0xd800 && code < 0xe000) || !/[\p{L}\p{N}]/u.test(letter)) continue;
    const [term] = queryTerms(letter);
    // A few compatibility ideographs fold to half of a longer character, which is no letter.
    if (term !== undefined && !/[\ud800-\udfff]/.test(term) && ask.get(letter, patternsOf(term)[1]).found !== 1) missed.push(code.toString(16));
  }
  expect(missed).toEqual([]);
});

test("a Greek word is found in capitals, whose last letter folds to its final form", async () => {
  await put([{ path: "a.md", text: "ΟΔΟΣ ΑΘΗΝΑΣ" }, { path: "ΠΟΛΕΜΟΣ.md", text: "x" }]);
  for (const query of ["ΟΔΟΣ", "οδός", "πολεμος"]) expect((await search(query)).matchCount).toBe(1);
});

test("a common word reads only the best of its notes, and the one named for it is first", async () => {
  await put([{ path: "old/budget.md", text: "# Budget" }, ...Array.from({ length: RANKED_NOTES + 60 }, (_, n) => ({ path: `n/${n}.md`, text: "the budget again" }))]);
  const bodies = jest.spyOn(phone, "readBody");
  const answer = await search("budget");
  expect(answer.hits[0]!.path).toBe("old/budget.md");
  expect(answer.matchCount).toBe(RANKED_NOTES + 61);
  expect(bodies).toHaveBeenCalledTimes(RANKED_NOTES);
});

test("a title found only inside the note, whole or in part, is read before the newest", async () => {
  await put([
    { path: "n1.md", text: "# Budget" }, { path: "n2.md", text: "# Budget 2027\nfor review" },
    ...Array.from({ length: RANKED_NOTES + 60 }, (_, n) => ({ path: `z/${n}.md`, text: "a budget review" })),
  ]);
  expect((await search("budget")).hits[0]!.path).toBe("n1.md");
  expect((await search("budget review")).hits[0]!.path).toBe("n2.md");
});

test("a large copy is looked through in parts, and a question nobody is asking any more stops", async () => {
  await put(Array.from({ length: LOOKED_AT_ONCE * 2 + 5 }, (_, n) => ({ path: `n/${n}.md`, text: "— plan" })));
  const looks = jest.spyOn(phone as Required<MirrorStore>, "searchNotes");
  expect(await search("plan")).toMatchObject({ matchCount: LOOKED_AT_ONCE * 2 + 5, searched: LOOKED_AT_ONCE * 2 + 5 });
  expect(looks).toHaveBeenCalledTimes(3);
  looks.mockClear();
  await searchMirror(phone, "private", WS, "plan", { stale: () => true });
  expect(looks).toHaveBeenCalledTimes(1);
});

describe("whose notes", () => {
  test("a team search is answered from the team's copy only", async () => {
    await put([{ path: "a.md", text: "secret plan" }]);
    await put([{ path: "b.md", text: "shared plan" }], "team");
    expect((await search("plan", phone, "team")).hits.map((hit) => hit.path)).toEqual(["b.md"]);
    expect(await search("secret", phone, "team")).toMatchObject({ hits: [], matchCount: 0, mirrored: true });
  });

  test("words at another version than the row's are not counted", async () => {
    await put([{ path: "a.md", text: "plain" }]);
    await phone.writeBody(currentEpoch(), "private", WS, "current", "a.md", JSON.stringify({ path: "a.md", etag: "later", text: "fresh secret" }));
    expect(await search("secret")).toMatchObject({ hits: [], matchCount: 0 });
  });

  test("a sign-out during a look that then fails does not go on to the slow way", async () => {
    await put([{ path: "a.md", text: "secret plan" }]);
    jest.spyOn(phone as Required<MirrorStore>, "searchNotes").mockImplementation(async () => {
      endSession();
      throw new Error("busy");
    });
    expect(await search("plan")).toMatchObject({ hits: [], mirrored: false });
  });

  test("a sign-out while it was looking answers nothing", async () => {
    await put([{ path: "a.md", text: "secret plan" }]);
    const asked = search("plan");
    endSession();
    expect(await asked).toMatchObject({ hits: [], mirrored: false });
  });
});

test("words still in an older app's files are found, and the database is asked once they have moved", async () => {
  const old = kvMirrorStore(memoryStore(), "files") as unknown as MirrorStore;
  await putMirroredNotes(old, currentEpoch(), "private", WS, [{ path: "a.md", text: "an old plan", etag: "1", updatedAt: 1, visibility: "private", inherited: "private", exception: false, readOnly: false }], NOTHING_NEEDED, 1);
  const files = {
    ...old,
    writeIndex: async (scope: "private", ws: string, json: string) => void (await old.writeIndex(currentEpoch(), scope, ws, json)),
    writeBody: async (scope: "private", ws: string, slot: "current", path: string, text: string) => void (await old.writeBody(currentEpoch(), scope, ws, slot, path, text)),
  };
  const layered = guardMirror(layeredStore(await openSqlNotes(testDb().db), files as never));
  expect((await search("plan", layered)).hits.map((hit) => hit.path)).toEqual(["a.md"]);
  while ((await layered.carry!(currentEpoch(), 10))! > 0);
  const whole = jest.spyOn(layered, "readIndex");
  expect((await search("plan", layered)).hits.map((hit) => hit.path)).toEqual(["a.md"]);
  expect(whole).not.toHaveBeenCalled();
});
