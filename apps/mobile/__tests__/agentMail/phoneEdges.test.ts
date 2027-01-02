/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail on a phone with a notch, a home bar and a keyboard (seen on an iPhone, 2026-12-23: empty bands
 * at both ends, and every box under the keys). It is mounted in the real frame and the real document slot, because the
 * empty bands came from the seam between them: each paid the same edge.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { View } from "react-native";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native-safe-area-context", () => {
  const { createContext } = require("react") as typeof import("react");
  const insets = { top: 59, bottom: 34, left: 0, right: 0 };
  return { useSafeAreaInsets: () => insets, SafeAreaInsetsContext: createContext(insets) };
});
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));
type Heard = (event: { height: number; duration: number }) => void;
const mockHeard = new Map<string, Heard>();
jest.mock("react-native-keyboard-controller", () => ({
  KeyboardEvents: { addListener: (name: string, heard: Heard) => (mockHeard.set(name, heard), { remove: () => mockHeard.delete(name) }) },
}));

import { AppFrame } from "../../features/app/AppFrame";
import { useSurfacePadding } from "../../features/app/Screen";
import { DocumentSurface } from "../../features/console/panes/browsePane/DocumentSurface";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakePorts, fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { ThemeProvider } from "../../features/design/theme";
import { coveredBy } from "../../features/design/keyboardRoom.web";
import { ancestorsOf, ownPadding } from "../safeAreaGeometry";

const TALL = 844;
const KEYS = 336;
let root: Root;
let host: HTMLElement;
let view: EventTarget & { width: number; height: number; offsetTop: number; scale: number };
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
/** All that is paid at each edge, by the page and by everything around it. */
const paid = () => {
  const page = find("agent-mail")!;
  return [page, ...ancestorsOf(page, host)].map(ownPadding).reduce((sum, each) => ({ top: sum.top + each.top, bottom: sum.bottom + each.bottom }));
};
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 15))));

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 390 });
  view = Object.assign(new EventTarget(), { width: 390, height: TALL, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: view });
  window.dispatchEvent(new Event("resize"));
  // jsdom lays nothing out: every box ends where the page does, at the bottom of the glass.
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: TALL, height: TALL, left: 0, right: 390, width: 390, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  window.scrollTo = jest.fn() as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

/** The slot as `BrowsePane` fills it: the page's padding is what the frame around it says is owed. */
function Slot({ children }: { children: ReactNode }) {
  return createElement(DocumentSurface, { selected: null, compact: true, commsRoute: null, padding: useSurfacePadding(), openDocument: children, notices: null, fill: true });
}
async function draw(ports: Parameters<typeof MailApp>[0]["ports"]) {
  const page = createElement(MailApp, { ports, onBack: () => {} });
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(AppFrame, { wholePage: true, children: createElement(Slot, null, page) }))));
  await settle();
}
const openChat = async () => {
  await act(async () => void host.querySelector<HTMLElement>('[data-testid^="agent-mail-chat-"]')!.click());
  await settle();
};
const keyboard = async (height: number, offsetTop = 0) => {
  await act(async () => {
    Object.assign(view, { height: TALL - height, offsetTop });
    view.dispatchEvent(new Event("resize"));
  });
};

describe("the clock's edge and the home bar's", () => {
  test("the list clears each of them once", async () => {
    await draw(fakePorts(fakeMail({})));
    expect(paid()).toEqual({ top: 59, bottom: 34 });
  });
  test("so does an open chat", async () => {
    await draw(fakePorts(fakeMail({})));
    await openChat();
    expect(find("agent-mail-words")).not.toBeNull();
    expect(paid()).toEqual({ top: 59, bottom: 34 });
  });
});

describe("the keyboard", () => {
  test("the page ends where the keys start, in place of the home bar's edge, and comes back", async () => {
    await draw(fakePorts(fakeMail({})));
    await openChat();
    await keyboard(KEYS);
    expect(paid()).toEqual({ top: 59, bottom: KEYS });
    await keyboard(0);
    expect(paid()).toEqual({ top: 59, bottom: 34 });
  });
  test("a page Safari slid up is put back, and its foot is in sight either way", async () => {
    await draw(fakePorts(fakeMail({})));
    await keyboard(KEYS, 200);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(paid().bottom).toBe(KEYS - 200);
  });
  test("the browser's own bars, and a page zoomed in by hand, are not a keyboard", () => {
    expect(coveredBy({ height: TALL - 50, offsetTop: 0, scale: 1 }, TALL)).toBe(0);
    expect(coveredBy({ height: TALL / 2, offsetTop: 0, scale: 2 }, TALL)).toBe(0);
    expect(coveredBy(null, TALL)).toBe(0);
  });
  test("in the phone app the page gives up what the keys cover of it, as they start to move", async () => {
    // The phone app's half by its own name: this suite resolves the web's half first.
    const { useKeyboardRoom } = jest.requireActual("../../features/design/keyboardRoom.tsx") as typeof import("../../features/design/keyboardRoom");
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: TALL });
    window.dispatchEvent(new Event("resize"));
    const page = createRef<View>() as { current: unknown };
    page.current = { measureInWindow: (say: (...box: number[]) => void) => say(0, 0, 390, TALL - 20) };
    const Page = () => createElement("i", null, String(useKeyboardRoom(page as never)));
    await act(async () => root.render(createElement(Page)));
    expect(host.textContent).toBe("0");
    await act(async () => mockHeard.get("keyboardWillShow")!({ height: KEYS, duration: 250 }));
    expect(host.textContent).toBe(String(KEYS - 20));
    await act(async () => mockHeard.get("keyboardWillHide")!({ height: 0, duration: 250 }));
    expect(host.textContent).toBe("0");
  });
});

describe("how many asks wait", () => {
  const none = FAKE_THREADS.map((each) => ({ ...each, waiting_on: null }));
  const said = () => find("agent-mail-asks")!.getAttribute("aria-label");
  test("a saved 0 is not said while the page is still updating, and a saved number is", async () => {
    const slow = fakeMail({ threads: none, wait: 60_000 });
    const saved = fakeSaved();
    saved.keep(slow.saved());
    await draw(fakePorts(slow, { saved }));
    expect(said()).toBe("Needs you");
  });
  test("offline with a saved 0 says no number", async () => {
    const mail = fakeMail({ threads: none, wait: 60_000 });
    const saved = fakeSaved();
    saved.keep(mail.saved());
    await draw(fakePorts(mail, { saved, offline: true }));
    expect(said()).toBe("Needs you");
  });
  test("a saved number stays up while it updates", async () => {
    const slow = fakeMail({ wait: 60_000 });
    const saved = fakeSaved();
    saved.keep(slow.saved());
    await draw(fakePorts(slow, { saved }));
    expect(said()).toMatch(/^Needs you, [1-9]\d* waiting on you$/);
  });
  test("read, and nothing waits: then it says 0", async () => {
    await draw(fakePorts(fakeMail({ threads: none })));
    expect(said()).toBe("Needs you, 0 waiting on you");
  });
});
