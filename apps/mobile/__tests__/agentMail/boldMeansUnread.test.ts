/**
 * @jest-environment jsdom
 */

/**
 * In the chat list bold means unread and nothing else (Seyi, 2026-12-25: pressing a read chat turned its name bold, which
 * felt like new mail). The open chat has the highlighter alone, and a late one its clock alone.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. the open chat's name bold → "opening a read chat";
 *  2. `Waiting` always bold → "a late chat";
 *  3. an unread name not bold → "an unread chat".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import type { ChatRow } from "../../../../packages/mail/screens/app/data/types";
import { PEOPLE } from "../../../../packages/mail/screens/app/fake/people";
import { ChatLine } from "../../../../packages/mail/screens/app/parts/MailList";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const NAME = "Regatta week";
const NOW = Date.parse("2026-12-25T22:00:00Z");
/** Whether one chat's name is drawn bold. */
function bold(on: boolean, more: Partial<ChatRow> = {}) {
  const row: ChatRow = { chat: "c1", with: [PEOPLE.marlow!, PEOPLE.quill!], title: NAME, section: "others", note: null, last_at: "2026-12-25T21:00:00Z", waiting_on_you: false, overdue: false, waiting_on: null, unread: false, ...more };
  act(() => root.render(createElement(ThemeProvider, null, createElement(ChatLine, { row, people: PEOPLE, known: null, seat: false, now: NOW, on, onChat: () => {} }))));
  const name = [...host.querySelectorAll<HTMLElement>("[dir]")].find((each) => each.textContent === row.title)!;
  return getComputedStyle(name).fontWeight === "600";
}

test("opening a read chat never makes its name bold", () => {
  expect(bold(false)).toBe(false);
  expect(bold(true)).toBe(false);
});

test("a late chat that is read is not bold, open or not", () => {
  const late = { overdue: true, waiting_on: "quill" };
  expect(bold(false, late)).toBe(false);
  expect(bold(true, late)).toBe(false);
});

test("an unread chat is bold, open, late or neither", () => {
  expect(bold(false, { unread: true })).toBe(true);
  expect(bold(true, { unread: true })).toBe(true);
  expect(bold(false, { unread: true, overdue: true, waiting_on: "quill" })).toBe(true);
});

test("a name the row may cut short is said whole on hover", () => {
  const name = "Regatta week, the second boat and everyone who is rowing it";
  bold(false, { title: name });
  expect([...host.querySelectorAll("[title]")].map((each) => each.getAttribute("title"))).toEqual([name]);
});
