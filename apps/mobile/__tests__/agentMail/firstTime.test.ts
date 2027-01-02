/**
 * @jest-environment jsdom
 */

/**
 * The first-time screen (board 15): who somebody with nobody here could talk to.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `answered` left out of `nobodyYet`, or `loading` counted in it → "never said before it is known";
 *  2. Team hidden whatever is in it → "others' mail";
 *  3. a way drawn where its port is absent → "only what the reader can do";
 *  4. `finding` not heard by `AllClear` → "until the chats are in".
 *
 * That the bots page then opens on Add a bot is `botsTexFirst.test.ts`.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { nobodyYet } from "../../../../packages/mail/screens/app/data/firstTime";
import { nothing, startOf, type MailState } from "../../../../packages/mail/screens/app/data/held";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import type { MailPorts } from "../../../../packages/mail/screens/app/ports";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = (ms = 30) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const press = async (id: string) => {
  await act(async () => void find(id)!.click());
  await settle();
};
const NOBODY = { threads: [], directs: [], bosses: [], peers: [], closed: [] };

async function show(mail = fakeMail(NOBODY), more: Partial<Omit<MailPorts, "Tex">> = {}, width = 1400, Tex: MailPorts["Tex"] = () => createElement("div", { "data-testid": "tex-here" })) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { Tex, ...more }), onBack: () => {} })));
  });
  await settle(60);
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  localStorage.clear();
  act(() => root.unmount());
  host.remove();
});

test("somebody with nobody here is asked who they want to talk to, and each way goes there", async () => {
  const addBot = jest.fn();
  const invite = jest.fn();
  await show(undefined, { addBot, invite });
  expect(find("agent-mail-first")!.textContent).toContain("Who do you want to talk to?");
  expect(find("agent-mail-clear")).toBeNull();
  // Nothing to need them, and nobody else's mail to look at.
  expect([find("agent-mail-asks"), find("agent-mail-view")!.textContent]).toEqual([null, "Inbox"]);
  await press("agent-mail-first-bot");
  await press("agent-mail-first-invite");
  expect([addBot.mock.calls.length, invite.mock.calls.length]).toEqual([1, 1]);
  await press("agent-mail-first-tex");
  expect(find("tex-here")).not.toBeNull();
});

test("only what the reader can do is offered", async () => {
  await show();
  expect([find("agent-mail-first-tex") !== null, find("agent-mail-first-bot"), find("agent-mail-first-invite")]).toEqual([true, null, null]);
});

test("where others' mail can be looked at, Team stays", async () => {
  const mail = fakeMail(NOBODY);
  const team = await fakeMail({ threads: FAKE_THREADS }).api.chats("team");
  const chats = mail.api.chats;
  mail.api.chats = async (view, ...rest) => (view === "team" ? team : chats(view, ...rest));
  await show(mail);
  expect(find("agent-mail-first")).not.toBeNull();
  expect(find("agent-mail-view")!.textContent).toBe("InboxTeam");
});

test("somebody with a chat never sees it, all caught up or not", async () => {
  await show(fakeMail({ threads: FAKE_THREADS.map((each) => ({ ...each, waiting_on: null })) }), { addBot: () => {} });
  expect([find("agent-mail-first"), find("agent-mail-clear") !== null, find("agent-mail-asks") !== null]).toEqual([null, true, true]);
});

test("it is never said before it is known, and stays while the list is read again", () => {
  const known: MailState = { ...startOf(null), answered: true, chats: { inbox: { ...nothing(), rows: [] }, team: nothing() }, asks: { ...nothing(), sections: { you: [], directs: [], team: [], later: [] }, counts: null } };
  const inbox = (more: object) => ({ ...known, chats: { ...known.chats, inbox: { ...known.chats.inbox, ...more } } });
  expect([known, inbox({ loading: true }), inbox({ failed: true })].map((state) => nobodyYet(state, 0))).toEqual([true, true, true]);
  expect([nobodyYet({ ...known, answered: false }, 0), nobodyYet(inbox({ rows: null }), 0), nobodyYet({ ...known, asks: { ...known.asks, sections: null } }, 0), nobodyYet(known, 1)]).toEqual([false, false, false, false]);
});

test("until the chats are in, nothing is said; and a later read of them changes nothing on screen", async () => {
  const mail = fakeMail(NOBODY);
  const read = mail.api.chats;
  let land = () => {};
  mail.api.chats = async (view) => {
    if (view === "inbox") await new Promise<void>((done) => (land = done));
    return read(view);
  };
  await show(mail);
  expect([find("agent-mail-first"), find("agent-mail-clear")]).toEqual([null, null]);
  await act(async () => land());
  await settle(60);
  const drawn = find("agent-mail-first-tex");
  expect(drawn).not.toBeNull();
  // This one is still on its way.
  land = () => {};
  const before = land;
  await act(async () => mail.push({ t: "back" }));
  await settle(60);
  expect(land).not.toBe(before);
  expect(find("agent-mail-first-tex")).toBe(drawn);
});

test("somebody who can do none of it is not asked", async () => {
  await show(undefined, {}, 1400, null);
  expect([find("agent-mail-first"), find("agent-mail-clear") !== null]).toEqual([null, true]);
});
