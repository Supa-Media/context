/**
 * @jest-environment jsdom
 *
 * WITH THE CODE SPLIT ON, SEARCH IS ALREADY HERE WHEN IT IS OPENED (SUPA-435).
 *
 * Its chunk is fetched while the console is idle, and the first open draws it
 * in the same frame: nothing typed after the press goes to the note instead.
 *
 * SABOTAGE: drop the prefetch effect, or the `now` answer, and this fails.
 */
import { expect, jest, test } from "@jest/globals";
import { act, createElement, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Platform, Text } from "react-native";
import { fetchedOnIdle } from "../features/console/layout/ConsolePaletteEntry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("fetched on idle while closed, then drawn in the frame it is opened in", async () => {
  Platform.OS = "web";
  jest.useFakeTimers();
  const Search = () => createElement(Text, null, "search");
  const load = jest.fn(async () => Search as unknown as Awaited<ReturnType<Parameters<typeof fetchedOnIdle>[0]>>);
  const ConsolePalette = fetchedOnIdle(load) as ComponentType<{ paletteOpen: boolean }>;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (paletteOpen: boolean) => root.render(createElement(ConsolePalette, { paletteOpen }));

  act(() => draw(false));
  expect(load).not.toHaveBeenCalled();
  await act(async () => void (await jest.advanceTimersByTimeAsync(20_000)));
  expect(load).toHaveBeenCalledTimes(1);
  expect(host.textContent).toBe("");
  act(() => flushSync(() => draw(true)));
  expect(host.textContent).toBe("search");
  expect(load).toHaveBeenCalledTimes(1);

  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});
