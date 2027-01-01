/**
 * The question a person is asked when somebody else changed the same field (`offline/changes/conflicts.ts`): which
 * changes need them, the words, and what each answer does to the waiting change.
 */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { changeStore, type ChangeStore } from "../../features/offline/changes/changeStore";
import { answerConflict, markOf, needYou, questionOf } from "../../features/offline/changes/conflicts";
import { settle, type FieldValue, type PropertyChange } from "../../features/offline/changes/propertyChanges";
import { memoryStore } from "../../features/offline/memory";

const change = (over: Partial<PropertyChange> = {}): PropertyChange => ({
  id: "c1", noteId: "oven", path: "projects/oven.md", key: "status", was: "open", value: "done", at: 1, theirs: "parked", ...over,
});
/** The app's own way to say a value, such as a status's label or a person's name. */
const say = (_key: string, value: FieldValue) => ({ done: "Done", parked: "Parked", open: "Open", ada: "Ada", jon: "Jon" })[String(value)] ?? String(value);

describe("what needs the person", () => {
  test("a change is waiting until somebody else's value is known, then it asks", () => {
    const queue = [change(), change({ id: "c2", noteId: "tiles", theirs: undefined })];
    expect(markOf(queue, "oven", "status")).toMatchObject({ kind: "choose", change: { id: "c1" } });
    expect(markOf(queue, "tiles", "status")).toMatchObject({ kind: "waiting", change: { id: "c2" } });
    expect(markOf(queue, "oven", "owner")).toBeNull();
    expect(markOf([], "oven", "status")).toBeNull();
  });

  test("a field somebody else cleared still asks", () => {
    expect(markOf([change({ theirs: null })], "oven", "status")).toMatchObject({ kind: "choose" });
  });

  test("the header counts notes, not fields, and is silent at none", () => {
    expect(needYou([])).toBeNull();
    expect(needYou([change({ theirs: undefined })])).toBeNull();
    expect(needYou([change(), change({ id: "c2", key: "owner", value: "ada", theirs: "jon" })])).toBe("1 note needs you");
    expect(needYou([change(), change({ id: "c2", noteId: "worktop" })])).toBe("2 notes need you");
  });
});

describe("the words", () => {
  test("a status", () => {
    expect(questionOf(change(), "Order the oven", say)).toEqual({
      title: "Which status?", text: "“Order the oven” was also changed while you were offline.",
      yours: "Done", theirs: "Parked", keep: "Keep Parked", use: "Use Done", row: "You picked Done",
    });
  });

  test("an owner, and a property of the person's own", () => {
    expect(questionOf(change({ key: "owner", value: "ada", theirs: "jon" }), "Measure the worktop", say)).toMatchObject({ title: "Which owner?", keep: "Keep Jon", use: "Use Ada" });
    expect(questionOf(change({ key: "due-date", value: "May 4", theirs: "May 9" }), "Tiles", say).title).toBe("Which due date?");
  });

  test("a value that isn't set is said, and never shown as the word null", () => {
    expect(questionOf(change({ theirs: null }), "Order the oven", say)).toMatchObject({ theirs: "Not set", keep: "Leave it empty", use: "Use Done" });
    expect(questionOf(change({ value: null }), "Order the oven", say)).toMatchObject({ yours: "Not set", keep: "Keep Parked", use: "Clear it", row: "You cleared it" });
  });
});

describe("the answer", () => {
  let store: ChangeStore;
  const clock = { newId: () => "c9", now: () => 9 };
  beforeEach(async () => {
    store = changeStore(memoryStore(), "ws");
    const { theirs, ...waiting } = change();
    await store.add(waiting);
    await store.settle(waiting, { ...waiting, theirs });
  });
  const asked = async () => (await store.list())[0]!;

  test("keeping theirs forgets the person's own", async () => {
    expect(await answerConflict(store, await asked(), "theirs", clock)).toBe(true);
    expect(await store.list()).toEqual([]);
  });

  // Sabotage: keep the old base and the next send asks the same question again, for ever.
  test("using mine is sent over the value that was shown, and over no other", async () => {
    expect(await answerConflict(store, await asked(), "mine", clock)).toBe(true);
    const next = await asked();
    expect([next.theirs, next.value, next.was]).toEqual([undefined, "done", "parked"]);
    expect([settle(next, "parked"), settle(next, "open"), settle(next, "ada")]).toEqual(["write", "ask", "ask"]);
  });

  test("a question answered already, or changed since it was drawn, changes nothing", async () => {
    const drawn = await asked();
    await store.settle(drawn, { ...drawn, theirs: "open" });
    for (const which of ["mine", "theirs"] as const) expect(await answerConflict(store, drawn, which, clock)).toBe(false);
    expect(await asked()).toMatchObject({ theirs: "open", value: "done" });
    await store.settle(await asked(), null);
    expect(await answerConflict(store, drawn, "mine", clock)).toBe(false);
    expect(await store.list()).toEqual([]);
  });
});
