/**
 * @jest-environment jsdom
 */

/** Mail that waited goes when the device is back online, with Agent Mail closed (SUPA-290). */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockAt: "offline" | "online" = "offline";
jest.mock("../../features/offline/reachability", () => ({ useReachability: () => mockAt, knownOffline: () => mockAt === "offline" }));
jest.mock("../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: "fake" }) }));

import { useSendWaitingMail } from "../../features/console/liveConsole/useSendWaitingMail";
import { keepMail, waitingMail } from "../../features/offline/mailOutbox";

const mail = { chat: "ada--marlow", thread: "doc1:t_1", topic: "", text: "Larch." };
let root: Root;
const asked: Record<string, unknown>[] = [];
const Probe = () => (useSendWaitingMail("https://mail.invalid/mcp"), null);
const draw = async () => {
  await act(async () => root.render(createElement(Probe)));
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
};
/** The sender's code loads the first time something waits. */
const replies = async (count: number) => {
  const sent = () => asked.filter((each) => each.reply);
  for (let i = 0; i < 200 && sent().length < count; i += 1) await act(async () => void (await new Promise((done) => setTimeout(done, 10))));
  await draw();
  return sent();
};
const real = globalThis.fetch;
beforeEach(() => {
  localStorage.clear();
  asked.length = 0;
  mockAt = "offline";
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    asked.push(body);
    const answer = body.reply ? { ok: true, thread: mail.thread, chat: mail.chat, at: 1 } : { thread: { thread: mail.thread, chat: mail.chat, last_at: 1 }, messages: [], people: {}, next: null };
    return { status: 200, json: async () => answer };
  }) as unknown as typeof fetch;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  globalThis.fetch = real;
});

test("nothing is asked while offline; back online it is sent once, and what is written next goes too", async () => {
  const { id } = await keepMail("w1", "ada", mail);
  await draw();
  expect(asked).toEqual([]);
  mockAt = "online";
  await draw();
  // Each send carries its outbox id as its key, so the server drops a second copy (SUPA-490).
  expect(await replies(1)).toEqual([{ reply: { thread: mail.thread, text: "Larch.", key: id } }]);
  expect(await waitingMail("w1", "ada")).toEqual([]);
  await act(async () => void (await keepMail("w1", "ada", { ...mail, text: "And oak." })));
  expect(await replies(2)).toHaveLength(2);
});
test("with nothing waiting, nothing is asked", async () => {
  mockAt = "online";
  await draw();
  expect(asked).toEqual([]);
});
