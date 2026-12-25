/**
 * @jest-environment jsdom
 */

/**
 * A picture in a message opens full size over the page (Dev, 2026-12-25: "why the heck would someone just want them to
 * get bigger"), and the thread under it stays as it was.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `fitted` not held to 1 → "never past its own size";
 *  2. Escape not taken on the way down → "Escape closes the picture and not the thread";
 *  3. the press on the picture let through → "a press on the picture itself".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { Image } from "react-native";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { useEscape } from "../../features/console/agentMail/data/useEscape";
import { FAKE_PICTURE, fakeFiles } from "../../features/console/agentMail/fake/files";
import { AttachedFiles } from "../../features/console/agentMail/parts/AttachedFiles";
import { FilesContext, NoteContext } from "../../features/console/agentMail/parts/filesPort";
import { fitted } from "../../features/console/agentMail/parts/PictureView";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
const press = async (id: string) => {
  await act(async () => find(id)!.click());
  await settle();
};
/** Escape as a browser sends it: down, then up unless nothing is there to hear it. */
const escape = async () => {
  for (const name of ["keydown", "keyup"]) await act(async () => void document.body.dispatchEvent(new KeyboardEvent(name, { key: "Escape", bubbles: true, cancelable: true })));
  await settle();
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

async function show(width: number, height: number) {
  jest.spyOn(Image, "getSize").mockImplementation(((_: string, done: (w: number, h: number) => void) => done(width, height)) as never);
  const page = { closed: 0 };
  const Page = () => (useEscape(() => ((page.closed += 1), true)), createElement(AttachedFiles, { files: [{ leaf: FAKE_PICTURE, name: "Ramp.png", picture: true }] as never }));
  const metrics = { frame: { x: 0, y: 0, width: 1400, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () =>
    root.render(
      createElement(SafeAreaProvider, { initialMetrics: metrics } as never,
        createElement(ThemeProvider, null, createElement(FilesContext.Provider, { value: fakeFiles() }, createElement(NoteContext.Provider, { value: "note" }, createElement(Page))))),
    ),
  );
  await settle();
  return page;
}

test("a press opens it over the page, and the one in the message stays as it was", async () => {
  await show(1600, 800);
  const was = find("agent-mail-picture")!.getAttribute("style");
  expect(find("agent-mail-picture")!.getAttribute("aria-label")).toBe("Ramp.png, open full size");
  await press("agent-mail-picture");
  expect(find("agent-mail-picture-view")!.textContent).toContain("Ramp.png");
  expect(host.contains(find("agent-mail-picture-view"))).toBe(false);
  expect(find("agent-mail-picture")!.getAttribute("style")).toBe(was);
  await press("agent-mail-picture-close");
  expect(find("agent-mail-picture-view")).toBeNull();
});

test("a press beside it closes it, and a press on the picture itself does not", async () => {
  await show(1600, 800);
  await press("agent-mail-picture");
  // The browser says how much room there is.
  const room = find("agent-mail-picture-beside")!.firstElementChild as unknown as { __reactLayoutHandler: (event: object) => void };
  await act(async () => room.__reactLayoutHandler({ nativeEvent: { layout: { width: 1000, height: 700 } } }));
  await press("agent-mail-picture-full");
  expect(find("agent-mail-picture-view")).not.toBeNull();
  await press("agent-mail-picture-beside");
  expect(find("agent-mail-picture-view")).toBeNull();
});

test("Escape closes the picture and not the thread, and the next one is the thread's", async () => {
  const page = await show(1600, 800);
  await press("agent-mail-picture");
  await escape();
  expect([find("agent-mail-picture-view"), page.closed]).toEqual([null, 0]);
  await escape();
  expect(page.closed).toBe(1);
});

test("it is as large as the window lets it, whole, and never past its own size", () => {
  const room = { width: 1000, height: 700 };
  expect(fitted({ width: 2000, height: 1000 }, room)).toEqual({ width: 1000, height: 500 });
  expect(fitted({ width: 700, height: 1400 }, room)).toEqual({ width: 350, height: 700 });
  expect(fitted({ width: 40, height: 40 }, room)).toEqual({ width: 40, height: 40 });
});
