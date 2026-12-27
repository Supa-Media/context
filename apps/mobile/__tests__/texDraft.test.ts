/**
 * @jest-environment jsdom
 *
 * WHAT IS HALF WRITTEN TO TEX IS STILL IN THE BOX ON THE WAY BACK. On a phone Tex is a page of Mail, gone once it is left.
 *
 * SABOTAGE: drop `keepTexDraft` from `TexChatComposer.tsx` and the first fails; drop `forgetTexDrafts` from
 * `offline/forget.ts` and the last does.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TexChatComposer } from "../features/tex/chat/TexChatComposer";
import { forgetTexDrafts, keepTexDraft, texDraft } from "../features/tex/chat/texDraft";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root | null = null;
const none = () => {};
const sent: string[] = [];
async function open(keep: string | undefined, edit: { id: string; text: string } | null = null) {
  root ??= createRoot(host);
  await act(async () => root!.render(createElement(TexChatComposer, { sending: false, disabled: false, reply: null, edit, onCancelReply: none, onCancelEdit: none, onSend: (text) => void sent.push(text), ...(keep === undefined ? {} : { keep }) })));
}
const leave = async () => {
  await act(async () => root!.unmount());
  root = null;
};
const box = () => host.querySelector("textarea")!;
const type = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  forgetTexDrafts();
  sent.length = 0;
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  if (root !== null) await leave();
  host.remove();
});

test("the words are there on the way back, in their own workspace only", async () => {
  await open("a");
  await type("Half for Tex");
  await leave();
  await open("b");
  expect(box().value).toBe("");
  await leave();
  await open("a");
  expect(box().value).toBe("Half for Tex");
});

test("sent, they are gone; and without a name nothing is kept", async () => {
  await open("a");
  await type("Send this");
  await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  expect(sent).toEqual(["Send this"]);
  await leave();
  await open("a");
  expect(box().value).toBe("");
  await leave();
  await open(undefined);
  await type("A bot's");
  await leave();
  expect(texDraft("a").text).toBe("");
});

test("an edit's words are not kept as a draft", async () => {
  await open("a", { id: "o1", text: "Move Friday's walk to 3" });
  expect(box().value).toBe("Move Friday's walk to 3");
  await leave();
  expect(texDraft("a").text).toBe("");
});

test("pictures and files are kept beside the words", () => {
  const picture = new Blob(["x"], { type: "image/png" });
  keepTexDraft("a", { text: "", pictures: [picture], files: [] });
  expect(texDraft("a").pictures).toEqual([picture]);
});

test("signing out, or leaving a workspace, forgets them", () => {
  const forget = readFileSync(join(__dirname, "../features/offline/forget.ts"), "utf8");
  expect(forget).toMatch(/forgetTexDrafts\(\);/);
  expect(forget).toMatch(/forgetTexDrafts\(workspaceId\);/);
});
