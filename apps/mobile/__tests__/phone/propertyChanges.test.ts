/** What a change made with no signal means later (`offline/changes/propertyChanges.ts`), field by field. */
import { describe, expect, test } from "@jest/globals";
import { overlaid, sameValue, settle, withChange, type FieldValue, type PropertyChange } from "../../features/offline/changes/propertyChanges";

let n = 0;
const change = (key: string, was: FieldValue, value: FieldValue, noteId = "note-1"): PropertyChange => ({ id: `c${(n += 1)}`, noteId, path: `projects/${noteId}.md`, key, was, value, at: n });
const said = (queue: readonly PropertyChange[]) => queue.map((each) => [each.noteId, each.key, each.was, each.value]);

describe("the queue", () => {
  test("a field changed twice is one change, from what it first said", () => {
    const queue = withChange(withChange([], change("status", "open", "doing")), change("status", "doing", "done"));
    expect(said(queue)).toEqual([["note-1", "status", "open", "done"]]);
  });

  test("changed back is no change at all", () => {
    expect(withChange(withChange([], change("status", "open", "done")), change("status", "done", "open"))).toEqual([]);
    expect(withChange([], change("tags", ["a", "b"], ["a", "b"]))).toEqual([]);
  });

  test("other fields and other notes are their own", () => {
    const queue = [change("status", "open", "done"), change("owner", null, "ada"), change("status", "open", "done", "note-2")].reduce(withChange, [] as PropertyChange[]);
    expect(said(queue)).toHaveLength(3);
  });

  // Sabotage: take `theirs` as the base whatever the person saw, and a value they never saw is written over.
  test("a field the person was asked about, changed again, counts from what they saw", () => {
    const asked = { ...change("status", "open", "done"), theirs: "parked" };
    // They saw the other person's value, so this is their answer to it.
    expect(said(withChange([asked], change("status", "parked", "doing")))).toEqual([["note-1", "status", "parked", "doing"]]);
    // They still saw their own or an older value, so they will be asked again.
    const unseen = withChange([asked], change("status", "done", "doing"))[0]!;
    expect([unseen.theirs, settle(unseen, "parked")]).toEqual([undefined, "ask"]);
    // It has moved on to a third value, and they pick what the second was: a change like any other.
    expect(said(withChange([asked], change("status", "review", "parked")))).toEqual([["note-1", "status", "review", "parked"]]);
  });

  // A save started first can fail last, when the line goes. It must not replace what was picked after it.
  test("an older change that comes late leaves the newer one, and says what it tried", () => {
    const newer = { ...change("status", "open", "parked"), at: 2 };
    const late = { ...change("status", "open", "done"), at: 1, tried: "done" };
    expect(withChange([newer], late)).toEqual([{ ...newer, tried: "done" }]);
  });

  test("the queue given is left as it was", () => {
    const queue = Object.freeze([change("status", "open", "doing")]);
    withChange(queue, change("status", "doing", "done"));
    expect(said(queue)).toEqual([["note-1", "status", "open", "doing"]]);
  });
});

describe("back online", () => {
  const done = change("status", "open", "done");
  test("nobody touched the field: it is saved", () => expect(settle(done, "open")).toBe("write"));
  test("somebody already said the same: nothing to do", () => expect(settle(done, "done")).toBe("done"));
  // Sabotage: answer "write" here and the later save silently wins over a teammate's.
  test("somebody said something else: the person is asked", () => {
    expect(settle(done, "parked")).toBe("ask");
    expect(settle(done, null)).toBe("ask");
    expect(settle(change("owner", null, "ada"), "grace")).toBe("ask");
  });
  test("cleared and never set are the same", () => {
    expect(settle(change("owner", "ada", null), null)).toBe("done");
    expect(settle(change("owner", null, "ada"), null)).toBe("write");
  });
  test("a list is the same only item by item, in order, and never the same as words", () => {
    expect([sameValue(["a", "b"], ["a", "b"]), sameValue(["a", "b"], ["b", "a"]), sameValue(["a"], "a"), sameValue([], null)]).toEqual([true, false, false, false]);
  });
});

describe("what is drawn meanwhile", () => {
  const notes: { path: string; noteId?: string; properties: Record<string, string> }[] = [{ path: "projects/a.md", noteId: "note-1", properties: { status: "open", owner: "ada" } }, { path: "projects/b.md", noteId: "note-2", properties: { status: "open" } }, { path: "projects/c.md", properties: { status: "open" } }];

  test("the person's own values, on the note they changed, wherever it is now", () => {
    const moved = [{ ...notes[0]!, path: "archive/a.md" }, ...notes.slice(1)];
    const out = overlaid(moved, [change("status", "open", "done"), change("owner", "ada", null), change("due", null, "2027-02-01")]);
    expect(out.map((each) => each.properties)).toEqual([{ status: "done", due: "2027-02-01" }, { status: "open" }, { status: "open" }]);
    expect(notes[0]!.properties).toEqual({ status: "open", owner: "ada" });
  });

  test("nothing waiting hands back the very same notes, so nothing is drawn again", () => {
    expect(overlaid(notes, [])).toBe(notes);
    expect(overlaid(notes, [change("status", "open", "done", "note-9")])).toBe(notes);
  });

  test("a field named as a built-in is only a field", () => {
    const out = overlaid(notes, [change("__proto__", null, "x"), change("constructor", null, "y")]);
    expect(Object.getPrototypeOf(out[0]!.properties)).toBe(Object.prototype);
    expect(Object.entries(out[0]!.properties)).toContainEqual(["constructor", "y"]);
  });
});
