/**
 * @jest-environment jsdom
 */

/**
 * PAGES ARRIVE AS THE GUIDE SAYS, IN A BROWSER (UI guide, section 6).
 *
 *  - A page with Close fades in where it is, rising 12, at the middle speed,
 *    and leaves at the quick one, on a ground that covers the app at once. It
 *    used to be handed to the platform's modal, which slid it up from the
 *    bottom in 250 ms.
 *  - A page pushed on a phone comes from the right, a third of the screen, at
 *    the slowest speed. Going back, the page under it arrives from the left.
 *    It slid up from the bottom too.
 *  - A page on a computer fades in with a nudge of 24 at the middle speed. The
 *    slide was only drawn in the phone's layout, so it changed at once.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaInsetsContext: jest.requireActual<typeof import("react")>("react").createContext(null),
}));

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import { computerSlideDirection, setPagesBeside } from "../features/console/home/computerHistory";
import { DocumentSurface } from "../features/console/panes/browsePane/DocumentSurface";
import { Overlay } from "../features/design/components/Overlay";
import { PageModal } from "../features/design/components/PageModal";
import { PageSlide } from "../features/design/components/PageSlide";
import { PushedPage, usePushedOver } from "../features/design/components/PushedPage";
import { Reveal } from "../features/design/components/Reveal";
import { ThemeProvider } from "../features/design/theme";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Played = { on: Element; frames: Keyframe[]; timing: KeyframeAnimationOptions };
let played: Played[] = [];
let stopped: Element[] = [];
let reduce = false;
let root: Root | null = null;

/** Drawn, and whatever the page asked the platform on its way in (does the viewer allow motion?) answered. */
async function show(element: ReactElement | null): Promise<void> {
  if (root === null) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(ThemeProvider, null, element)));
}
function close(): void {
  if (root !== null) act(() => root!.unmount());
  root = null;
}

/** RN-web reads the window from the root element; jsdom's is 0 wide, which is a phone. */
function width(px: number): void {
  Object.defineProperty(document.documentElement, "clientWidth", { value: px, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

// The app learns once whether the viewer allows motion. Here they do, and something on the page has already asked.
beforeAll(async () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  await show(createElement(Reveal, { open: true }, null));
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  close();
});

beforeEach(() => {
  played = [];
  stopped = [];
  reduce = false;
  jest.useFakeTimers();
  // jsdom has neither; a browser has both.
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: reduce && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  (Element.prototype as unknown as { animate: unknown }).animate = function (this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    played.push({ on: this, frames, timing });
    return { cancel: () => void stopped.push(this) };
  };
  // jsdom lays nothing out, and a page with no size leaves nothing.
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 390, height: 800, right: 390, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
  width(390);
});

afterEach(() => {
  close();
  document.body.innerHTML = "";
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/** Every rule react-native-web has written, as text. */
const sheetText = () => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n");
/** What the page's own classes say about one property. */
const ruled = (node: Element, property: string) =>
  [...node.classList].map((name) => sheetText().match(new RegExp(`\\.${name}\\s*\\{(?:[^}]*[;\\s])?${property}:\\s*([^;}]+)`))?.[1]?.trim()).find(Boolean);
const keyframesOf = (node: Element) => {
  const named = ruled(node, "animation-name");
  return named === undefined ? "" : (sheetText().match(new RegExp(`@keyframes ${named}\\s*\\{[\\s\\S]*?\\}\\s*\\}`))?.[0] ?? "");
};
const seconds = (ms: number) => new RegExp(`^(${ms}ms|${ms / 1000}s)$`);
const arriving = () => document.querySelector<HTMLElement>('[data-testid="page-arriving"]');
const copies = () => [...document.querySelectorAll<HTMLElement>("[inert]")];
/** Nothing around the page moves it as well: the platform's modal is told to stand still. */
function nothingElseMoves(page: HTMLElement): void {
  for (let around = page.parentElement; around !== null && around !== document.body; around = around.parentElement) {
    expect(ruled(around, "animation-name")).toBeUndefined();
  }
}

describe("a page with Close", () => {
  const page = (touch: boolean) => createElement(PageModal, { name: "Connect storage", touch, onRequestClose: () => {}, children: createElement("p", null, "Connect storage") });

  test.each([
    ["on a phone", true],
    ["on a computer", false],
  ])("%s it fades in where it is, rising 12, at the middle speed, and never slides up from the bottom", async (_where, touch) => {
    await show(page(touch));
    const arrived = arriving()!;
    expect(arrived.textContent).toBe("Connect storage");
    expect(keyframesOf(arrived)).toContain("translateY(12px)");
    expect(keyframesOf(arrived)).toMatch(/opacity:\s*0/);
    expect(ruled(arrived, "animation-duration")).toMatch(seconds(motion.layoutMs));
    expect(ruled(arrived, "animation-timing-function")).toBe(motion.ease);
    nothingElseMoves(arrived);
  });

  test("its ground covers the app at once: only what is on it fades, so two pages of words are never read together", async () => {
    await show(page(true));
    const ground = arriving()!.parentElement!;
    expect(ground.style.backgroundColor || ruled(ground, "background-color")).toBeTruthy();
    nothingElseMoves(arriving()!);
    // And the platform's modal holds no white sheet behind it, a flash on a dark page.
    const modal = document.querySelector('[aria-modal="true"]')!;
    expect(ruled(modal, "background-color") ?? "").not.toMatch(/white|255,\s*255,\s*255/);
  });

  test("closed, its words fade where they are at the quick speed, on a ground that stays till they are gone", async () => {
    await show(page(true));
    await show(null);
    expect(arriving()).toBeNull();
    const [copy] = copies();
    expect(copy!.textContent).toBe("Connect storage");
    expect(copy!.style.pointerEvents).toBe("none");
    // One thing moves, and it is what is on the page, not the page.
    expect(played.map((each) => each.on)).toEqual([copy!.firstElementChild]);
    expect(played[0]!.timing).toMatchObject({ duration: motion.quickMs, easing: motion.ease });
    expect(played[0]!.frames.map((each) => each.opacity)).toEqual(["1", 0]);
    expect(played[0]!.frames[0]!.transform).toBe(played[0]!.frames[1]!.transform);
    act(() => void jest.advanceTimersByTime(motion.quickMs));
    expect(copies()).toHaveLength(0);
  });

  test("closed half way down, it does not jump to its top as it goes", async () => {
    await show(createElement(PageModal, { name: "Connect storage", touch: true, onRequestClose: () => {}, children: createElement("div", { "data-list": "" }, createElement("p", null, "Storage")) }));
    document.querySelector("[data-list]")!.scrollTop = 420;
    await show(null);
    expect(copies()[0]!.querySelector("[data-list]")!.scrollTop).toBe(420);
  });

  test("with reduced motion it leaves nothing behind", async () => {
    reduce = true;
    await show(page(true));
    await show(null);
    expect(copies()).toHaveLength(0);
  });

  test.each([
    ["a phone's settings", 390],
    ["a computer's settings", 1280],
  ])("%s arrive the same way", async (_what, px) => {
    width(px);
    await show(createElement(Overlay, { title: "Settings", onDismiss: () => {}, testID: "settings", children: createElement("p", null, "Profile") }));
    const arrived = arriving()!;
    expect(arrived.querySelector('[data-testid="settings-close"]')).not.toBeNull();
    expect(keyframesOf(arrived)).toContain("translateY(12px)");
    expect(ruled(arrived, "animation-duration")).toMatch(seconds(motion.layoutMs));
    nothingElseMoves(arrived);
  });
});

describe("a page inside settings", () => {
  const settings = (page: string) => createElement(Overlay, { title: "Settings", page, onBack: page === "" ? undefined : () => {}, onDismiss: () => {}, testID: "settings", children: createElement("p", null, page || "list") });
  const slide = () => document.querySelector<HTMLElement>('[data-testid="settings-page"]')!;

  test("on a computer a section fades in with a nudge from the right, and the list comes back from the left", async () => {
    width(1280);
    await show(settings(""));
    played = [];
    await show(settings("storage"));
    expect(played.map((each) => [each.on, each.frames[0], each.timing.duration])).toEqual([[slide(), { opacity: 0, transform: "translateX(24px)" }, motion.layoutMs]]);
    played = [];
    await show(settings(""));
    expect(played.map((each) => [each.on, each.frames[0]])).toEqual([[slide(), { opacity: 0, transform: "translateX(-24px)" }]]);
  });

  test("on a phone a section crosses in from the right, a third of the screen, under a bar that stays", async () => {
    await show(settings(""));
    played = [];
    await show(settings("storage"));
    expect(played.map((each) => [each.on, each.frames[0], each.timing.duration])).toEqual([[slide(), { opacity: 0, transform: "translateX(130px)" }, motion.crossMs]]);
    expect(slide().textContent).toBe("storage");
    // The bar is not inside what slides.
    expect(slide().querySelector('[data-testid="settings-back"]')).toBeNull();
  });
});

describe("a page pushed on a phone", () => {
  /** A list a phone pushes a chat over, and the same chat in a side panel once the window is wide. */
  function Bots({ chat, phone = true, level = 0 }: { chat: string | null; phone?: boolean; level?: number }) {
    const arrives = usePushedOver(chat !== null && phone, phone);
    return chat !== null && phone ? createElement(PushedPage, { name: "Chat", onBack: () => {}, arrives, level, children: createElement("p", null, chat) }) : null;
  }
  // The list is a page itself, and that whole page is what comes back.
  const bots = (chat: string | null, more: { phone?: boolean; level?: number } = {}) =>
    createElement(PageSlide, { pageKey: "bots", directionOf: () => "forward" as const, testID: "bots", children: createElement(Bots, { chat, ...more }) });
  const pushed = () => document.querySelector<HTMLElement>('[data-testid="page-pushed"]');
  const list = () => document.querySelector<HTMLElement>('[data-testid="bots"]')!;
  const from = (x: number) => [
    { opacity: 0, transform: `translateX(${x}px)` },
    { opacity: 1, transform: "none" },
  ];

  test("comes from the right, a third of the screen, at the slowest speed, on a ground that covers the list at once", async () => {
    await show(bots(null));
    expect(played).toHaveLength(0);
    await show(bots("Ada"));
    expect(pushed()!.textContent).toBe("Ada");
    // No `fill`: nothing is left on the page when it has arrived.
    expect(played).toEqual([{ on: pushed(), frames: from(130), timing: { duration: motion.crossMs, easing: motion.ease } }]);
    const ground = pushed()!.parentElement!.parentElement!;
    expect(ground.style.backgroundColor || ruled(ground, "background-color")).toBeTruthy();
    // What slides has no ground of its own to show an edge.
    expect(pushed()!.querySelectorAll('[style*="background-color"]')).toHaveLength(0);
    nothingElseMoves(pushed()!);
  });

  test("going back it is gone at once, and the list under it arrives from the left at the slowest speed", async () => {
    await show(bots(null));
    await show(bots("Ada"));
    played = [];
    await show(bots(null));
    expect(pushed()).toBeNull();
    expect(copies()).toHaveLength(0);
    expect(played).toEqual([{ on: list(), frames: from(-130), timing: { duration: motion.crossMs, easing: motion.ease } }]);
  });

  test("opened again while the list is still coming back, the list stops: two pages never cross", async () => {
    await show(bots(null));
    await show(bots("Ada"));
    await show(bots(null));
    expect(stopped).not.toContain(list());
    await show(bots("Ada"));
    expect(stopped.at(-1)).toBe(list());
  });

  test("a chat's own settings come from the right, and the chat back from the left", async () => {
    await show(bots(null));
    await show(bots("Ada"));
    played = [];
    await show(bots("Ada's settings", { level: 1 }));
    await show(bots("Ada"));
    expect(played.map((each) => [each.on, each.frames])).toEqual([
      [pushed(), from(130)],
      [pushed(), from(-130)],
    ]);
  });

  test("a window made wider or narrower is not a navigation: neither the chat nor the list arrives", async () => {
    await show(bots(null));
    await show(bots("Ada"));
    played = [];
    await show(bots("Ada", { phone: false }));
    await show(bots("Ada"));
    expect(pushed()!.textContent).toBe("Ada");
    expect(played).toHaveLength(0);
  });

  test("leaving the list altogether with a chat open brings nothing back", async () => {
    await show(bots(null));
    await show(bots("Ada"));
    played = [];
    await show(null);
    expect(played).toHaveLength(0);
  });
});

describe("a page on a phone", () => {
  const deeper = (from: string, to: string) => (to.startsWith(`${from}/`) ? "forward" : "back") as "forward" | "back";
  const at = (pageKey: string) => createElement(PageSlide, { pageKey, directionOf: deeper, testID: "page-slide", children: createElement("p", null, pageKey) });
  const slide = () => document.querySelector<HTMLElement>('[data-testid="page-slide"]')!;

  test("is moved by the browser, whose clock starts when the page is painted, and keeps no transform afterwards", async () => {
    await show(at("projects"));
    await show(at("projects/harbor"));
    expect(played.map((each) => [each.on, each.frames, each.timing])).toEqual([
      [
        slide(),
        [
          { opacity: 0, transform: "translateX(130px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: motion.crossMs, easing: motion.ease },
      ],
    ]);
    expect(slide().style.transform).toBe("");
    expect(slide().style.opacity).toBe("");
  });

  test("a window made wider is not a navigation: the page it is on does not arrive again", async () => {
    await show(at("projects"));
    await show(at("projects/harbor"));
    expect(played).toHaveLength(1);
    // Wide enough to be a computer, where a page arrives at another speed. Nothing was opened.
    width(1280);
    await show(at("projects/harbor"));
    expect(played).toHaveLength(1);
  });

  test("with reduced motion nothing is asked to move", async () => {
    // The app's shared answer is "motion is allowed" in this file, so this is the other switch: a page that is told not to.
    await show(createElement(PageSlide, { pageKey: "projects", directionOf: deeper, enabled: false, testID: "page-slide", children: null }));
    await show(createElement(PageSlide, { pageKey: "projects/harbor", directionOf: deeper, enabled: false, testID: "page-slide", children: null }));
    expect(played).toHaveLength(0);
  });
});

describe("a page on a computer", () => {
  const deeper = (from: string, to: string) => (to.startsWith(`${from}/`) ? "forward" : "back") as "forward" | "back";
  const at = (pageKey: string) => createElement(PageSlide, { pageKey, directionOf: deeper, testID: "page-slide", children: createElement("p", null, pageKey) });
  const slide = () => document.querySelector<HTMLElement>('[data-testid="page-slide"]')!;

  test("fades in with a nudge of 24 from the right at the middle speed, and keeps no transform afterwards", async () => {
    width(1280);
    await show(at("projects"));
    // Arriving in the app is not a navigation.
    expect(played).toHaveLength(0);
    await show(at("projects/harbor"));
    expect(played).toHaveLength(1);
    expect(played[0]!.on).toBe(slide());
    expect(played[0]!.frames).toEqual([
      { opacity: 0, transform: "translateX(24px)" },
      { opacity: 1, transform: "none" },
    ]);
    // No `fill`: when it ends the page is an ordinary box again, so a full-window picture inside a note
    // (`position: fixed`) is still placed against the window and not against a moved page.
    expect(played[0]!.timing).toEqual({ duration: motion.layoutMs, easing: motion.ease });
    expect(slide().style.transform).toBe("");
    expect(slide().style.opacity).toBe("");
  });

  test("going back, it comes from the left", async () => {
    width(1280);
    await show(at("projects/harbor"));
    await show(at("projects"));
    expect(played[0]!.frames[0]).toEqual({ opacity: 0, transform: "translateX(-24px)" });
  });

  const visited = (paths: string[], at: number) => setPagesBeside({ entries: paths.map((path) => ({ kind: "path", path })), at });
  test("the page before this one is back, whatever opens it, and the one after it is forward", () => {
    // Two notes side by side, which no path can put in order.
    visited(["projects/a.md", "areas/b.md"], 1);
    expect(computerSlideDirection("areas/b.md", "projects/a.md")).toBe("back");
    // Forward again to a folder above, which its path alone would call back.
    visited(["projects/a.md", "projects"], 0);
    expect(computerSlideDirection("projects/a.md", "projects")).toBe("forward");
    // Anywhere else goes by the path, as before.
    visited(["projects/a.md"], 0);
    expect(computerSlideDirection("projects/a.md", "projects")).toBe("back");
    expect(computerSlideDirection("projects/a.md", "areas/b.md")).toBe("forward");
    visited([], -1);
  });

  test("the note's pane draws the slide in the computer's layout too", async () => {
    width(1280);
    const padding = { viewport: { top: 0, bottom: 0 }, content: { top: 0, bottom: 0 } };
    await show(createElement(DocumentSurface, { selected: null, compact: false, commsRoute: null, padding: padding as never, openDocument: createElement("p", null, "Notes"), notices: null }));
    expect(slide().textContent).toBe("Notes");
  });
});
