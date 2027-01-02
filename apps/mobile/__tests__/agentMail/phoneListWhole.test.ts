/** @jest-environment jsdom */
/**
 * The phone's Mail list is drawn once the chats and what waits on the reader are both in (`PhoneMailList.tsx`): asks
 * landing after the chats pushed every one of them down.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `asks` left out of `whole` → "waits for the asks";
 *  2. the footer's `Loading` taken away → "asked again".
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { peopleMail } from "../../../../packages/mail/screens/app/fake/pinned";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { PhoneShellProvider, type PhoneShellApi } from "../../features/console/phoneShell/PhoneShellContext";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = (ms = 60) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const open = async (mail: ReturnType<typeof peopleMail>) => {
  const shell = { setMailList: () => {} } as unknown as PhoneShellApi;
  await act(async () => {
    const page = createElement(MailApp, { ports: fakePorts(mail, { Tex: () => null }), onBack: () => {} });
    root.render(createElement(SafeAreaInsetsContext.Provider, { value: { top: 0, bottom: 0, left: 0, right: 0 } }, createElement(ThemeProvider, null, createElement(PhoneShellProvider, { value: shell }, page))));
  });
  await settle();
};

beforeEach(() => {
  for (const [key, value] of [["clientWidth", 390], ["clientHeight", 844]] as const) Object.defineProperty(document.documentElement, key, { configurable: true, value });
  act(() => void window.dispatchEvent(new Event("resize")));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  localStorage.clear();
  act(() => root.unmount());
  document.body.innerHTML = "";
});

test("waits for the asks, under its title, and then draws both at once", async () => {
  const mail = peopleMail(0);
  const asks = mail.api.asks.bind(mail.api);
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  mail.api.asks = (async (...args: Parameters<typeof asks>) => (await held, asks(...args))) as typeof asks;
  await open(mail);
  expect(find("mail-list-page-loading")).not.toBeNull();
  expect(find("agent-mail-rows")).toBeNull();
  expect(find("agent-mail-list")!.textContent).toContain("Mail");
  expect(find("agent-mail-find")).not.toBeNull();
  await act(async () => answer());
  await settle();
  expect(find("mail-list-page-loading")).toBeNull();
  expect(find("agent-mail-rows")!.textContent).toContain("Waiting on you");
});

test("asked again after it failed, it says it is being read", async () => {
  const mail = peopleMail(0);
  let asked = 0;
  mail.api.chats = (() => ((asked += 1) === 1 ? Promise.reject(new Error("offline")) : new Promise(() => {}))) as never;
  await open(mail);
  const again = [...document.querySelectorAll<HTMLElement>('[role="button"],[role="link"],button,a')].find((each) => each.textContent === "Try again")!;
  await act(async () => again.click());
  await settle();
  expect(find("agent-mail-rows")!.querySelector('[aria-busy="true"]')).not.toBeNull();
});
