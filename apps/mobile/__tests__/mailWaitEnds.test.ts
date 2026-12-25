/**
 * @jest-environment jsdom
 *
 * THE LAST PRESS WINS: whatever is chosen while Mail is still waited for, Mail does not open over it (SUPA-430, Forge's
 * review of context#1957).
 *
 *  1. The map, the trash, the org chart, Settings or a panel.
 *  2. The row in the tree that is already selected.
 *  3. A tab of the phone's bar, Notes included, which is the one on screen.
 *
 * SABOTAGE: drop `beside` from the effect in `useConsoleMailRoute` and 1 fails; drop `stopWaitingForMail` from
 * `leaveFullPages` or `activate` in `useTabs.ts` and 2 fails; from `go` in `PhoneShell.tsx` and 3 fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// Mail's code, which never comes.
jest.mock("../features/console/files/prefetchWorkspaceViews", () => ({ loadWorkspaceViews: () => new Promise(() => {}) }));
jest.mock("../features/console/phoneShell/DragTrack", () => ({ DragTrack: ({ children }: { children: unknown }) => children }));
jest.mock("../features/console/phoneShell/PhoneFiles", () => ({ PhoneFiles: () => null }));
jest.mock("../features/console/phoneShell/PhoneToolsEntry", () => ({ PhoneTools: () => null }));
jest.mock("../features/console/phoneShell/PhoneTexEntry", () => ({ PhoneTex: () => null }));
jest.mock("../features/console/phoneShell/PhoneYou", () => ({ PhoneYou: () => null }));
jest.mock("../features/console/mailPage/useNewMail", () => ({ useNewMail: () => 0 }));

import { useTabs } from "../features/console/files/useTabs";
import { drawArrivedViewsAtOnce } from "../features/console/files/workspaceViewsNow";
import { leaveFullPages } from "../features/console/layout/leaveFullPage";
import type { ConsoleRouter } from "../features/console/layout/types";
import { openBeside, takeWantedThread, useConsoleMailRoute, type MailRoute } from "../features/console/mailPage/MailRouteContext";
import { HOLD_PAGE_MS, stopWaitingForMail } from "../features/console/mailPage/openWhenHere";
import { PhoneShell } from "../features/console/phoneShell/PhoneShell";

const push = jest.fn();
const router = { push, replace: jest.fn(), setParams: jest.fn() } as unknown as ConsoleRouter;
let mail: MailRoute;
function Console({ params = {}, phone = false, note = "plan.md" }: { params?: Parameters<typeof openBeside>[0]; phone?: boolean; note?: string | null }) {
  mail = useConsoleMailRoute(router, null, { available: true, workspaceId: "w1", selectedPath: note, slug: "supa" }, openBeside(params))!;
  if (!phone) return null;
  const nothing = () => {};
  const shell = { on: true, side: "page", over: null, pane: "tex", selecting: false, mailNew: null, setSide: nothing, setPane: nothing, setOver: nothing, setSelecting: nothing, openFiles: nothing, openTools: nothing, setMailList: nothing };
  const data = { files: { selectedPath: null, listings: {} }, viewer: { name: "@ada" } };
  const props = { shell, data, page: "list", mail, files: {}, tools: { tex: {} }, you: {}, makes: {}, children: null };
  return createElement(PhoneShell, props as unknown as ComponentProps<typeof PhoneShell>);
}

let root: Root;
let host: HTMLElement;
const draw = (props: ComponentProps<typeof Console> = {}) => act(() => root.render(createElement(Console, props)));
const waitItOut = () => act(() => void jest.advanceTimersByTime(HOLD_PAGE_MS * 2));
beforeEach(() => {
  jest.useFakeTimers();
  push.mockClear();
  drawArrivedViewsAtOnce(true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  stopWaitingForMail();
  drawArrivedViewsAtOnce(false);
  jest.useRealTimers();
});

test("Mail alone opens after the wait", () => {
  draw();
  mail.toggle();
  expect(push).not.toHaveBeenCalled();
  waitItOut();
  expect(push).toHaveBeenCalledWith("/mail/supa");
});

test("another note chosen after Mail stays", () => {
  draw();
  mail.toggle();
  draw({ note: "other.md" });
  waitItOut();
  expect(push).not.toHaveBeenCalled();
});

const BESIDE = ["mapOpen", "trashOpen", "orgOpen", "vaultOpen", "meetingsOpen", "texOpen", "openSettingsSection", "openSettingsHome"] as const;
test.each(BESIDE)("1: %s opened after Mail stays", (which) => {
  draw();
  mail.toggle();
  draw({ params: { [which]: which === "openSettingsSection" ? "profile" : true } });
  waitItOut();
  expect(push).not.toHaveBeenCalled();
});

test("2: the row already selected, pressed after Mail, stays", () => {
  draw();
  mail.toggle();
  leaveFullPages({ mail });
  waitItOut();
  expect(push).not.toHaveBeenCalled();
});

test("2: so does the tab of the note already open", () => {
  let tabs = null as ReturnType<typeof useTabs> | null;
  const files = { contextId: "w1", selectedPath: "plan.md", select: () => true, listings: {}, editor: { path: "plan.md" }, history: [] };
  const Strip = () => ((tabs = useTabs(files as never, "w1", false)), createElement(Console));
  act(() => root.render(createElement(Strip)));
  mail.toggle();
  act(() => tabs!.activate("plan.md"));
  waitItOut();
  expect(push).not.toHaveBeenCalled();
});

test("a conversation asked for and then taken back is not what Mail opens on next", () => {
  draw();
  mail.openThread("inbox/mail/direct/a.md");
  leaveFullPages({ mail });
  waitItOut();
  expect(takeWantedThread()).toBeNull();
});

test.each(["notes", "tex", "you"])("3: on a phone, %s pressed after Mail stays", (tab) => {
  draw({ phone: true });
  const press = (id: string) => act(() => host.querySelector<HTMLElement>(`[data-testid="phone-tab-${id}"]`)!.click());
  press("mail");
  press(tab);
  waitItOut();
  expect(push).not.toHaveBeenCalled();
  press("mail");
  waitItOut();
  expect(push).toHaveBeenCalledWith("/mail/supa");
});
