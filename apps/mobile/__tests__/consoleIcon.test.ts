/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect, type EffectCallback } from "react";
import { createRoot } from "react-dom/client";
import { emptyEditor } from "../features/console/files/editor";
import { useConsoleIcon } from "../features/console/useConsoleIcon.web";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockLoad = jest.fn<(name: string) => Promise<string | null>>();
jest.mock("../features/console/emoji/context", () => ({ useCustomEmoji: () => ({ load: mockLoad }) }));
jest.mock("expo-router", () => ({
  useFocusEffect: (fn: EffectCallback) => (require("react") as { useEffect: typeof useEffect }).useEffect(fn, [fn]),
}));

const loadImage = jest.fn<(leaf: string) => Promise<string | null>>();
function Probe({ icon, baseline = "", path = "weekly.md" }: { icon: string | null; baseline?: string; path?: string }) {
  useConsoleIcon(icon, path, { editor: { ...emptyEditor, path: "weekly.md", baseline }, loadImage });
  return null;
}
const tab = () => document.querySelector('link[rel="icon"]')?.getAttribute("href");
const touch = () => document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href");
afterEach(() => {
  jest.restoreAllMocks();
  document.head.innerHTML = "";
});

test("a note or folder gets its own local tab and touch icon, then releases both", async () => {
  document.head.innerHTML = '<link rel="icon" href="/favicon.ico">';
  const root = createRoot(document.createElement("div"));
  const visit = async (icon: string | null) => act(async () => root.render(createElement(Probe, { icon })));
  const pen = { fillRect: jest.fn(), fillText: jest.fn() };
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as unknown as CanvasRenderingContext2D);
  jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AAAA");
  await visit("📚");
  expect(pen.fillText).toHaveBeenCalledWith("📚", 90, 96, 160);
  expect(tab()).toBe("data:image/png;base64,AAAA");
  expect(touch()).toBe(tab());
  mockLoad.mockResolvedValueOnce("data:image/png;base64,BBBB");
  await visit(":sunday:");
  expect(mockLoad).toHaveBeenCalledWith("sunday");
  expect(tab()).toBe("data:image/png;base64,BBBB");
  expect(touch()).toBe(tab());
  await visit(null);
  expect(tab()).toBe("/favicon.ico");
  expect(touch()).toBeUndefined();
  let finish!: (href: string) => void;
  mockLoad.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve; }));
  await visit(":late:");
  act(() => root.unmount());
  await act(async () => finish("data:image/png;base64,CCCC"));
  expect(tab()).toBe("/favicon.ico");
  expect(touch()).toBeUndefined();
});

test("saved frontmatter overrides Set icon only on its own note", async () => {
  const root = createRoot(document.createElement("div"));
  const visit = async (baseline: string, path = "weekly.md", icon: string | null = null) =>
    act(async () => root.render(createElement(Probe, { icon, baseline, path })));
  const photo = "data:image/png;base64,AAAA";
  const fallback = "data:image/png;base64,BBBB";
  const note = "---\nimage: cover.jpg\nfavicon: icon.png\n---\n# Weekly";
  loadImage.mockResolvedValueOnce(photo);
  await visit(note, "weekly.md", ":book:");
  expect(loadImage).toHaveBeenCalledWith("icon.png");
  expect(tab()).toBe(photo);
  expect(touch()).toBe(photo);
  await visit(note, "other.md");
  expect(tab()).toBeUndefined();
  expect(touch()).toBeUndefined();
  await visit("favicon: icon.png");
  await visit("---\nfavicon: https://example.com/icon.png\n---");
  await visit("---\nfavicon: ../icon.png\n---");
  expect(loadImage).toHaveBeenCalledTimes(1);
  loadImage.mockResolvedValueOnce(null);
  mockLoad.mockResolvedValueOnce(fallback);
  await visit(note, "weekly.md", ":book:");
  expect(tab()).toBe(fallback);
  expect(touch()).toBe(fallback);
  let resolve!: (src: string) => void;
  loadImage.mockReturnValueOnce(new Promise<string>(done => { resolve = done; }));
  await visit(note.replace("icon.png", "later.png"));
  await visit("");
  await act(async () => resolve(photo));
  expect(tab()).toBeUndefined();
  expect(touch()).toBeUndefined();
  act(() => root.unmount());
});
