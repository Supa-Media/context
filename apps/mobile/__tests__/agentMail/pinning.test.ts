/**
 * @jest-environment jsdom
 */

/**
 * Pinning a chat where it is listed (approved mock, 2026-12-24): the pinned chats beside Tex and Asks, four across, and
 * the three ways to pin one, over the made-up mail of the mock itself (`fake/pinned.ts`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `unpinned` not applied in `MailList` → "listed twice";
 *  2. `MorePins` drawn above the list and not in it → "first line stays";
 *  3. `room` counted as four → "first line stays";
 *  4. the key test in `ChatActs` dropped → "P";
 *  5. `focusChat` dropped → "P" loses the keyboard;
 *  6. `setSaid` dropped → "says so";
 *  7. `state.pins` left out of `titleOf` → "named";
 *  8. `onTouchEnd` dropped from `ChatActs` → "holding a chat";
 *  9. a group given its first side's position in `rowSays` → "named and counted";
 * 10. `menu.byKey` read as false → "the three dots";
 * 11. `trouble` left out of the label in `rowSays` → "with a problem".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import { learnBot } from "../../features/console/agentMail/data/botState";
import { NOT_PINNED } from "../../features/console/agentMail/data/pins";
import { fakeBots, learnFakeBots } from "../../features/console/agentMail/fake/bots";
import type { FakeMail } from "../../features/console/agentMail/fake/api";
import { chatOf, ME } from "../../features/console/agentMail/fake/people";
import { peopleMail } from "../../features/console/agentMail/fake/pinned";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { pinLines } from "../../features/console/agentMail/parts/Pins";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const all = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-testid]")].filter((each) => each.dataset.testid === id);
const find = (id: string) => all(id)[0] ?? null;
const row = (who: string) => `agent-mail-chat-${chatOf(who, ME)}`;
const words = () => find("agent-mail-rows")!.textContent!;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
const press = async (id: string) => {
  await act(async () => void find(id)!.click());
  await settle();
};
const key = async (node: HTMLElement, name: string, more: KeyboardEventInit = {}) => {
  await act(async () => void node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })));
  await settle();
};
async function show(pins: number, width = 1400, mail: FakeMail = peopleMail(pins)) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { Tex: () => null }), onBack: () => {} })));
  });
  await settle();
  return mail;
}
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
  localStorage.clear();
  act(() => root.unmount());
  host.remove();
});

test("your people are bosses, peers, then directs, each with a position, and other chats have none", async () => {
  await show(0);
  const [, yours, others] = /Your people(.*)Others(.*)/.exec(words())!;
  expect(yours).toMatch(/^@rowanHarbor director.*Ferry lead.*Dock lead/);
  expect(yours!.indexOf("Fairground lead")).toBeLessThan(yours!.indexOf("Shipwright lead"));
  // A row no longer ends in its unread number (the owner chose bold on a lighter ground, Dec 24): it ends in its time.
  expect(others).toMatch(/Regatta week\d/);
  expect(others).not.toContain("Rigging");
});

test("a pinned chat is beside Tex and Asks, named and counted, and never listed twice", async () => {
  await show(2);
  expect(find("agent-mail-tex")!.parentElement!.textContent).toBe("Tex3Needs youRegatta week3Marlow");
  expect(find(`agent-mail-chat-${[ME, "marlow", "quill"].join("--")}`)!.getAttribute("aria-label")).toBe("Regatta week. 3 unread. Pinned");
  expect(find(row("marlow"))!.getAttribute("aria-label")).toBe("Marlow. Shipwright lead. Pinned");
  expect(words()).not.toMatch(/Regatta week|Marlow/);
  expect(all(row("marlow"))).toHaveLength(1);
  await press("agent-mail-view-team");
  expect(find(row("marlow"))).not.toBeNull();
});

test("the first line stays, and the lines after it are in the list, four across", async () => {
  expect(pinLines([1, 2, 3, 4, 5, 6, 7], true)).toEqual({ first: [1, 2], more: [[3, 4, 5, 6], [7]] });
  expect(pinLines([1, 2, 3, 4], false)).toEqual({ first: [1, 2, 3], more: [[4]] });
  await show(12);
  const rows = find("agent-mail-rows")!;
  expect(rows.contains(find(row("marlow")))).toBe(false);
  expect(rows.contains(find(row("quill")))).toBe(true);
  expect(words()).toMatch(/^Quill@rowanTansyIsla1Juniper2/);
});

test("a pinned bot with a problem has its dot, and says the reason, in the row and in the list alike", async () => {
  act(() => learnFakeBots({ tansy: fakeBots().tansy! }));
  for (const pins of [0, 5]) {
    await show(pins);
    expect(find(row("tansy"))!.querySelector('[data-testid="agent-mail-dot-paused"]')).not.toBeNull();
    expect(find(row("tansy"))!.getAttribute("aria-label")).toBe(`Tansy. Crew lead. Paused, out of budget until midnight${pins === 0 ? "" : ". Pinned"}`);
    act(() => root.unmount());
    root = createRoot(host);
  }
  act(() => learnBot(["tansy"], null));
});

test("P pins the chat the keyboard is on and goes with it, and P again puts it back", async () => {
  const mail = await show(1);
  act(() => find(row("odette"))!.focus());
  await key(find(row("odette"))!, "p", { metaKey: true });
  expect(words()).toContain("Odette");
  await key(find(row("odette"))!, "p");
  expect(mail.asked).toContain(`pin:${chatOf("odette", ME)}`);
  expect(words()).not.toContain("Odette");
  expect(document.activeElement).toBe(find(row("odette")));
  await key(find(row("odette"))!, "p");
  expect(words()).toContain("Odette");
  expect(document.activeElement).toBe(find(row("odette")));
});

test("the three dots open Pin to top, and Unpin on one pinned", async () => {
  // A mouse, which jsdom doesn't have.
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
  await show(1);
  await press(`agent-mail-more-${chatOf("quill", ME)}`);
  expect(find("agent-mail-pin")!.textContent).toContain("Pin to top");
  await press("agent-mail-pin");
  expect(words()).not.toContain("Quill");
  // Opened with the keyboard (a click that counts no presses), so the keyboard is on the chat where it went.
  expect(document.activeElement).toBe(find(row("quill")));
  await press(`agent-mail-more-${chatOf("quill", ME)}`);
  expect(find("agent-mail-pin")!.textContent).toContain("Unpin");
});

test("a pin the server would not keep is put back, and the list says so", async () => {
  const mail = peopleMail(0);
  mail.api.pin = async () => {
    throw new Error("no");
  };
  await show(0, 1400, mail);
  await key(find(row("odette"))!, "p");
  expect(words()).toContain("Odette");
  expect(find("agent-mail-pin-said")!.textContent).toBe(NOT_PINNED);
});

test("a pinned group is named at the top of its chat even where the list has not reached it", async () => {
  const mail = peopleMail(1);
  const read = mail.api.chats;
  const group = [ME, "marlow", "quill"].join("--");
  mail.api.chats = async (view, next) => {
    const page = await read(view, next);
    const held = page.chats.find((each) => each.chat === group);
    return { ...page, chats: page.chats.filter((each) => each.chat !== group), ...(page.pinned ? { pinned: held ? [held] : [] } : {}) };
  };
  await show(1, 1400, mail);
  await press(`agent-mail-chat-${group}`);
  expect(find("agent-mail-who")!.textContent).toContain("Regatta week");
});

test("on a phone there are no dots, and holding a chat opens the same menu without its key", async () => {
  await show(1, 390);
  expect(find(`agent-mail-more-${chatOf("quill", ME)}`)).toBeNull();
  jest.useFakeTimers();
  act(() => void find(row("quill"))!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, buttons: 1 })));
  act(() => void jest.advanceTimersByTime(900));
  jest.useRealTimers();
  await settle();
  // Lifting the finger is no press of its own: the browser would make one that closes the menu (seen in Chromium).
  const lift = Object.assign(new Event("touchend", { bubbles: true, cancelable: true }), { touches: [], changedTouches: [{ identifier: 0, pageX: 0, pageY: 0, clientX: 0, clientY: 0, force: 1, target: find(row("quill")) }] });
  act(() => void find(row("quill"))!.dispatchEvent(lift));
  expect(lift.defaultPrevented).toBe(true);
  expect(find("agent-mail-pin")!.textContent).toBe("Pin to top");
  await press("agent-mail-pin");
  expect(words()).not.toContain("Quill");
});

test("a column of faces alone keeps the pins first", async () => {
  localStorage.setItem("context.mail-columns.v1", JSON.stringify({ list: 300, faces: true, topics: 360, side: 320 }));
  await show(3);
  const faces = [...find("agent-mail-rows")!.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].filter((each) => !/-(face|waits)$/.test(each.dataset.testid!));
  expect(faces.slice(0, 4).map((each) => each.getAttribute("aria-label")!.split(".")[0])).toEqual(["Regatta week", "Marlow", "Quill", "@rowan"]);
  expect(faces[0]!.getAttribute("aria-label")).toMatch(/3 unread\. Pinned$/);
});
