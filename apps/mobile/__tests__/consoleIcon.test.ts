/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect, type EffectCallback } from "react";
import { createRoot } from "react-dom/client";
import { gatewayNoteIcon } from "../features/console/files/gatewayNoteIcon";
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
const pen = { fillRect: jest.fn(), fillText: jest.fn(), drawImage: jest.fn() };
beforeEach(() => {
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as unknown as CanvasRenderingContext2D);
  jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    return "data:image/png;base64," + this.width;
  });
  Object.defineProperties(HTMLImageElement.prototype, {
    decode: { configurable: true, value: async () => {} },
    naturalWidth: { configurable: true, value: 800 },
    naturalHeight: { configurable: true, value: 600 },
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  document.head.innerHTML = "";
});

test("a note or folder gets its own local tab and touch icon, then releases both", async () => {
  document.head.innerHTML = '<link rel="icon" href="/favicon.ico">';
  const root = createRoot(document.createElement("div"));
  const visit = async (icon: string | null) => act(async () => root.render(createElement(Probe, { icon })));
  await visit("📚");
  expect(pen.fillText).toHaveBeenCalledWith("📚", 90, 96, 160);
  expect(tab()).toBe("data:image/png;base64,32");
  expect(touch()).toBe("data:image/png;base64,180");
  mockLoad.mockResolvedValueOnce("data:image/png;base64,BBBB");
  await visit(":sunday:");
  expect(mockLoad).toHaveBeenCalledWith("sunday");
  expect(tab()).toBe("data:image/png;base64,32");
  expect(touch()).toBe("data:image/png;base64,180");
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
  expect(pen.drawImage).toHaveBeenCalledWith(expect.objectContaining({ src: photo }), 100, 0, 600, 600, 0, 0, 180, 180);
  expect(tab()).toBe("data:image/png;base64,32");
  expect(touch()).toBe("data:image/png;base64,180");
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
  expect(pen.drawImage).toHaveBeenCalledWith(expect.objectContaining({ src: fallback }), 100, 0, 600, 600, 0, 0, 32, 32);
  let resolve!: (src: string) => void;
  loadImage.mockReturnValueOnce(new Promise<string>(done => { resolve = done; }));
  await visit(note.replace("icon.png", "later.png"));
  await visit("");
  await act(async () => resolve(photo));
  expect(tab()).toBeUndefined();
  expect(touch()).toBeUndefined();
  act(() => root.unmount());
});

test("a capitalized property replaces the shell touch icon and releases its local manifest", async () => {
  const root = createRoot(document.createElement("div"));
  document.head.innerHTML = '<link rel="apple-touch-icon" href="/apple-touch-icon.png">';
  const revoke = jest.fn();
  const create = jest.fn(() => "blob:local");
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
  loadImage.mockResolvedValueOnce("data:image/png;base64,AAAA");
  const baseline = "---\nFavicon: upload-59389b7b12bc87bc.png\n---";
  await act(async () => root.render(createElement(Probe, { icon: null, baseline })));
  expect(loadImage).toHaveBeenCalledWith("upload-59389b7b12bc87bc.png");
  expect(touch()).toBe("data:image/png;base64,180");
  expect(document.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe("blob:local");
  act(() => root.unmount());
  expect(touch()).toBe("/apple-touch-icon.png");
  expect(document.querySelector('link[rel="manifest"]')).toBeNull();
  expect(revoke).toHaveBeenCalledWith("blob:local");
  Reflect.deleteProperty(URL, "createObjectURL");
  Reflect.deleteProperty(URL, "revokeObjectURL");
});

test("a live note reads its icon through the same workspace gateway and respects a refusal", async () => {
  const root = createRoot(document.createElement("div"));
  const loadNoteIcon = gatewayNoteIcon("https://gateway.test/mcp", async () => "test");
  const original = globalThis.fetch;
  const ask = jest.fn<typeof fetch>();
  globalThis.fetch = ask as typeof fetch;
  const visit = (leaf: string) => {
    function LiveNote() {
      const path = "areas/weekly.md";
      const baseline = `---\nfavicon: ${leaf}\n---\n# Weekly`;
      useConsoleIcon(null, path, { editor: { ...emptyEditor, path, baseline }, loadImage, loadNoteIcon: loadNoteIcon! });
      return null;
    }
    return act(async () => root.render(createElement(LiveNote)));
  };
  try {
    loadImage.mockClear();
    ask.mockResolvedValueOnce({ status: 200, blob: async () => ({
      type: "image/webp", arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }) } as unknown as Response);
    await visit("portrait.webp");
    expect(ask).toHaveBeenCalledWith("https://gateway.test/files/attachment", expect.objectContaining({
      method: "POST", body: JSON.stringify({ note: "areas/weekly.md", leaf: "portrait.webp" }),
      headers: expect.objectContaining({ authorization: "Bearer test" }),
    }));
    expect(pen.drawImage).toHaveBeenCalledWith(expect.objectContaining({ src: "data:image/webp;base64,AQID" }), 100, 0, 600, 600, 0, 0, 32, 32);
    expect(touch()).toBe("data:image/png;base64,180");
    ask.mockResolvedValueOnce({ status: 404 } as Response);
    await visit("missing.png");
    expect(touch()).toBeUndefined();
    expect(tab()).toBeUndefined();
    expect(loadImage).not.toHaveBeenCalled();
  } finally {
    globalThis.fetch = original;
    act(() => root.unmount());
  }
});
