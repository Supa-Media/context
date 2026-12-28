/**
 * @jest-environment jsdom
 *
 * WHAT IS BEING SAID TO TEX STAYS WHEN ITS PAGE GOES. On a phone Tex is a page of Mail, taken away with it; the shell
 * keeps the chat (`texHome.tsx`). Through the real chat and page, with only the gateway made up.
 *
 * SABOTAGE: make `TexChatTab` draw its own chat (`home = null`) and every test but the last two fails; drop the
 * `Object.assign(box, …)` of `TexChatComposer.tsx` and the draft's and the edit's fail; put `!hasWords` back alone in
 * `micKey` and the picture's fails.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

let mockRows: unknown[] = [];
let mockVersion = 0;
/** What a send answers: at once, or once `mockLand` is called. */
let mockSend: () => Promise<{ status: number; body: unknown; contentType: string } | null>;
const mockSent: string[] = [];
jest.mock("../features/tex/chat/appChatRequest", () => ({
  chatPoster: () => async (body: { op: string; since?: string | null; text?: string }) => {
    if (body.op === "send") return mockSent.push(body.text ?? ""), mockSend();
    if (body.op === "wait" && body.since === `d${mockVersion}`) await new Promise(() => {});
    return { status: 200, body: { rows: mockRows, digest: `d${mockVersion}` }, contentType: "application/json" };
  },
}));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: "fake" }) }));

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { forgetRememberedChats } from "../features/tex/chat/appChatView";
import { TexChatComposer } from "../features/tex/chat/TexChatComposer";
import { TexChatTab } from "../features/tex/chat/TexChatTab";
import { TexHomeProvider, type TexBox } from "../features/tex/chat/texHome";
import type { DictationEngine } from "../features/voice/engine";

let root: Root;
let host: HTMLElement;
const pause = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
async function page(open: boolean, homed = true, extra: object = {}) {
  const chat = open ? createElement(TexChatTab, { workspaceId: "ws-1", endpoint: "https://mcp.context.test/mcp", ...extra }) : null;
  await act(async () => root.render(homed ? createElement(TexHomeProvider, null, chat) : chat));
  await pause();
}
const box = () => host.querySelector("textarea")!;
const type = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
const enter = async () => {
  await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  await pause();
};

beforeEach(() => {
  forgetRememberedChats();
  mockRows = [{ id: "o1", who: "me", kind: "text", text: "Move the walk to 3", at: Date.now() - 60_000, editable: true }];
  mockVersion += 1;
  mockSent.length = 0;
  mockSend = async () => null;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test("words half written are in the box on the way back, and gone once sent", async () => {
  mockSend = async () => ({ status: 200, body: { msgId: "m1" }, contentType: "application/json" });
  await page(true);
  await type("Half for Tex");
  await page(false);
  expect(host.querySelector("textarea")).toBeNull();
  await page(true);
  expect(box().value).toBe("Half for Tex");
  await enter();
  expect(mockSent).toEqual(["Half for Tex"]);
  await page(false);
  await page(true);
  expect(box().value).toBe("");
});

test("a text that did not go still says so on the way back, and goes again from there", async () => {
  await page(true);
  await type("Book the crane");
  await enter();
  await page(false);
  await page(true);
  expect(host.textContent).toContain("Book the crane");
  const again = [...host.querySelectorAll<HTMLElement>('[role="button"], button')].find((each) => /send again/i.test(each.textContent ?? ""))!;
  await act(async () => again.click());
  await pause();
  expect(mockSent).toEqual(["Book the crane", "Book the crane"]);
});

test("a text that fails after its page has gone says so on the way back", async () => {
  let land = () => {};
  mockSend = () => new Promise((done) => (land = () => done(null)));
  await page(true);
  await type("Book the crane");
  await enter();
  await page(false);
  await act(async () => land());
  await pause();
  await page(true);
  expect(host.textContent).toMatch(/Book the crane/);
  expect(host.textContent).toMatch(/send again/i);
});

test("without a home the page keeps its own chat, and so does one about a note", async () => {
  await page(true, false);
  await type("On a computer");
  await page(false, false);
  await page(true, false);
  expect(box().value).toBe("");
  await page(false);
  await page(true, true, { aboveBox: () => null });
  await type("About this note");
  await page(false);
  await page(true);
  expect(box().value).toBe("");
});

test("an open edit comes back with its words as they were left, and a picture alone has a Send key on a phone", async () => {
  const none = () => {};
  const engine = { available: true, unavailable: "", open: none, finalize: none, abandon: none } as unknown as DictationEngine;
  const kept: TexBox = { text: "", pictures: [], files: [], reply: null, edit: null };
  const edit = { id: "o1", text: "Move the walk to 3" };
  const draw = (props: object) => act(async () => root.render(createElement(TexChatComposer, { sending: false, disabled: false, reply: null, edit: null, onCancelReply: none, onCancelEdit: none, onSend: none, dictationEngine: engine, box: kept, ...props })));
  await draw({ edit });
  expect(box().value).toBe("Move the walk to 3");
  kept.edit = edit;
  await type("Move the walk to 4");
  await act(async () => root.render(null));
  await draw({ edit });
  expect(box().value).toBe("Move the walk to 4");
  await act(async () => root.render(null));
  Object.assign(kept, { text: "", edit: null, pictures: [new Blob(["x"], { type: "image/png" })] });
  (globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: false, addEventListener: none, removeEventListener: none });
  await draw({});
  expect(host.querySelector('[aria-label="Send"]')).not.toBeNull();
  delete (globalThis as { matchMedia?: unknown }).matchMedia;
});
