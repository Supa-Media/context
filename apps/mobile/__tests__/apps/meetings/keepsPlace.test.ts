/**
 * @jest-environment jsdom
 */

/**
 * A keyboard that pressed a meeting's key is not dropped at the top of the
 * window when the press takes that key away: Pause gives way to Resume, and
 * the meeting's page to its note.
 *
 * SABOTAGE, each applied, run and reverted: `PauseButton` not focusing after the
 * swap fails the first; `useTakesPlace` never focusing fails the second;
 * `useKeysKeepPlace` never focusing fails "one set of keys";
 * `useHoldsPlace` never focusing, or taking the place from somebody, fails its test;
 * `handPlaceBack` handing nothing fails "closed";
 * `NotesPad` reading a step of history as typing fails "redo";
 * `handPlaceTo` handing over without holding the focus fails the third.
 */

import { afterEach, expect, test } from "@jest/globals";
import { act, createElement, useRef, useState } from "react";
import { View } from "react-native";
import { createRoot } from "react-dom/client";

import { PauseButton } from "../../../../../packages/meetings/screens/PauseButton";
import { NotesPad } from "../../../../../packages/meetings/screens/NotesPad";
import { handPlaceBack, handPlaceTo, TAKES_FOCUS, useHoldsPlace, useKeysKeepPlace, useTakesPlace } from "../../../features/meetings/page/keepsPlace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const turn: { to: (paused: boolean) => void } = { to: () => {} };
/** The press is answered after the key lost the keyboard, as it does while a page redraws round it. */
const answered = async (paused: boolean) => {
  (document.activeElement as HTMLElement | null)?.blur();
  turn.to(paused);
};
const app = { actions: { pause: () => answered(true), resume: () => answered(false) } } as never;

const undo: (() => void)[] = [];
afterEach(() => undo.splice(0).forEach((each) => each()));
function mount(element: React.ReactElement) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  undo.push(() => (act(() => root.unmount()), container.remove()));
  act(() => root.render(element));
  return { root, find: (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)! };
}

test("from Pause to Resume and back", async () => {
  function Row() {
    const [paused, setPaused] = useState(false);
    turn.to = setPaused;
    return createElement(PauseButton, { app, paused, size: "md", disabled: false, testID: "key" });
  }
  const { find } = mount(createElement(Row));
  for (const name of ["Resume recording", "Pause recording"]) {
    find("key").focus();
    await act(async () => find("key").click());
    expect(find("key").getAttribute("aria-label")).toBe(name);
    expect(document.activeElement).toBe(find("key"));
  }
});

test("from one set of keys to the next, and only for whoever was on them", () => {
  function Keys({ of }: { of: string }) {
    const place = useRef<View | null>(null);
    useKeysKeepPlace(place, of);
    return createElement(View, { ref: place }, createElement("button", { key: of, "data-testid": of }));
  }
  const { root, find } = mount(createElement(Keys, { of: "resume" }));
  find("resume").focus();
  act(() => root.render(createElement(Keys, { of: "pause" })));
  expect(document.activeElement).toBe(find("pause"));
  find("pause").blur();
  act(() => root.render(createElement(Keys, { of: "pause" })));
  expect(document.activeElement).toBe(document.body);
});

let from = { current: null as View | null };
function Meeting() {
  from = useRef<View | null>(null);
  return createElement(View, { ref: from, testID: "meeting", ...TAKES_FOCUS });
}
function Note({ path }: { path: string }) {
  const page = useRef<View | null>(null);
  useTakesPlace(path, page);
  return createElement(View, { ref: page, testID: "note", ...TAKES_FOCUS });
}

test("from the meeting's page to the note it became", () => {
  const { root, find } = mount(createElement(Meeting));
  find("meeting").focus();
  handPlaceTo("a.md", from);
  act(() => root.render(createElement(Note, { path: "a.md" })));
  expect(document.activeElement).toBe(find("note"));
});

test("and nothing is focused for somebody who was elsewhere", () => {
  const { root } = mount(createElement(Meeting));
  handPlaceTo("a.md", from);
  act(() => root.render(createElement(Note, { path: "a.md" })));
  expect(document.activeElement).toBe(document.body);
});

test("from a page that was closed to the note behind it", () => {
  const { root, find } = mount(createElement(Meeting));
  find("meeting").focus();
  handPlaceBack();
  act(() => root.render(createElement(Note, { path: "whatever.md" })));
  expect(document.activeElement).toBe(find("note"));
});

test("a page has the place when what opened it goes, and never takes it from somebody", () => {
  function Page({ now }: { now: string }) {
    const page = useRef<View | null>(null);
    useHoldsPlace(() => page.current as unknown as HTMLElement | null, now);
    return createElement(View, { ref: page, testID: "page", ...TAKES_FOCUS }, createElement("button", { "data-testid": "mine" }));
  }
  const { root, find } = mount(createElement(Page, { now: "live" }));
  expect(document.activeElement).toBe(find("page"));
  find("mine").focus();
  act(() => root.render(createElement(Page, { now: "ended" })));
  expect(document.activeElement).toBe(find("mine"));
});

test("a redo puts back what was drawn and does not draw it again", () => {
  const said: string[] = [];
  const say = (text: string) => void said.push(text);
  const { find } = mount(createElement(NotesPad, { initialValue: "", onChange: say, autoFocus: false, placeholder: "", wide: true, keys: null, testID: "pad" }));
  const field = find("pad") as HTMLTextAreaElement;
  const input = (value: string, inputType: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
    });
  input("-", "historyRedo");
  input("- ", "historyRedo");
  expect(field.value).toBe("- ");
  input("- a", "insertText");
  input("-", "deleteContentBackward");
  input("- ", "insertText");
  expect(field.value).toBe("• ");
});
