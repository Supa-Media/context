/** A search on a phone finds its notes in the database. SABOTAGE: drop the GLOB half of `search.js`, or its look inside the note's own text. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { currentEpoch, endSession } from "../../features/offline/epoch";
import { memoryStore } from "../../features/offline/memory";
import { NOTHING_NEEDED, putMirroredNotes } from "../../features/offline/mirror";
import { searchMirror } from "../../features/offline/mirrorSearch";
import { RANKED_NOTES } from "../../features/offline/mirrorSearchAsked";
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
  const words = ["Café", "cafe", "budget", "BUDGET", "Dvořák", "naïve", "path", "etag", "text", "note", "ÉTÉ", "été", "Привет", "ПРИВЕТ", "한국어", "が", "かき", "İstanbul", "100%", "a_b", "[x]", "\"quoted\"", "—", "x\ny", "𝒜b", "Ångström", "Ελλάδα"];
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

test("a common word reads only the best of its notes, and the one named for it is first", async () => {
  await put([{ path: "old/budget.md", text: "# Budget" }, ...Array.from({ length: RANKED_NOTES + 60 }, (_, n) => ({ path: `n/${n}.md`, text: "the budget again" }))]);
  const bodies = jest.spyOn(phone, "readBody");
  const answer = await search("budget");
  expect(answer.hits[0]!.path).toBe("old/budget.md");
  expect(answer.matchCount).toBe(RANKED_NOTES + 61);
  expect(bodies).toHaveBeenCalledTimes(RANKED_NOTES);
});

describe("whose notes", () => {
  test("a team search is answered from the team's copy only", async () => {
    await put([{ path: "a.md", text: "secret plan" }]);
    await put([{ path: "b.md", text: "shared plan" }], "team");
    expect((await search("plan", phone, "team")).hits.map((hit) => hit.path)).toEqual(["b.md"]);
    expect(await search("secret", phone, "team")).toMatchObject({ hits: [], matchCount: 0, mirrored: true });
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
