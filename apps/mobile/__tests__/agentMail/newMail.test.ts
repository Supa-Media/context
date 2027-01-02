/**
 * @jest-environment jsdom
 */

/**
 * The rail's Mail button counts what the new page's list counts, and asks for that list and nothing else.
 *
 * SABOTAGE: ask with `{}` in `useNewMail`, or read the older page's conversations before the flag is known, and the
 * second and third tests fail; drop the `turn` check in `askUnread` and the fifth does.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

let mockFlagged: boolean | undefined = true;
let mockAnswer: { status: number; body: unknown } | null = null;
const mockAsked: unknown[] = [];
const mockOlder: unknown[] = [];
jest.mock("../../features/flags/useFlag", () => ({ useFlagOnceKnown: () => mockFlagged }));
jest.mock("../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: "t" }) }));
jest.mock("../../../../packages/mail/screens/app/AgentMailPage", () => ({ AGENT_MAIL_APP_FLAG: "mail.agent-mail-app" }));
jest.mock("../../../../packages/mail/screens/page/useConversations", () => ({
  useConversations: (route: unknown) => {
    if (route !== undefined) mockOlder.push(route);
    return { fresh: route === undefined ? 0 : 7 };
  },
}));
jest.mock("../../../../packages/mail/screens/page/useMailNotes", () => ({
  mailNotesUrl: () => "https://gateway.test/files/mail",
  askMailGatewayFor: async ({ body }: { body: unknown }) => {
    mockAsked.push(body);
    return mockAnswer;
  },
}));

import type { MailRoute } from "../../../../packages/mail/screens/page/MailRouteContext";
import { askUnread, forgetAllUnread, forgetUnread, unreadIn, unreadOf, UNREAD_FIRST_MS, UNREAD_REFRESH_MS, UNREAD_TICK_MS } from "../../../../packages/mail/screens/page/unreadMail";
import { useNewMail } from "../../../../packages/mail/screens/page/useNewMail";

const chats = (...counts: number[]) => ({ status: 200, body: { chats: counts.map((n) => ({ chat: `c${n}`, unread: n > 0, unread_count: n })), first: false, next: null } });
const route = { open: false, workspaceId: "w1" } as unknown as MailRoute;
let root: Root;
let host: HTMLElement;
const Rail = ({ of }: { of: MailRoute }) => createElement("i", null, String(useNewMail(of)));
const draw = (of: MailRoute) => act(async () => root.render(createElement(Rail, { of })));
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  jest.useFakeTimers();
  mockFlagged = true;
  mockAnswer = chats(2, 0, 1);
  mockAsked.length = mockOlder.length = 0;
  forgetAllUnread();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

test("an answer's count is its rows' own, and nothing is new before anything was marked read", () => {
  expect(unreadIn(chats(2, 0, 1).body)).toBe(3);
  expect(unreadIn({ ...chats(4).body, first: true })).toBe(0);
  expect(unreadIn({ chats: [{ unread: true }, null, { unread: false, unread_count: 9 }] })).toBe(1);
  expect(unreadIn({ error: "not_object" })).toBeNull();
  expect(unreadIn(null)).toBeNull();
});

test("it asks for the new list, again every two minutes or so, and never for the older page's", async () => {
  await draw(route);
  expect(mockAsked).toEqual([]);
  await wait(UNREAD_FIRST_MS);
  expect(host.textContent).toBe("3");
  expect(mockAsked).toEqual([{ ask: "chats", view: "inbox" }]);
  mockAnswer = chats(0);
  await wait(UNREAD_REFRESH_MS + UNREAD_TICK_MS);
  expect(host.textContent).toBe("0");
  expect(mockAsked).toHaveLength(2);
  expect(mockOlder).toEqual([]);
});

test("nothing is asked until the flag is known, and the older page's count stays for a person without it", async () => {
  mockFlagged = undefined;
  await draw(route);
  await wait(UNREAD_REFRESH_MS);
  expect([mockAsked, mockOlder, host.textContent]).toEqual([[], [], "0"]);
  mockFlagged = false;
  await draw({ ...route });
  await wait(UNREAD_REFRESH_MS);
  expect([mockAsked.length, host.textContent]).toEqual([0, "7"]);
});

test("open, the page reads for itself; closed again, the count is asked for anew", async () => {
  await draw({ ...route, open: true });
  await wait(UNREAD_REFRESH_MS * 2);
  expect(mockAsked).toEqual([]);
  await draw(route);
  await wait(UNREAD_FIRST_MS);
  expect(host.textContent).toBe("3");
  // The page opened and closed: what was read there is not new any more, however young the last answer.
  act(() => forgetUnread("w1"));
  expect(host.textContent).toBe("0");
  mockAnswer = chats(1);
  await draw({ ...route, open: true });
  await draw(route);
  await wait(UNREAD_FIRST_MS);
  expect(host.textContent).toBe("1");
});

test("an answer from before the page opened is dropped, and a failed one leaves the count", async () => {
  let land: (answer: ReturnType<typeof chats>) => void = () => {};
  const early = askUnread("w1", () => new Promise((done) => (land = done)));
  forgetUnread("w1");
  land(chats(5));
  await early;
  expect(unreadOf("w1").count).toBe(0);
  await askUnread("w1", async () => chats(2));
  await askUnread("w1", async () => null, () => Date.now() + UNREAD_REFRESH_MS + 1);
  expect(unreadOf("w1").count).toBe(2);
});

test("a tab behind another asks nothing, and asks when it comes to the front", async () => {
  const seen = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await draw(route);
  await wait(UNREAD_REFRESH_MS);
  expect(mockAsked).toEqual([]);
  seen.mockReturnValue("visible");
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(host.textContent).toBe("3");
  seen.mockRestore();
});
