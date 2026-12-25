/** @jest-environment jsdom */
/** The phone's bars hear about the open note's room only when something in it changed (SUPA-430). */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, jest, test } from "@jest/globals";

let mockOn = true;
jest.mock("../features/flags/useFlag", () => ({
  useFlagWhereConnected: (flag: string) => flag === "app.quiet-note-bar" && mockOn,
}));

import { useNoteBarPresence, useNoteBarPresenceWhenAsked, useShowInNoteBar } from "../features/console/presence/noteBarPresence";
import type { Presence } from "../features/console/presence/presenceContract";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  mockOn = true;
});

const members: Presence["members"] = [];
/** A fresh object each time, as `useNoteRoom` builds one on every render. */
const room = (summary: string) => ({ members, summary, phase: "live" }) as unknown as Presence;

function mount() {
  const heard: (Presence | null)[] = [];
  function Pane({ presence }: { presence: Presence | null }) {
    useShowInNoteBar(presence);
    return null;
  }
  function Bar() {
    heard.push(useNoteBarPresence());
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const bar = createElement(Bar);
  const show = (presence: Presence | null) => act(() => root.render(createElement("div", null, bar, createElement(Pane, { presence }))));
  return { heard, show, close: () => act(() => root.unmount()) };
}

test("the same room built again redraws no bar", () => {
  const { heard, show, close } = mount();
  show(room("1 here"));
  const drawn = heard.length;
  show(room("1 here"));
  show(room("1 here"));
  expect(heard.length).toBe(drawn);
  close();
});

test("a change in the room, and leaving it, both reach the bar", () => {
  const { heard, show, close } = mount();
  show(room("1 here"));
  show(room("2 here"));
  expect(heard.at(-1)?.summary).toBe("2 here");
  show(null);
  expect(heard.at(-1)).toBeNull();
  close();
});

test("with the switch off, every new object redraws the bar as before", () => {
  mockOn = false;
  const { heard, show, close } = mount();
  show(room("1 here"));
  const drawn = heard.length;
  show(room("1 here"));
  expect(heard.length).toBe(drawn + 1);
  close();
});

test("the frame is not redrawn by the room, and still reads the latest one when it asks", () => {
  let drawn = 0;
  let ask: () => Presence | null = () => null;
  function Pane({ presence }: { presence: Presence | null }) {
    useShowInNoteBar(presence);
    return null;
  }
  function Frame() {
    drawn++;
    ask = useNoteBarPresenceWhenAsked();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const frame = createElement(Frame);
  const show = (presence: Presence) => act(() => root.render(createElement("div", null, frame, createElement(Pane, { presence }))));
  show(room("1 here"));
  show(room("2 here"));
  expect(drawn).toBe(1);
  expect(ask()?.summary).toBe("2 here");
  mockOn = false;
  act(() => root.unmount());
});

test("with the switch off, the frame hears every change as before", () => {
  mockOn = false;
  const heard: (string | undefined)[] = [];
  function Pane({ presence }: { presence: Presence | null }) {
    useShowInNoteBar(presence);
    return null;
  }
  function Frame() {
    heard.push(useNoteBarPresenceWhenAsked()()?.summary);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const frame = createElement(Frame);
  const show = (presence: Presence) => act(() => root.render(createElement("div", null, frame, createElement(Pane, { presence }))));
  show(room("1 here"));
  show(room("2 here"));
  expect(heard.at(-1)).toBe("2 here");
  act(() => root.unmount());
});
