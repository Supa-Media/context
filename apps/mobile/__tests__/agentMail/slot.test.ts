/**
 * @jest-environment jsdom
 */

/** Agent Mail opens from the mail slot: the new page for a person on the flag, the older page for everyone else. */

import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

let mockFlagged: boolean | undefined = false;
const mockGiven: Record<string, unknown>[] = [];
jest.mock("../../features/flags/useFlag", () => ({
  useFlagWhereConnected: (flag: string) => flag === "mail.agent-mail-app" && mockFlagged === true,
  useFlagOnceKnown: (flag: string) => flag === "mail.agent-mail-app" && mockFlagged,
}));
jest.mock("../../../../packages/mail/screens/page/MailPage", () => ({ MailPage: () => "older page" }));
jest.mock("../../../../packages/mail/screens/app/live/LiveAgentMail", () => ({
  LiveAgentMail: (props: Record<string, unknown>) => {
    mockGiven.push(props);
    return "new page";
  },
}));

import { MailRouteProvider, type MailRoute } from "../../../../packages/mail/screens/page/MailRouteContext";
import { useMailFillsWindow } from "../../../../packages/mail/screens/app/fillsWindow";
import { useMailSlot } from "../../../../packages/mail/screens/page/MailSlot";

const route = { open: true, workspaceId: "w1", me: "@ada", closeMail: () => {} } as unknown as MailRoute;
const presence = { room: "one" } as never;
const Slot = () => createElement("div", null, useMailSlot(false, () => {}, { presence }));
afterEach(() => void (document.body.innerHTML = ""));

async function drawn(of: MailRoute): Promise<string | null> {
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    createRoot(host).render(createElement(MailRouteProvider, { value: of }, createElement(Slot)));
    await new Promise((done) => setTimeout(done, 20));
  });
  return host.textContent;
}

test("off, or in a fixture, the older page is drawn and none of the new one is read", async () => {
  mockFlagged = false;
  expect(await drawn(route)).toBe("older page");
  mockFlagged = true;
  expect(await drawn({ ...route, fixture: {} as never })).toBe("older page");
  expect(mockGiven).toEqual([]);
});

test("before the flag is known neither page is drawn, so the older one's slow read never goes out", async () => {
  mockFlagged = undefined;
  expect(await drawn(route)).toBe("");
  expect(mockGiven).toEqual([]);
});

test("on, the new page is drawn with the open note's room", async () => {
  mockFlagged = true;
  expect(await drawn(route)).toBe("new page");
  expect(mockGiven[0]).toMatchObject({ route, presence });
});

test("it fills the window only while the new page is what is drawn", async () => {
  const fills = async (of: MailRoute | undefined): Promise<string | null> => {
    const host = document.body.appendChild(document.createElement("div"));
    const Ask = () => createElement("i", null, String(useMailFillsWindow(of)));
    await act(async () => createRoot(host).render(createElement(Ask)));
    return host.textContent;
  };
  mockFlagged = true;
  expect([await fills(route), await fills({ ...route, open: false }), await fills({ ...route, fixture: {} as never }), await fills(undefined)]).toEqual(["true", "false", "false", "false"]);
  mockFlagged = false;
  expect(await fills(route)).toBe("false");
});
