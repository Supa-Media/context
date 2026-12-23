/**
 * @jest-environment jsdom
 */

/**
 * Closed for you (SUPA-292), over made-up mail: who closed what and why, opening one again, and what is said when that
 * fails. The words and the wire are tested here too, each as what a person reads.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import { fakeMail, type FakeMail } from "../../features/console/agentMail/fake/api";
import { FAKE_CLOSED } from "../../features/console/agentMail/fake/closed";
import { at, FAKE_THREADS } from "../../features/console/agentMail/fake/mail";
import { ME } from "../../features/console/agentMail/fake/people";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { liveApi } from "../../features/console/agentMail/live/liveApi";
import { Wire } from "../../features/console/agentMail/live/wire";
import { closedLine } from "../../features/console/agentMail/data/words";
import { NOT_REOPENED } from "../../features/console/agentMail/data/closed";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function press(id: string) {
  const node = find(id);
  if (!node) throw new Error(`nothing to press: ${id}`);
  await act(async () => void node.click());
  await settle();
}
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
async function show(mail: FakeMail = fakeMail(), width = 1440) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail), onBack: () => {} }))));
  await settle();
  return mail;
}

test("a close by the reader's own rule is said as the rule, though it is signed as them", () => {
  const by = { from: "", closed_by: ME, reason: "No reply needed." };
  expect(closedLine({ ...by, rule: { name: "Weekly status", path: null } }, ME, {})).toBe("Your rule closed it: No reply needed.");
  expect(closedLine({ ...by, rule: null }, ME, {})).toBe("You closed it: No reply needed.");
});

test("each row says who closed it, why and by which rule, and nothing is asked for before the list opens", async () => {
  const mail = await show();
  expect(mail.asked).not.toContain("closed");
  expect(find("agent-mail-to-closed")!.textContent).toBe("Closed for you, 4 new");
  await press("agent-mail-to-closed");
  expect(find("agent-mail-closed-ask-ob-31")!.textContent).toContain("From Bram. Juniper closed it: Tansy has it free on Friday");
  expect(find("agent-mail-closed-ask-ob-19")!.textContent).toContain("Fennel closed their own ask");
  expect(find("agent-mail-closed-rule-ob-30")!.textContent).toBe("Weekly updates that ask for nothing and repeat last week");
  // Its rule is gone: named as it was, with nothing to press.
  expect(find("agent-mail-closed-ask-ob-23")!.textContent).toContain("By a rule since removed: Weekly updates need no answer");
  expect(find("agent-mail-closed-rule-ob-23")).toBeNull();
  // Pushed back on already: who, why, and no second Reopen.
  expect(find("agent-mail-reopened-ob-29")!.textContent).toBe("Marlow opened it again. Back in AsksI can’t order it without a yes from you.");
  expect(find("agent-mail-reopen-ob-29")).toBeNull();
  // It opens beside the list, to be answered there.
  await press("agent-mail-closed-open-ob-29");
  expect(mail.asked.some((each) => each.startsWith("thread:"))).toBe(true);
  // What was listed is no longer new.
  await press("agent-mail-closed-back");
  expect(find("agent-mail-to-closed")!.textContent).toBe("Closed for you");
});

test("the whole reason can be read: in the thread where it was closed, and in the row that is open", async () => {
  const why = `${"The cloth is ordered from the same mill. ".repeat(4)}It is on [[team/sails/about|the sails page]].`;
  const threads = FAKE_THREADS.map((each) => {
    if (each.topic !== "Which timber for the slipway?") return each;
    const line = { reply_to: null, message: "", to: "marlow" };
    return { ...each, messages: [...each.messages, { ...line, message: "c", at: at(12, 1), from: "juniper", kind: "close" as const, text: why }, { ...line, message: "r", at: at(12, 5), from: ME, to: ME, kind: "ask" as const, text: "Opened this ask again." }] };
  });
  const closed = FAKE_CLOSED.map((each) => (each.ask === "ob-29" ? { ...each, reason: why } : each));
  await show(fakeMail({ threads, closed }));
  await press("agent-mail-to-closed");
  expect(find("agent-mail-closed-ask-ob-29")!.textContent).toContain("It is on the sails page.");
  await press("agent-mail-closed-open-ob-29");
  const here = find("agent-mail-closed-here")!.textContent!;
  expect(here).toContain("Closed by Juniper · 12:01 PM");
  expect(here).toContain("It is on the sails page.");
  // It has waited since it was first asked, and what she wrote to herself was sent to nobody else.
  expect(find("agent-mail-log")!.textContent).toContain("Waiting on you since 11:52 AM");
  expect(find("agent-mail-log")!.textContent).not.toContain("Sent just now");
});

test("Reopen keeps the row in its place, says so, offers its rule, and reads Asks again", async () => {
  const mail = await show();
  await press("agent-mail-to-closed");
  const order = () => [...host.querySelectorAll('[data-testid^="agent-mail-closed-ask-"]')].map((each) => each.getAttribute("data-testid"));
  const before = order();
  const reads = mail.asked.filter((each) => each === "asks").length;
  await press("agent-mail-reopen-ob-30");
  expect(mail.asked).toContain("reopen:ob-30");
  expect(find("agent-mail-reopened-ob-30")!.textContent).toBe("Open again, back in Asks");
  expect(find("agent-mail-reopen-ob-30")).toBeNull();
  expect(find("agent-mail-closed-rule-ob-30")!.textContent).toBe("Change the rule");
  expect(order()).toEqual(before);
  expect(mail.asked.filter((each) => each === "asks").length).toBeGreaterThan(reads);
  await press("agent-mail-closed-rule-ob-30");
  expect(find("agent-mail-page")).not.toBeNull();
});

test("a Reopen that fails says why beside it and can be tried again", async () => {
  const mail = fakeMail();
  const works = mail.api.reopen;
  mail.api.reopen = async () => "You can read this note but not write in it.";
  await show(mail);
  await press("agent-mail-to-closed");
  await press("agent-mail-reopen-ob-31");
  expect(find("agent-mail-closed-ask-ob-31")!.textContent).toContain("You can read this note but not write in it.Try again");
  mail.api.reopen = works;
  await press("agent-mail-reopen-ob-31");
  expect(find("agent-mail-reopened-ob-31")).not.toBeNull();
});

test("with nothing left to answer the list is still one press away, and an empty one says what it is for", async () => {
  await show(fakeMail({ threads: FAKE_THREADS.map((each) => ({ ...each, waiting_on: null })), closed: [] }));
  expect(find("agent-mail-clear")).not.toBeNull();
  await press("agent-mail-to-closed");
  expect(find("agent-mail-closed-none")!.textContent).toContain("Nothing closed");
  await press("agent-mail-closed-back");
  expect(find("agent-mail-clear")).not.toBeNull();
});

test("a second page joins the first, and a read that fails can be asked again", async () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ ...FAKE_CLOSED[0]!, ask: `ob-${1000 - i}`, topic: `Ask ${i}` }));
  const mail = fakeMail({ closed: many });
  const works = mail.api.closed;
  mail.api.closed = async () => Promise.reject(new Error("no"));
  await show(mail);
  await press("agent-mail-to-closed");
  expect(host.textContent).toContain("This list didn’t load.");
  mail.api.closed = works;
  await act(async () => void [...host.querySelectorAll<HTMLElement>('[role="link"],button,a')].find((each) => each.textContent === "Try again")!.click());
  await settle();
  expect(host.querySelectorAll('[data-testid^="agent-mail-closed-ask-"]').length).toBe(50);
});

test("the wire reads an answer into rows, drops what is half there, and says how a reopen went", async () => {
  const asked: unknown[] = [];
  let answer: { status: number; body: unknown } | null = {
    status: 200,
    body: {
      me: ["pos-1"],
      people: {},
      next: null,
      closed: [
        { ask: "ob-1", thread: "n:t_1", chat: "pos-1--pos-2", topic: "Budget", from: "pos-2", source: "mail", at: 1_750_000_000_000, closed_by: "atlas", reason: "Settled", rule: { name: "Weekly", path: null }, reopened: { by: "pos-1", reason: null } },
        { ask: "ob-2", topic: "No time" },
      ],
    },
  };
  const api = liveApi(async (body) => (asked.push(body), answer), new Wire("nora"));
  const page = await api.closed();
  expect(page.closed.map((each) => [each.ask, each.closed_by, each.rule, each.reopened])).toEqual([["ob-1", "atlas", { name: "Weekly", path: null }, { by: "nora", reason: null }]]);
  answer = { status: 200, body: { results: [{ ask: "ob-1", outcome: "reopened" }] } };
  expect(await api.reopen("ob-1")).toBeNull();
  expect(asked.at(-1)).toEqual({ reopen: ["ob-1"] });
  answer = { status: 200, body: { results: [{ ask: "ob-1", outcome: "refused", problem: "It isn’t here any more." }] } };
  expect(await api.reopen("ob-1")).toBe("It isn’t here any more.");
  answer = null;
  expect(await api.reopen("ob-1")).toBe(NOT_REOPENED);
});
