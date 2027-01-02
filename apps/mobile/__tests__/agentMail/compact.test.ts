/**
 * @jest-environment jsdom
 */

/** The approved compact layout (2026-12-24): a chat is one short line, on the frame's colour; a phone is one paper throughout. */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";
import { lightColors } from "../../features/design/tokens";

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
async function show(width: number) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => {
    root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(fakeMail(), { Tex: () => null }), onBack: () => {} })));
    await new Promise((done) => setTimeout(done, 15));
  });
}
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;
const look = (id: string) => getComputedStyle(host.querySelector(`[data-testid^="${id}"]`)!);

test.each([
  [1400, "36px", lightColors.chromeSurface],
  [390, "48px", lightColors.noteSheet],
])("at %i wide a chat's row is %s, on the right ground", async (width, height, ground) => {
  await show(width);
  expect(look("agent-mail-chat-").height).toBe(height);
  expect(look("agent-mail-list").backgroundColor).toBe(rgb(ground));
  // The position stands beside the name, on its line.
  const row = host.querySelector('[data-testid^="agent-mail-chat-"]')!;
  const seat = [...row.querySelectorAll("*")].find((each) => each.children.length === 0 && each.textContent === "Harbor assistant")!;
  expect(getComputedStyle(seat.parentElement!).flexDirection).toBe("row");
  // The smallest size on the scale, at both widths (asked for on 2026-12-24).
  expect(getComputedStyle(seat).fontSize).toBe("12px");
});
