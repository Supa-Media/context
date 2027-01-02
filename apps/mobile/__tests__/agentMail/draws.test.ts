/**
 * @jest-environment jsdom
 */

/**
 * What a press in Agent Mail draws again (SUPA-292). Every press used to draw every row of both lists, 0.3 seconds of
 * a preview's press; `speed.test.ts` can't see that, because its clock leaves drawing out.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - give `AskLine` or `ChatLine` a function made in the render, or drop its `memo`, and "draws only" fails;
 *  - return a new object from `useAskActs` each time and "draws only" fails;
 *  - return a new map from `meet` for people already known and "a read that says nothing new" fails;
 *  - draw the list somewhere else once a thread is beside it (`MailApp`) and "draws only" fails;
 *  - start `useRows` at every row and "a screenful first" fails.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";

const drawn: string[] = [];
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));
jest.mock("../../features/design/components/PressRow", () => {
  const real = jest.requireActual("../../features/design/components/PressRow") as { PressRow: (props: { testID?: string }) => unknown };
  return { ...real, PressRow: (props: { testID?: string }) => (drawn.push(props.testID ?? ""), real.PressRow(props)) };
});

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { FIRST_ROWS } from "../../../../packages/mail/screens/app/data/useRows";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { manyThreads } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { ME } from "../../../../packages/mail/screens/app/fake/people";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
let mail: FakeMail;
const waiting = (on: boolean) => ((globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = on);
const ids = (start: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${start}"]`)].map((each) => each.dataset.testid!);
const asks = () => ids("agent-mail-ask-").filter((each) => !/-(answer|close|when|more|pick|box)$/.test(each));
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const click = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
async function press(id: string) {
  await settle();
  drawn.length = 0;
  await act(async () => click(id));
  await settle();
}
/** How many different rows of a list were drawn since the press. */
const again = (start: string) => new Set(drawn.filter((each) => each.startsWith(start) && !each.endsWith("-pick"))).size;

beforeEach(async () => {
  waiting(true);
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mail = fakeMail({ threads: manyThreads(60).map((each, at) => (at < 30 ? { ...each, waiting_on: ME, closed: false } : each)) });
  const ports = fakePorts(mail);
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports, onBack: () => {} }))));
  await settle();
});
afterEach(() => {
  waiting(true);
  act(() => root.unmount());
  host.remove();
});

test("a press draws only the rows it changes: the one pressed and the one left", async () => {
  expect(asks().length).toBeGreaterThan(FIRST_ROWS);
  const list = host.querySelector('[data-testid="agent-mail-topics"]');
  await press(asks()[0]!);
  // The same list, so it is still scrolled to where it was.
  expect(host.querySelector('[data-testid="agent-mail-topics"]')).toBe(list);
  // The first opens a thread beside the list, which makes each row narrower; the chats have nothing to say about it.
  expect(again("agent-mail-chat-")).toBe(0);
  await press(asks()[1]!);
  expect(again("agent-mail-ask-")).toBeLessThanOrEqual(2);
  const chats = ids("agent-mail-chat-");
  await press(chats[0]!);
  expect(again("agent-mail-chat-")).toBe(1);
  await press(chats[1]!);
  expect(again("agent-mail-chat-")).toBe(2);
});

test("a read that says nothing new about anyone draws no ask again", async () => {
  await settle();
  drawn.length = 0;
  const chat = ids("agent-mail-chat-")[0]!.replace("agent-mail-chat-", "");
  await act(async () => void mail.push({ t: "mail", chat, thread: "nobody-has-this", at: new Date().toISOString(), what: "seen" }));
  await settle();
  expect(again("agent-mail-ask-")).toBe(0);
});

test("Asks draws a screenful first, and the rest straight after", async () => {
  await press(ids("agent-mail-chat-")[0]!);
  expect(asks()).toHaveLength(0);
  waiting(false);
  flushSync(() => click("agent-mail-asks"));
  expect(asks()).toHaveLength(FIRST_ROWS);
  waiting(true);
  await settle();
  expect(asks().length).toBeGreaterThan(FIRST_ROWS);
});
