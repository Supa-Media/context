/**
 * @jest-environment jsdom
 */

/**
 * A picture in a message opens in its own shape, and the thread keeps the reader's place (Dev, 2026-12-25: "whats
 * happening here?", over empty bands round an opened picture and a page that jumped).
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. the shape not read before it is drawn → "its own shape";
 *  2. `WHOLE.height` not held to → "a tall one";
 *  3. `scrollFor` always answering 0 → "stays where it was pressed".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { Image } from "react-native";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { FAKE_PICTURE, fakeFiles } from "../../features/console/agentMail/fake/files";
import { AttachedFiles } from "../../features/console/agentMail/parts/AttachedFiles";
import { FilesContext, NoteContext } from "../../features/console/agentMail/parts/filesPort";
import { LogPlaceContext, scrollFor } from "../../features/console/agentMail/parts/logPlace";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const picture = () => document.querySelector<HTMLElement>('[data-testid="agent-mail-picture"]')!;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

async function show(width: number, height: number, scroller: HTMLElement | null = null) {
  jest.spyOn(Image, "getSize").mockImplementation(((_: string, done: (w: number, h: number) => void) => done(width, height)) as never);
  const held: number[] = [];
  await act(async () =>
    root.render(
      createElement(ThemeProvider, null,
        createElement(FilesContext.Provider, { value: fakeFiles() },
          createElement(NoteContext.Provider, { value: "note" },
            createElement(LogPlaceContext.Provider, { value: { hold: () => void held.push(1), box: () => scroller } },
              createElement(AttachedFiles, { files: [{ leaf: FAKE_PICTURE, name: "Ramp.png", picture: true }] as never }))))),
    ),
  );
  await settle();
  return held;
}

test("an opened picture is drawn in its own shape, and goes back", async () => {
  const held = await show(1600, 800);
  expect(picture().style.width).toBe("240px");
  await act(async () => picture().click());
  expect([picture().style.width, picture().style.aspectRatio]).toEqual(["640px", "2"]);
  expect(picture().getAttribute("aria-expanded")).toBe("true");
  // The log is told, so it does not go to its end for it.
  expect(held).toHaveLength(1);
  await act(async () => picture().click());
  expect(picture().style.width).toBe("240px");
});

test("a tall one is held to a height that leaves words around it", async () => {
  await show(400, 800);
  await act(async () => picture().click());
  expect(picture().style.width).toBe("240px");
});

test("it stays where it was pressed, and closing it puts the thread back", async () => {
  const scroller = document.createElement("div");
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 }) as DOMRect;
  await show(1600, 800, scroller);
  scroller.scrollTop = 100;
  const open = () => picture().getAttribute("aria-expanded") === "true";
  // It opens 40 lower than it was, as a picture beside it wraps under it.
  picture().getBoundingClientRect = () => ({ top: open() ? 240 : 200, bottom: open() ? 560 : 380 }) as DOMRect;
  await act(async () => picture().click());
  expect(scroller.scrollTop).toBe(140);
  await act(async () => picture().click());
  expect(scroller.scrollTop).toBe(100);
});

test("one that would be cut off comes up as far as its top allows", () => {
  const view = { top: 0, bottom: 600 };
  expect(scrollFor(200, { top: 200, bottom: 500 }, view)).toBe(0);
  expect(scrollFor(400, { top: 400, bottom: 720 }, view)).toBe(136);
  expect(scrollFor(100, { top: 100, bottom: 900 }, view)).toBe(84);
  expect(scrollFor(-50, { top: -50, bottom: 300 }, view)).toBe(-66);
});
