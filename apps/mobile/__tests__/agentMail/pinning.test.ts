/**
 * @jest-environment jsdom
 */

/**
 * Pinning a chat where it is listed (approved mock, 2026-12-24): the pinned chats as rows under Pinned, first in
 * the list (the owner, Dec 24), and the three ways to pin one, over the made-up mail of the mock itself (`fake/pinned.ts`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `unpinned` not applied in `MailList` → "listed twice";
 *  2. the pins drawn after "Your people" → "first in the list";
 *  3. the Pinned heading drawn with no pins → "first in the list";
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

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { learnBot } from "../../../../packages/mail/screens/app/data/botState";
import { rowSays } from "../../../../packages/mail/screens/app/data/rowSays";
import type { ChatRow } from "../../../../packages/mail/screens/app/data/types";
import { NOT_MOVED, NOT_PINNED, NOT_UNPINNED } from "../../../../packages/mail/screens/app/data/pins";
import { fakeBots, learnFakeBots } from "../../../../packages/mail/screens/app/fake/bots";
import type { FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { chatOf, ME } from "../../../../packages/mail/screens/app/fake/people";
import { FILED, peopleMail } from "../../../../packages/mail/screens/app/fake/pinned";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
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

/** The rows under Pinned, and the rows after them. */
const parts = () => /^(?:Pinned(.*?))?((?:Your people|Others).*)$/.exec(words())!.slice(1).map((each) => each ?? "") as [string, string];
const pinned = () => parts()[0];
const rest = () => parts()[1];

test("Tex and Needs you keep their names in the middle when picked, with the bold name's room always kept", async () => {
  await show(2);
  for (const id of ["agent-mail-tex", "agent-mail-asks"]) {
    const room = () => find(id)!.querySelector<HTMLElement>('[aria-hidden="true"][dir]')!;
    expect(getComputedStyle(room()).fontWeight).toBe("600");
    await act(async () => find(id)!.click());
    await settle();
    // The picked name's box is the only other thing beside its room.
    expect(getComputedStyle(room().previousElementSibling!).alignSelf).toBe("center");
    expect(getComputedStyle(room()).fontWeight).toBe("600");
  }
});

test("a pinned chat is a row under Pinned, named and counted, and never listed twice", async () => {
  await show(2);
  const tiles = find("agent-mail-tex")!.parentElement!.cloneNode(true) as HTMLElement;
  tiles.querySelectorAll('[aria-hidden="true"]').forEach((each) => each.remove());
  expect(tiles.textContent).toBe("Tex6Needs you");
  expect(find(`agent-mail-chat-${[ME, "marlow", "quill"].join("--")}`)!.getAttribute("aria-label")).toBe("Regatta week. 3 unread. Pinned");
  expect(find(row("marlow"))!.getAttribute("aria-label")).toBe("Marlow. Shipwright lead. Pinned");
  expect(pinned()).toMatch(/^Regatta week.*Marlow/);
  expect(rest()).not.toMatch(/Regatta week|Marlow/);
  expect(all(row("marlow"))).toHaveLength(1);
  await press("agent-mail-view-team");
  expect(find(row("marlow"))).not.toBeNull();
});

test("the pins are first in the list, in the order they were pinned, and with none there is no heading", async () => {
  await show(12);
  expect(find("agent-mail-rows")!.contains(find(row("marlow")))).toBe(true);
  expect(pinned()).toMatch(/^Regatta week.*Marlow.*Quill.*@rowan.*Tansy.*Isla.*Juniper/);
  act(() => root.unmount());
  root = createRoot(host);
  await show(0);
  expect(words()).not.toContain("Pinned");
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
  expect(rest()).toContain("Odette");
  await key(find(row("odette"))!, "p");
  expect(mail.asked).toContain(`pin:${chatOf("odette", ME)}`);
  expect(pinned()).toContain("Odette");
  expect(rest()).not.toContain("Odette");
  expect(document.activeElement).toBe(find(row("odette")));
  await key(find(row("odette"))!, "p");
  expect(rest()).toContain("Odette");
  expect(document.activeElement).toBe(find(row("odette")));
});

test("the three dots open Pin to top, and Unpin on one pinned", async () => {
  // A mouse, which jsdom doesn't have.
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
  await show(1);
  await press(`agent-mail-more-${chatOf("quill", ME)}`);
  expect(find("agent-mail-pin")!.textContent).toContain("Pin to top");
  await press("agent-mail-pin");
  expect(pinned()).toContain("Quill");
  expect(rest()).not.toContain("Quill");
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
  expect(pinned()).toContain("Quill");
  expect(rest()).not.toContain("Quill");
});

test("a column of faces alone keeps the pins first", async () => {
  localStorage.setItem("context.mail-columns.v1", JSON.stringify({ list: 300, faces: true, topics: 360, side: 320 }));
  await show(3);
  const faces = [...find("agent-mail-rows")!.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].filter((each) => !/-(face|waits)$/.test(each.dataset.testid!));
  expect(faces.slice(0, 4).map((each) => each.getAttribute("aria-label")!.split(".")[0])).toEqual(["Regatta week", "Marlow", "Quill", "@rowan"]);
  expect(faces[0]!.getAttribute("aria-label")).toMatch(/3 unread\. Pinned$/);
});

test("a face is marked for the reader's turn, or for a wait that ran late or mail that did not go, never one as the other", () => {
  const says = (more: Partial<ChatRow>) => rowSays({ chat: "bram", with: [], section: "others", last_at: "", waiting_on_you: false, unread: false, ...more }, {}, false).mark;
  expect(says({})).toBeNull();
  expect(says({ waiting_on_you: true })).toBe("yours");
  expect(says({ overdue: true, waiting_on: "bram" })).toBe("late");
  expect(says({ waiting_on_you: true, refused: true })).toBe("late");
});

/** The headings over the list, in order. */
const heads = () => [...find("agent-mail-rows")!.querySelectorAll('[role="heading"]')].map((each) => each.textContent);
const mouse = () => Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
const intoMenu = async (who: string) => {
  await press(`agent-mail-more-${chatOf(who, ME)}`);
  await press("agent-mail-section");
};

test("the reader's sections are under Pinned and over their people, each chat listed once, in both views", async () => {
  await show(1, 1400, peopleMail(1, FILED));
  expect(heads()).toEqual(["Pinned", "Design crew", "Engineering", "Your people", "Others"]);
  expect(words()).toMatch(/Design crew.*New mast budget.*Isla.*Engineering.*Bram.*Your people/);
  expect(all(row("isla"))).toHaveLength(1);
  expect(find(row("isla"))!.getAttribute("aria-label")).toMatch(/\. In Design crew$/);
  await press("agent-mail-view-team");
  expect(heads().slice(0, 3)).toEqual(["Pinned", "Design crew", "Engineering"]);
});

test("Move to section: into one there is, into a new one, and out, with the emptied section gone", async () => {
  mouse();
  const mail = await show(1, 1400, peopleMail(1, FILED));
  await intoMenu("bram");
  expect(find("menu-item-in:Engineering")!.getAttribute("aria-checked")).toBe("true");
  await press("menu-item-in:Design crew");
  expect(mail.asked).toContain(`pin:${chatOf("bram", ME)}:Design crew`);
  expect(heads()).toEqual(["Pinned", "Design crew", "Your people", "Others"]);
  expect(document.activeElement).toBe(find(row("bram")));
  await intoMenu("odette");
  await press("agent-mail-section-new");
  const box = find("agent-mail-section-name") as HTMLInputElement;
  expect(find("agent-mail-section-make")!.getAttribute("aria-disabled")).toBe("true");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, " Money ");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("agent-mail-section-make");
  expect(find("agent-mail-section-name")).toBeNull();
  expect(heads()).toEqual(["Pinned", "Design crew", "Money", "Your people", "Others"]);
  expect(find("agent-mail-pin-said")!.textContent).toBe("Moved to Money.Undo");
  await intoMenu("odette");
  await press("agent-mail-section-none");
  expect(heads()).toEqual(["Pinned", "Design crew", "Your people", "Others"]);
  expect(mail.asked).toContain(`unpin:${chatOf("odette", ME)}`);
});

test("P on a chat in a section pins it, and a move the server would not keep is put back and said", async () => {
  mouse();
  const mail = peopleMail(0, FILED);
  await show(0, 1400, mail);
  await key(find(row("isla"))!, "p");
  expect(heads().slice(0, 2)).toEqual(["Pinned", "Design crew"]);
  expect(find(row("isla"))!.getAttribute("aria-label")).toMatch(/\. Pinned$/);
  mail.api.pin = async () => {
    throw new Error("no");
  };
  await intoMenu("isla");
  await press("menu-item-in:Engineering");
  expect(find(row("isla"))!.getAttribute("aria-label")).toMatch(/\. Pinned$/);
  expect(find("agent-mail-pin-said")!.textContent).toBe(NOT_MOVED);
});

test("out of a section by P or the menu, Undo puts it back there, and the sections keep their order", async () => {
  mouse();
  await show(0, 1400, peopleMail(0, FILED));
  // The first chat of the first section leaves: it stays the first section.
  await press(`agent-mail-more-${[ME, "fennel", "tansy"].join("--")}`);
  await press("agent-mail-section");
  await press("menu-item-in:Engineering");
  expect(heads().slice(0, 2)).toEqual(["Design crew", "Engineering"]);
  await key(find(row("isla"))!, "p");
  expect(find("agent-mail-pin-said")!.textContent).toBe("Pinned, and out of Design crew.Undo");
  expect(heads()).not.toContain("Design crew");
  await press("agent-mail-pin-undo");
  expect(heads().slice(0, 2)).toEqual(["Design crew", "Engineering"]);
  expect(find("agent-mail-pin-said")).toBeNull();
});

test("one that couldn't be taken out says it didn't move, not that it didn't unpin", async () => {
  mouse();
  const mail = peopleMail(0, FILED);
  mail.api.pin = async () => NOT_UNPINNED;
  await show(0, 1400, mail);
  await intoMenu("isla");
  await press("agent-mail-section-none");
  expect(find("agent-mail-pin-said")!.textContent).toBe(NOT_MOVED);
  expect(heads()).toContain("Design crew");
});
