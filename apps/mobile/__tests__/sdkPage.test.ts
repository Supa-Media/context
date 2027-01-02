/** @jest-environment jsdom */
/**
 * A page draws when everything it needs is in, and not before (`packages/sdk/page.tsx`).
 *
 * SABOTAGE, each applied, seen to fail, and reverted:
 *  1. `turn` draws with what there is.         → "nothing is drawn until all of it is in"
 *  2. `of` left out of the key.                → "another page never draws this one's answers"
 *  3. `partly` always false.                   → "newer answers are drawn together"
 *  4. The memory not read.                     → "going back before the next page came waits for nothing"
 *  5. `before` not cleared when refused.       → "what was refused is not drawn again"
 *  6. `without` not asked of a page drawn before. → "it waits once for what nobody can say"
 *  7. The round not compared.                  → "once everything is forgotten"
 *  9. What it drew kept only in the memory.    → "with a memory that keeps nothing"
 * 10. `as` not compared.                       → "what was drawn for another clearance"
 * 11. `before` kept when the same page waits again. → "what was drawn for another clearance stands under no page"
 * 12. `enough` ignored by `WholePage`.         → "a page whose main part is missing keeps the #"
 * 13. `begun` not set by a late draw.          → "a page drawn late is still live"
 *  8. `late` left out of `partly`.             → "a need asked again keeps its last answer"
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { createPageMemory, answered, LATE_MS, Page, PageMemoryProvider, refused, STAY_MS, unanswered, WholePage, type Needs } from "@context/sdk/page";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
let memory: ReturnType<typeof createPageMemory>;
beforeEach(() => {
  jest.useFakeTimers();
  memory = createPageMemory();
  root = createRoot((box = document.body.appendChild(document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  jest.useRealTimers();
});
const page = (of: string, needs: Needs, as?: string) =>
  createElement(Page as never, { name: "p", of, as, needs, words: "Opening", refused: "refused", children: (values: Record<string, unknown>) => createElement("p", null, Object.values(values).join("+")) } as never);
const draw = (of: string, needs: Needs, as?: string) => act(() => root.render(createElement(PageMemoryProvider, { value: memory }, page(of, needs, as))));
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
const shown = () => box.querySelector("p")?.textContent ?? null;
const loading = () => box.querySelector('[data-testid="p-page-loading"]') !== null;

test("nothing is drawn until all of it is in, and none is an answer", () => {
  draw("a", { one: answered("1"), two: unanswered() });
  expect([shown(), loading()]).toEqual([null, true]);
  wait(LATE_MS * 4);
  expect(shown()).toBeNull();
  draw("a", { one: answered("1"), two: answered("") });
  expect([shown(), loading()]).toEqual(["1+", false]);
});

test("another page never draws this one's answers: this one stays, not to be pressed, and then gives way", () => {
  draw("a", { one: answered("A") });
  draw("b", { one: unanswered() });
  expect(shown()).toBe("A");
  const staying = box.querySelector("p")!.parentElement!;
  expect([getComputedStyle(staying).pointerEvents, staying.hasAttribute("inert")]).toEqual(["none", true]);
  wait(STAY_MS);
  expect([shown(), loading()]).toEqual([null, true]);
  draw("b", { one: answered("B") });
  expect([shown(), staying.hasAttribute("inert")]).toEqual(["B", false]);
});

test("going back before the next page came waits for nothing", () => {
  draw("a", { one: answered("A") });
  draw("b", { one: unanswered() });
  wait(STAY_MS);
  draw("a", { one: unanswered() });
  expect([shown(), loading()]).toEqual(["A", false]);
});

test("newer answers are drawn together, and a change of the person's own at once", () => {
  draw("a", { one: answered("1", true), two: answered("2", true) });
  draw("a", { one: answered("1 mine", true), two: answered("2", true) });
  expect(shown()).toBe("1 mine+2");
  draw("a", { one: answered("1 new"), two: answered("2", true) });
  expect(shown()).toBe("1 mine+2");
  draw("a", { one: answered("1 new"), two: answered("2 new") });
  expect(shown()).toBe("1 new+2 new");
});

test("a newer answer that never comes does not hold the others for ever", () => {
  draw("a", { one: answered("1", true), two: answered("2", true) });
  draw("a", { one: answered("1 new"), two: answered("2", true) });
  wait(LATE_MS);
  expect(shown()).toBe("1 new+2");
});

test("it waits once for what nobody can say, and what was answered is never swapped for it", () => {
  draw("a", { one: unanswered("none") });
  wait(LATE_MS);
  expect(shown()).toBe("none");
  act(() => root.render(null));
  draw("a", { one: unanswered("none still") });
  expect(shown()).toBe("none still");
  draw("a", { one: answered("1") });
  draw("a", { one: unanswered("none") });
  wait(LATE_MS * 2);
  expect(shown()).toBe("1");
});

test("a need asked again keeps its last answer, and holds the rest no longer than the wait", () => {
  draw("a", { one: answered("1"), two: answered("2") });
  draw("a", { one: unanswered("none"), two: answered("2 new") });
  expect(shown()).toBe("1+2");
  wait(LATE_MS);
  expect(shown()).toBe("1+2 new");
  // And from there on what changes is drawn as it comes.
  draw("a", { one: unanswered("none"), two: answered("2 newer") });
  expect(shown()).toBe("1+2 newer");
});

test("with a memory that keeps nothing, a page that drew late stays drawn", () => {
  memory.keep = () => undefined;
  draw("a", { one: answered("1"), two: unanswered("none") });
  wait(LATE_MS);
  expect(shown()).toBe("1+none");
  for (let each = 0; each < 3; each += 1) {
    wait(LATE_MS);
    expect([shown(), box.querySelector("[inert]")]).toEqual(["1+none", null]);
  }
});

test("what was drawn for another clearance is neither left standing nor drawn again", () => {
  draw("a", { one: answered("private") }, "owner");
  draw("a", { one: unanswered() }, "member");
  expect(shown()).toBeNull();
});

test("once everything is forgotten, nothing drawn before it comes back", () => {
  draw("a", { one: answered("A") });
  draw("b", { one: answered("B") });
  memory.clear();
  draw("a", { one: unanswered() });
  expect(shown()).toBeNull();
});

test("what was refused is not drawn again", () => {
  draw("a", { one: answered("A") });
  draw("a", { one: refused("gone") });
  expect(box.textContent).toBe("refused");
  draw("a", { one: unanswered() });
  expect(shown()).toBeNull();
});

test("what was drawn for another clearance stands under no page", () => {
  draw("a", { one: answered("owner's") }, "owner");
  draw("a", { one: unanswered() }, "member");
  draw("b", { one: unanswered() }, "member");
  expect(shown()).toBeNull();
});

describe("a page written before it", () => {
  const old = (words: string, whole: boolean, enough: boolean) =>
    act(() => root.render(createElement(WholePage, { name: "p", of: "a", whole, enough, words: "Opening", head: createElement("i"), children: createElement("p", null, words) })));
  const head = () => box.querySelector("i") !== null;

  test("is drawn once whole, with its title over the # until then", () => {
    old("half", false, true);
    expect([shown(), loading(), head()]).toEqual([null, true, true]);
    old("all", true, true);
    expect([shown(), loading(), head()]).toEqual(["all", false, false]);
  });
  test("a page whose main part is missing keeps the #", () => {
    old("half", false, false);
    wait(LATE_MS * 4);
    expect([shown(), loading()]).toEqual([null, true]);
  });
  test("a page drawn late is still live: what a person presses next answers at once", () => {
    old("list", false, true);
    wait(LATE_MS + 10);
    expect(shown()).toBe("list");
    old("board", false, false);
    expect([shown(), loading()]).toEqual(["board", false]);
  });
});
