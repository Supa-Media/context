/**
 * @jest-environment jsdom
 */

/**
 * The page's store is made again when who the reader is, or their role, is known a moment later (`useLivePorts`
 * `saved`). What is open must be read by the new one too: it showed "Loading" and never asked.
 *
 * Sabotage, each confirmed to fail a case here (`MailApp.tsx`, the effect on `store`):
 *  - drop its `watch` and "a thread that is open" fails;
 *  - drop its `openThreads` and "a chat that is open" fails.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakePorts, fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${id}"]`)];
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function press(id: string, words: string) {
  const node = all(id).find((each) => each.textContent!.includes(words))!;
  await act(async () => void node.click());
  await settle();
}
async function draw(mail: FakeMail, more: Parameters<typeof fakePorts>[1]) {
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, more), onBack: () => {} }))));
  await settle();
}

beforeEach(() => {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("a thread that is open when the store is made again is read by the new one", async () => {
  const mail = fakeMail();
  await draw(mail, { saved: null });
  await press("agent-mail-chat-", "Marlow");
  await press("agent-mail-topic-", "Winch parts");
  expect(host.textContent).toContain("The winch parts came this morning");
  await draw(mail, { saved: fakeSaved() });
  expect(host.textContent).toContain("The winch parts came this morning");
  // Its chat's topics are a step back, read by the new store too.
  await press("agent-mail-to-topics", "");
  expect(all("agent-mail-topic-").length).toBeGreaterThan(0);
});

test("a chat that is open is read by the new one, one too far down to be read ahead included", async () => {
  const mail = fakeMail();
  await draw(mail, { saved: null });
  await press("agent-mail-chat-", "Marlow");
  // Nothing is read ahead for it this time.
  mail.api.several = async () => ({});
  const { chats } = mail.api;
  mail.api.chats = async (view, next) => ({ ...(await chats(view, next)), chats: [] });
  await draw(mail, { saved: fakeSaved() });
  expect(all("agent-mail-topic-").some((each) => each.textContent!.includes("Winch parts"))).toBe(true);
});
