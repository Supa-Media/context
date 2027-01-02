/**
 * One page, one # (Dev, 2026-12-24, on five of them at once: "this looks crazy").
 * SABOTAGE: `useDrawsMark` returning true, or `oneWait` leaving every mark on, fails here.
 *
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { oneWait, waitBox } from "../features/admin/console/marks";
import { HASH_STROKES } from "../features/design/components/hashStrokes";
import { Loading } from "../features/design/components/Loading";
import { LoadingGroup, useDrawsMark } from "../features/design/components/LoadingGroup";
import { Shelf } from "../../../packages/mail/screens/app/parts/Shelf";
import type { Upload } from "../../../packages/mail/screens/app/data/attachments";
import { AnyBotPanel, type AnyBotPanelProps } from "../features/console/files/folderPage/bots/LiveBotPanel";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// What a bot's panel holds, down to its waits: the group round them is the panel's own.
jest.mock("../features/console/files/folderPage/bots/BotPanel", () => {
  const react = jest.requireActual<typeof import("react")>("react");
  const { Loading: Wait } = jest.requireActual<typeof import("../features/design/components/Loading")>("../features/design/components/Loading");
  return { BotPanel: () => ["a", "b"].map((id) => react.createElement(Wait, { key: id, words: `Loading ${id}`, testID: id })) };
});

let box: HTMLElement;
let root: Root;
beforeEach(() => {
  jest.useFakeTimers();
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  jest.useRealTimers();
});

const marks = () => ["a", "b", "c"].filter((id) => box.querySelector(`[data-testid="${id}-spinner"]`) !== null);
const draw = (ids: string[], grouped = true) =>
  act(() => {
    const waits = ids.map((id) => createElement(Loading, { key: id, words: `Loading ${id}`, testID: id }));
    root.render(grouped ? createElement(LoadingGroup, null, waits) : createElement("div", null, waits));
  });
const wait = () => act(() => void jest.advanceTimersByTime(motion.loadingQuietMs + 10));

describe("the kit's Loading in a group", () => {
  test("only the first draws the mark, and it goes to the next when that one has its answer", () => {
    draw(["a", "b", "c"]);
    wait();
    expect(marks()).toEqual(["a"]);
    draw(["b", "c"]);
    expect(marks()).toEqual(["b"]);
  });

  test("a quiet one still says what it waits for", () => {
    draw(["a", "b"]);
    wait();
    expect(box.querySelector('[data-testid="b"]')?.getAttribute("aria-label")).toBe("Loading b");
  });

  test("the widest pane has it, whichever began first: what is open, not the list beside it", () => {
    const Pane = ({ id, width }: { id: string; width: number }) => {
      const { draws, onWidth } = useDrawsMark();
      useEffect(() => onWidth(width), [onWidth, width]);
      return draws ? createElement("i", { "data-testid": `${id}-spinner` }) : null;
    };
    act(() => root.render(createElement(LoadingGroup, null, createElement(Pane, { id: "a", width: 300 }), createElement(Pane, { id: "b", width: 700 }))));
    expect(marks()).toEqual(["b"]);
  });

  test("a pane that says how wide it is before it has joined still counts as that wide", () => {
    // On a busy machine a browser reports the layout before React has run the effect that joins, and it reports it
    // once: a width lost then left the mark in the list for the whole wait (SB-124). A layout effect is before it too.
    const Pane = ({ id, width }: { id: string; width: number }) => {
      const { draws, onWidth } = useDrawsMark();
      useLayoutEffect(() => onWidth(width), [onWidth, width]);
      return draws ? createElement("i", { "data-testid": `${id}-spinner` }) : null;
    };
    act(() => root.render(createElement(LoadingGroup, null, createElement(Pane, { id: "a", width: 300 }), createElement(Pane, { id: "b", width: 700 }))));
    expect(marks()).toEqual(["b"]);
  });

  test("a group inside another is part of it, so the page still has one mark", () => {
    const part = (id: string) => createElement(Loading, { key: id, words: `Loading ${id}`, testID: id });
    act(() => root.render(createElement(LoadingGroup, null, part("a"), createElement(LoadingGroup, null, part("b"), part("c")))));
    wait();
    expect(marks()).toEqual(["a"]);
  });

  test("a bot's panel alone in the side panel has one mark", () => {
    act(() => root.render(createElement(AnyBotPanel, { bot: { slug: "finance" } } as unknown as AnyBotPanelProps)));
    wait();
    expect(marks()).toEqual(["a"]);
  });

  test("files going up share one, and give way to a wait that would lose its words", () => {
    const upload = (id: string) => ({ id, name: `${id}.txt`, preview: null, state: { is: "sending" }, onChange: () => () => {}, retry: () => {} }) as unknown as Upload;
    const shelf = createElement(Shelf, { key: "shelf", quotes: [], files: [upload("tides"), upload("berths")], onDropQuote: () => {}, onDropFile: () => {}, locked: false });
    const drawn = () => (box.querySelector('[data-testid="agent-mail-shelf"]')?.innerHTML.split(HASH_STROKES[0]).length ?? 1) - 1;
    act(() => root.render(createElement(LoadingGroup, null, shelf)));
    expect(drawn()).toBe(1);
    act(() => root.render(createElement(LoadingGroup, null, shelf, createElement(Loading, { key: "a", words: "Loading a", testID: "a" }))));
    wait();
    expect(marks()).toEqual(["a"]);
    expect(drawn()).toBe(0);
    expect(box.textContent?.match(/Uploading/g)).toHaveLength(2);
  });

  test("outside a group each draws its own", () => {
    draw(["a", "b"], false);
    wait();
    expect(marks()).toEqual(["a", "b"]);
  });
});

describe("the staff console's waits", () => {
  const on = (el: HTMLElement) => [...el.querySelectorAll(".hash")].map((mark) => mark.classList.contains("on"));
  const page = (html: string) => {
    const el = document.createElement("div");
    el.innerHTML = html;
    // jsdom lays nothing out: a part inside `hidden` has no place on the screen, everything else does.
    for (const each of el.querySelectorAll<HTMLElement>("*")) each.getClientRects = () => ({ length: each.closest("[hidden]") ? 0 : 1 }) as DOMRectList;
    return el;
  };

  test("the first with a place on the screen is shown; a folded section does not take it", () => {
    const el = page(`<div hidden>${waitBox()}</div>${waitBox()}${waitBox()}`);
    oneWait(el, null, "usage");
    expect(on(el)).toEqual([false, true, false]);
  });

  test("a side panel over the page is looked at first", () => {
    const el = page(`<main>${waitBox()}</main><aside>${waitBox()}</aside>`);
    oneWait(el, el.querySelector("aside"), "usage");
    expect(on(el)).toEqual([false, true]);
  });

  test("drawn again, the mark carries on from when the page began waiting", () => {
    oneWait(page("<p>done</p>"), null, "usage", 0);
    oneWait(page(waitBox()), null, "usage", 1000);
    const again = page(waitBox());
    oneWait(again, null, "usage", 3500);
    expect(again.querySelector<HTMLElement>(".hash")?.style.getPropertyValue("--since")).toBe("-2500ms");
    const other = page(waitBox());
    oneWait(other, null, "home", 4000);
    expect(other.querySelector<HTMLElement>(".hash")?.style.getPropertyValue("--since")).toBe("0ms");
  });
});
