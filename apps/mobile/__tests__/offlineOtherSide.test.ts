/**
 * Words typed on one side of a workspace's move arrive on the other, and overwrite nothing (SUPA-544).
 */
import { describe, expect, test } from "@jest/globals";
import { getDraft, getOutbox, putDraft, putOutbox } from "../features/offline/cache";
import { scopedKeyFor } from "../features/offline/keys";
import { memoryStore } from "../features/offline/memory";
import { takeOtherSide, takeOver, type NotesSide } from "../features/offline/otherSide";
import { emptyOutbox, enqueue, markConflict, markRejected, opsOf, queueMove, type Outbox } from "../features/offline/outbox";
import { claimQueue } from "../features/offline/queuePasses";
import { onThisMac } from "../features/offline/thisMac";

const MAC = onThisMac("w1");
const edit = (outbox: Outbox, path: string, text = `mine in ${path}`, baseEtag: string | null = "c2.a.b", now = 1_000) => enqueue(outbox, { path, text, baseEtag, now });
async function open(store: ReturnType<typeof memoryStore>, side: NotesSide, mine = () => true) {
  let live = await getOutbox(store, side === "mac" ? MAC : "w1");
  await takeOtherSide(store, "w1", side, { now: () => live, commit: (next) => { live = next; }, mine });
  return live;
}

test("both ways, with the version each was typed on, and gone from where it waited", async () => {
  const store = memoryStore();
  await putOutbox(store, edit(emptyOutbox("w1"), "a.md"));
  await putDraft(store, "w1", { path: "b.md", text: "never saved", baseEtag: "c2.x.y", savedAt: 5 });
  const mac = await open(store, "mac");
  expect(mac.writes).toMatchObject([
    { path: "a.md", text: "mine in a.md", baseEtag: "c2.a.b", state: "pending" },
    { path: "b.md", text: "never saved", baseEtag: "c2.x.y", state: "pending" },
  ]);
  expect((await getOutbox(store, "w1")).writes).toEqual([]);
  expect(await getDraft(store, "w1", "b.md")).toBeNull();
  // And written down, not only on screen.
  expect((await getOutbox(store, MAC)).writes).toHaveLength(2);
  expect((await open(store, "cloud")).writes.map(({ path }) => path)).toEqual(["a.md", "b.md"]);
});

test("words typed together with others and never sent come too, and a record with nothing to send does not", async () => {
  const store = memoryStore();
  const record = (more: object) => JSON.stringify({ version: 1, documentId: "d", etag: "c2.d.r1", snapshot: "", pending: [], ...more });
  const [waits, sent] = ["a.md", "b.md"].map((path) => scopedKeyFor("collaboration", "private", MAC, path)) as [string, string];
  await store.set(waits, record({ recovery: { baseline: "one", desired: "one two", baseEtag: "c2.d.r1" } }));
  await store.set(sent, record({}));
  expect((await open(store, "cloud")).writes).toMatchObject([{ path: "a.md", text: "one two", baseEtag: "c2.d.r1", state: "pending" }]);
  expect(await store.get(waits)).toBeNull();
  // Beside newer words of the same note they stay until those have landed, and beside the same words they go with them.
  const both = memoryStore();
  await putOutbox(both, edit(emptyOutbox(MAC), "a.md", "one two and newer", "c2.d.r1"));
  await putDraft(both, MAC, { path: "b.md", text: "one two", baseEtag: "c2.d.r0", savedAt: 5 });
  for (const key of [waits, sent]) await both.set(key, record({ recovery: { baseline: "one", desired: "one two", baseEtag: "c2.d.r1" } }));
  expect((await open(both, "cloud")).writes.map(({ text }) => text)).toEqual(["one two and newer", "one two"]);
  expect([await both.get(waits), await both.get(sent)]).toEqual([expect.any(String), null]);
  expect(await store.get(sent)).not.toBeNull();
});

test("a path with words waiting here keeps them, and the others stay for next time", async () => {
  const store = memoryStore();
  await putOutbox(store, edit(edit(edit(emptyOutbox("w1"), "a.md"), "b.md"), "c.md"));
  await putOutbox(store, edit(emptyOutbox(MAC), "a.md", "typed on the Mac", "row-1"));
  await putDraft(store, MAC, { path: "c.md", text: "typing now", baseEtag: "row-2", savedAt: 5 });
  expect((await open(store, "mac")).writes.map(({ path, text }) => [path, text])).toEqual([["a.md", "typed on the Mac"], ["b.md", "mine in b.md"]]);
  expect((await getOutbox(store, "w1")).writes.map(({ path }) => path)).toEqual(["a.md", "c.md"]);
  expect((await getDraft(store, MAC, "c.md"))?.text).toBe("typing now");
});

test("what the other side refused is asked again of this one", () => {
  const refused = { message: "no", now: 2 };
  const from = markRejected(markConflict(edit(edit(emptyOutbox("w1"), "a.md"), "b.md"), "a.md", { ...refused, currentEtag: "theirs" }), "b.md", { ...refused, code: "HOSTED_ELSEWHERE" });
  for (const write of takeOver(emptyOutbox(MAC), from, []).into.writes) {
    expect(write).toMatchObject({ state: "pending", attempts: 0, baseEtag: "c2.a.b" });
    expect([write.conflict, write.rejection]).toEqual([undefined, undefined]);
  }
});

describe("typing beside a waiting save", () => {
  const from = edit(emptyOutbox("w1"), "a.md", "saved", "e1", 10);
  test("the newer words over the same version are the ones that come", () => {
    const draft = { path: "a.md", text: "saved and more", baseEtag: "e1", savedAt: 20 };
    const moved = takeOver(emptyOutbox(MAC), from, [draft]);
    expect(moved.into.writes).toMatchObject([{ text: "saved and more", baseEtag: "e1" }]);
    expect(moved.taken).toEqual([draft]);
  });
  test("words over another version stay where they are", () => {
    const moved = takeOver(emptyOutbox(MAC), from, [{ path: "a.md", text: "others", baseEtag: "e2", savedAt: 20 }]);
    expect(moved.into.writes).toMatchObject([{ text: "saved" }]);
    expect(moved.taken).toEqual([]);
  });
});

test("a rename comes with what was typed behind it, or not at all", () => {
  const from = edit(edit(queueMove(emptyOutbox("w1"), { id: "o1", path: "old.md", to: "new.md", etag: "e1", now: 1, coalesce: true })!, "old.md"), "free.md");
  expect(opsOf(takeOver(emptyOutbox(MAC), from, []).into)).toHaveLength(1);
  const busy = takeOver(edit(emptyOutbox(MAC), "z.md"), from, []);
  expect(opsOf(busy.into)).toEqual([]);
  expect(busy.into.writes.map(({ path }) => path)).toEqual(["z.md", "free.md"]);
  expect(opsOf(busy.left)).toHaveLength(1);
  expect(busy.left.writes.map(({ path }) => path)).toEqual(["old.md"]);
});

test("a queue being sent, or a session that is over, is left alone", async () => {
  const store = memoryStore();
  await putOutbox(store, edit(emptyOutbox("w1"), "a.md"));
  const release = claimQueue("w1")!;
  expect((await open(store, "mac")).writes).toEqual([]);
  release();
  expect((await open(store, "mac", () => false)).writes).toEqual([]);
  expect((await getOutbox(store, "w1")).writes).toHaveLength(1);
});
