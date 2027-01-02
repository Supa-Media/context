/**
 * @jest-environment jsdom
 */

/**
 * PERMISSION PROMPTS IN AGENT MAIL'S ASKS (SUPA-292), over made-up mail: what is listed, what it says, how one is
 * answered, and that only this page ever has them.
 *
 * Checked by breaking it: `expiresAt` not looked at in `waitingAt`, `heldIn` not looked at in `promptsOf`, the count
 * without the prompts, and the rows shown only once the asks have loaded, each fails the test named for it.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import type { ApprovalsView } from "../../features/approvals/useApprovals";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { promptsOf, waitingAt } from "../../../../packages/mail/screens/app/data/prompts";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_NOW } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts, fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { FAKE_APPROVALS, FAKE_HELD, FAKE_TEXTS } from "../../../../packages/mail/screens/app/fake/prompts";
import { ThemeProvider } from "../../features/design/theme";
import { NOTHING_WAITING } from "../approvalsFixture";

let root: Root;
let host: HTMLElement;
const decide = jest.fn();
const relist = jest.fn();
const VIEW: ApprovalsView = { ...NOTHING_WAITING, items: FAKE_APPROVALS, texts: FAKE_TEXTS, heldIn: (id) => FAKE_HELD[id] ?? null, decide, relist };

const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const rows = () => [...host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-prompt-"][aria-label*="Needs your OK"]')].map((each) => each.getAttribute("aria-label")!);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function press(id: string) {
  await act(async () => find(id)!.click());
  await settle();
}
async function show({ view = VIEW, shown = "w-team", width = 1400, mail = fakeMail(), now = FAKE_NOW, ...more }: { view?: ApprovalsView; shown?: string; width?: number; mail?: FakeMail; now?: number } & Omit<NonNullable<Parameters<typeof fakePorts>[1]>, "now"> = {}) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const ports = { ...fakePorts(mail, { Tex: () => null, ...more }), now: () => now, prompts: promptsOf(view, shown, "w-own") };
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports, onBack: () => {} }))));
  await settle();
}
beforeEach(() => {
  decide.mockClear();
  relist.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("they come first under Your turn, in plain words, and are counted: only the shown workspace's", async () => {
  await show();
  expect(rows()).toEqual([
    expect.stringMatching(/^Share Slipway plan with anyone who has the link\. Needs your OK · Claude Desktop\. /),
    expect.stringMatching(/^Email to Orla: Timber for the ramp\. Needs your OK · ChatGPT\. /),
  ]);
  const text = find("agent-mail-topics")!.textContent!;
  expect(text.indexOf("Your turn")).toBeLessThan(text.indexOf("Share Slipway plan"));
  expect(text).not.toContain("Mooring fees");
  expect(text.indexOf("Email to Orla")).toBeLessThan(text.indexOf("Which timber"));
  expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 8 waiting on you");
});

test("in the person's own workspace are its own and what Tex asked in their chat, and none of the team's", async () => {
  await show({ shown: "w-own" });
  expect(rows()).toEqual([expect.stringMatching(/^Email to Harbor Office: Mooring fees for June\. Needs your OK · Tex\. /), expect.stringMatching(/Garden shed.*Needs your OK · Claude Desktop\. /)]);
  expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 8 waiting on you");
});

test("one answered in the Tex chat for another workspace is not this page's, and their own not answering is not said here", () => {
  const decided = [{ approval: FAKE_APPROVALS[2]!, outcome: "approved" as const, note: null }];
  const view = { ...VIEW, decided, ownFailed: true };
  expect([promptsOf(view, "w-team", "w-own").settled("p3"), promptsOf(view, "w-team", "w-own").failed]).toEqual([null, false]);
  expect([promptsOf(view, "w-own", "w-own").settled("p3")?.state, promptsOf(view, "w-own", "w-own").failed]).toEqual(["approved", true]);
});

test("one from any other workspace is not listed", () => {
  const port = promptsOf({ ...VIEW, heldIn: () => "w-third" }, "w-team", "w-own");
  expect(port.waiting).toEqual([]);
});

test("one that ran out is not listed or counted", async () => {
  expect(waitingAt(promptsOf(VIEW, "w-team", "w-own").waiting, FAKE_APPROVALS[0]!.expiresAt)).toEqual([]);
  await show({ now: FAKE_APPROVALS[0]!.expiresAt });
  expect(rows()).toEqual([]);
  expect(find("agent-mail-asks")!.getAttribute("aria-label")).toBe("Needs you, 6 waiting on you");
});

test("one opens beside the list with what would happen, and its answer is the approvals' own", async () => {
  await show();
  await press("agent-mail-prompt-p2");
  const pane = find("agent-mail-prompt")!;
  expect(find("agent-mail-prompt-p2")!.textContent).toContain("ChatGPT");
  expect(find("agent-mail-prompt-p2")!.getAttribute("aria-label")).toContain("Needs your OK");
  expect(pane.textContent).toContain("twelve larch boards");
  expect(decide).not.toHaveBeenCalled();
  await press("tex-approval-approve-p2");
  expect(decide.mock.calls).toEqual([["p2", "approve"]]);
});

test("one answered elsewhere leaves the list, and what is open says it is no longer waiting", async () => {
  await show();
  await press("agent-mail-prompt-p2");
  await show({ view: { ...VIEW, items: [FAKE_APPROVALS[0]!] } });
  expect(rows()).toHaveLength(1);
  expect(find("agent-mail-prompt")!.textContent).toContain("No longer waiting");
  expect(find("agent-mail-prompt")!.textContent).not.toContain("needs your OK");
  expect(find("tex-approval-approve-p2")).toBeNull();
});

test("what Tex asked opens Tex's chat, where it is answered, and coming back asks again", async () => {
  await show({ shown: "w-own", Tex: () => createElement("div", { "data-testid": "tex-chat" }) });
  await press("agent-mail-prompt-t1");
  expect(find("tex-chat")).not.toBeNull();
  expect(decide).not.toHaveBeenCalled();
  await press("agent-mail-asks");
  expect(relist).toHaveBeenCalledTimes(1);
});

test("they show while the asks load and when they fail, and a failed read of them leaves the asks", async () => {
  await show({ mail: fakeMail({ wait: 60_000 }) });
  expect(rows()).toHaveLength(2);
  act(() => root.unmount());
  root = createRoot(host);
  await show({ view: { ...VIEW, phase: "failed", items: [], texts: [] } });
  const text = find("agent-mail-topics")!.textContent!;
  expect(text).toContain("Some permission prompts");
  expect(text).toContain("Which timber");
  await act(async () => [...host.querySelectorAll<HTMLElement>("*")].findLast((each) => each.textContent === "Try again")!.click());
  expect(relist).toHaveBeenCalled();
});

test("nothing of them is kept on the device or asked of the workspace", async () => {
  const saved = fakeSaved();
  const mail = fakeMail();
  await show({ mail, saved });
  await press("agent-mail-prompt-p1");
  const kept = JSON.stringify([saved.read(), await mail.api.asks()]);
  for (const secret of ["p1", "p2", "t1"].map((id) => `"${id}"`).concat("orla@example.com", "harbor.office", "ChatGPT")) expect(kept).not.toContain(secret);
});
