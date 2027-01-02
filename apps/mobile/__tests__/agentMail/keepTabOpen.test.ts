/**
 * @jest-environment jsdom
 */

/**
 * What the page says when the device is full (SUPA-292): a message only this tab holds is lost with the tab, so the
 * page says to keep it open, and one that can't be kept at all says when to send it.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `tabOnly` no longer passed to `unsentWords` or `refusedWords` in `parts/Message.tsx` → "a message only this tab holds";
 *  2. `OFFLINE_AND_FULL` back to `NOT_SENT` in `useOutgoing.ts` → "offline on a full device".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import type { Outgoing } from "../../../../packages/mail/screens/app/data/types";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { fakeOutbox, fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import type { MailPorts } from "../../../../packages/mail/screens/app/ports";
import { ThemeProvider } from "../../features/design/theme";

const FIRST = FAKE_THREADS.find((each) => each.topic.includes("Which timber"))!;
let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));

/** The first thread, open. */
async function show(more: (mail: ReturnType<typeof fakeMail>) => Partial<MailPorts>): Promise<void> {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const mail = fakeMail({ threads: FAKE_THREADS });
  const ports = { ...fakePorts(mail), ...more(mail) };
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports, onBack: () => {} }))));
  await settle();
  // From its chat: an ask with an answer on its way is no longer listed.
  for (const id of [`agent-mail-chat-${FIRST.chat}`, `agent-mail-topic-${FIRST.thread}`]) {
    await act(async () => void find(id)!.click());
    await settle();
  }
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("a message only this tab holds says to keep it open, on its way and once refused", async () => {
  const one: Outgoing = { id: "no", at: "2026-06-16T17:40:00.000Z", chat: FIRST.chat, thread: FIRST.thread, topic: "", text: "Larch.", problem: "Not now.", tabOnly: true };
  await show((mail) => ({ outbox: fakeOutbox(mail.api, mail.now, [one, { ...one, id: "going", problem: null }]) }));
  expect(host.textContent).toContain("Didn’t send. Not now. Keep this tab open until you send it again.");
  expect(find("agent-mail-unsent")!.textContent).toBe("Sending. Keep this tab open until it goes.");
});

test("offline on a full device, a reply stays in the box and the page says when to send it", async () => {
  await show((mail) => ({ offline: true, outbox: { ...fakeOutbox(mail.api, mail.now), add: () => Promise.reject(new Error("this device is full")) } }));
  const field = find("agent-mail-words") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Larch.");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void find("agent-mail-send")!.click());
  await settle();
  expect(find("agent-mail-say")!.textContent).toBe("You’re offline and this device is full. Send this when you’re back online.");
  expect((find("agent-mail-words") as HTMLTextAreaElement).value).toBe("Larch.");
});
