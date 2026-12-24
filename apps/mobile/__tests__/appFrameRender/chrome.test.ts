/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import {
  appRegionOf,
  installMacShell,
  layout,
  mountFrame,
  space,
  removeShell,
  setTopChromeHoldsLights,
  SHELL_TITLE_BAND_LEAD_PX,
  styleOf,
  TogglesProbe,
  topChromeHoldsLights,
  tauriHandleOf,
} from "./fixtures";

/**
 * THE TAB SLOT IS THE POINTER LAYOUT'S, AND THE FRAME SAYS SO ITSELF.
 *
 * Tabs are a pointer instrument — a phone has `RecentSheet` over `history.ts`
 * — and `console/_layout.tsx` has always guarded the slot with `!phone`. That
 * guard is worth keeping, because it avoids building a strip nothing will
 * draw, but it is the *caller's*, and a prop whose contract lives only in its
 * callers is one a caller can break in silence.
 *
 * One did. `AppFrameVisualFixture` passed `tabs` unconditionally, so a 390pt
 * board came back with a pointer tab strip lying across the top of the phone's
 * note. Nothing in the suite failed; it was visible only in a screenshot taken
 * to compare against the design canvas — which is exactly the class of bug
 * this file exists to convert into a failing test.
 *
 * `mountFrame` now passes `tabs` at every width for that reason.
 */
describe("the tab slot belongs to the pointer layout", () => {
  test("a wide window draws it", () => {
    const frame = mountFrame(1280);
    expect(frame.find("tabs")).not.toBeNull();
    frame.unmount();
  });

  test("a phone does not, however unconditionally it is passed", () => {
    const frame = mountFrame(390);
    expect(frame.find("tabs")).toBeNull();
    frame.unmount();
  });

  test("and a rotation into a phone width takes it away again", () => {
    // The live case: a window dragged narrow, not a fresh mount. The slot is a
    // render-time condition rather than a mount-time one, and this is what
    // says so.
    const frame = mountFrame(1280);
    expect(frame.find("tabs")).not.toBeNull();

    act(() => frame.resize(390));
    expect(frame.find("tabs")).toBeNull();
    frame.unmount();
  });
});

/* -------------------------------------------------------------------------- */
/* the desktop shell's traffic lights, in the bar rather than above it         */
/* -------------------------------------------------------------------------- */

/**
 * THE 45PT BAND ABOVE THE 45PT BAR.
 *
 * `docs/decisions/desktop.md`, "The band moves into the bar". Inside the shell
 * the console drew an empty reservation strip on top of a top bar exactly as
 * tall — 90pt of chrome before the first note, half of it blank, where the Mac
 * apps this is compared to put the buttons *in* the bar.
 *
 * `shellTitleBand.test.ts` pins the rules and the band's own two components.
 * What is only checkable here is the bar itself: that it leaves the room, that
 * it becomes the window's handle, and that **every slot a route fills opts
 * back out** — the failure this change was warned about, where a click on the
 * context chip drags the window instead of opening the switcher.
 */
describe("the top bar holds the traffic lights", () => {
  beforeEach(() => {
    removeShell();
    setTopChromeHoldsLights("appframe-render-test", false);
  });

  afterEach(() => {
    removeShell();
    setTopChromeHoldsLights("appframe-render-test", false);
  });

  test("a Mac shell at a pointer density: the bar leaves the room and takes the job", () => {
    installMacShell();
    const mounted = mountFrame(1400);

    const bar = mounted.find("app-top-bar");
    expect(bar).not.toBeNull();
    // With the tree a column, the room is left by the column's own head —
    // the stretch of the bar over the tree — which starts at the window edge.
    expect(styleOf(bar!, "padding-left")).toBe("0px");
    expect(styleOf(mounted.find("frame-column-head")!, "padding-left")).toBe(
      `${SHELL_TITLE_BAND_LEAD_PX}px`,
    );
    expect(appRegionOf(bar!)).toBe("drag");
    // The Tauri app draws in WebKit, which has no `app-region`; Tauri reads this (`engine/dragHandle.ts`).
    expect(tauriHandleOf(bar!)).toBe("deep");
    // ...and the band above the whole app is told to stand down.
    expect(topChromeHoldsLights()).toBe(true);

    mounted.unmount();
  });

  test("EVERY SLOT A ROUTE FILLS OPTS OUT OF THE DRAG", () => {
    /*
      The rule `docs/decisions/desktop.md` named as the thing this change
      needed: with the bar a drag region, a control inside it moves the window
      instead of activating unless it says otherwise. Asserted on the slots
      rather than on the stubs inside them, because that is where the guard
      lives — a route may put anything in these, and a guard on the contents
      would hold only for the controls somebody remembered.
    */
    installMacShell();
    const mounted = mountFrame(1400);

    for (const testId of ["switcher", "tabs", "trailing"]) {
      const stub = mounted.find(testId);
      expect(stub).not.toBeNull();
      const slot = stub!.parentElement as HTMLElement;
      expect(appRegionOf(slot)).toBe("no-drag");
      expect(tauriHandleOf(slot)).toBe("false");
    }

    mounted.unmount();
  });

  test("...and what is left over is still the window's handle", () => {
    // The bar's own background — the gaps between slots and the air above the
    // tabs, which hang from its foot — is what a person grabs. If the bar
    // itself ever stopped being `drag`, the top edge would be dead.
    installMacShell();
    const mounted = mountFrame(1400);
    expect(appRegionOf(mounted.find("app-top-bar")!)).toBe("drag");
    mounted.unmount();
  });

  test("a Mac shell narrowed to a phone's width keeps the desktop bar, lights and all", () => {
    /*
      The Mac app never takes the phone layout (Dev2, 2026-10-21: "desktop app
      should never have the mobile view"; `pageInDesktopShell` in
      features/app/frame.ts). A build from before the shell's width floor can
      still be dragged this narrow, and what it gets is the medium frame, whose
      bar goes on holding the traffic lights.
    */
    installMacShell();
    const mounted = mountFrame(390);

    expect(topChromeHoldsLights()).toBe(true);
    expect(appRegionOf(mounted.find("app-top-bar")!)).toBe("drag");
    expect(styleOf(mounted.find("frame-column-head")!, "padding-left")).toBe(
      `${SHELL_TITLE_BAND_LEAD_PX}px`,
    );

    mounted.unmount();
  });

  test("NARROWING A SHELL WINDOW KEEPS THE JOB, AND WIDENING KEEPS IT TOO", () => {
    installMacShell();
    const mounted = mountFrame(1400);
    expect(topChromeHoldsLights()).toBe(true);

    mounted.resize(390);
    expect(topChromeHoldsLights()).toBe(true);
    expect(appRegionOf(mounted.find("app-top-bar")!)).toBe("drag");

    mounted.resize(1400);
    expect(topChromeHoldsLights()).toBe(true);
    expect(styleOf(mounted.find("frame-column-head")!, "padding-left")).toBe(
      `${SHELL_TITLE_BAND_LEAD_PX}px`,
    );

    mounted.unmount();
  });

  test("the frame leaving gives the job back, so the next route gets its band", () => {
    installMacShell();
    const mounted = mountFrame(1400);
    expect(topChromeHoldsLights()).toBe(true);
    mounted.unmount();
    expect(topChromeHoldsLights()).toBe(false);
  });

  test("with no tree to head, the bar itself leaves the room, as it always did", () => {
    installMacShell();
    const mounted = mountFrame(1400, "the note", { explorer: false });
    expect(mounted.find("frame-column-head")).toBeNull();
    expect(styleOf(mounted.find("app-top-bar")!, "padding-left")).toBe(
      `${SHELL_TITLE_BAND_LEAD_PX}px`,
    );
    mounted.unmount();
  });

  test("FULL SCREEN: THE BUTTONS ARE GONE, AND SO IS THEIR ROOM", () => {
    /*
      The owner's words: "take into consideration the spacing needed for
      desktop traffic lights and it reverting when the traffic lights are
      gone". macOS hides the buttons in full screen, and a window in full
      screen is exactly the screen's size — which no ordinary window can be.
    */
    installMacShell();
    const restore = fillScreen(true);
    try {
      const mounted = mountFrame(1400);
      const head = mounted.find("frame-column-head")!;
      expect(styleOf(head, "padding-left")).not.toBe(`${SHELL_TITLE_BAND_LEAD_PX}px`);
      expect(styleOf(head, "padding-left")).toBe(`${space.x3}px`);
      // Still the frame's job: the band above the app must not come back and
      // add a 45pt strip for buttons that are not there either.
      expect(topChromeHoldsLights()).toBe(true);

      // And leaving full screen brings the room back.
      fillScreen(false);
      mounted.resize(1400);
      expect(styleOf(mounted.find("frame-column-head")!, "padding-left")).toBe(
        `${SHELL_TITLE_BAND_LEAD_PX}px`,
      );
      mounted.unmount();
    } finally {
      restore();
    }
  });

  test("AN ORDINARY BROWSER TAB PAYS NOTHING — no lead, no drag region", () => {
    // There are no buttons to clear and no window to drag. 84pt of leading
    // inset here would be 84pt of nothing, on every desktop browser.
    removeShell();
    const mounted = mountFrame(1400);

    const bar = mounted.find("app-top-bar");
    expect(styleOf(bar!, "padding-left")).not.toBe(`${SHELL_TITLE_BAND_LEAD_PX}px`);
    expect(styleOf(mounted.find("frame-column-head")!, "padding-left")).toBe(`${space.x3}px`);
    expect(appRegionOf(bar!)).toBeNull();
    expect(tauriHandleOf(bar!)).toBeNull();
    expect(topChromeHoldsLights()).toBe(false);

    mounted.unmount();
  });
});

/**
 * Make the window exactly the screen's size (full screen) or smaller, and
 * return how to put the real values back.
 */
function fillScreen(fills: boolean): () => void {
  const screen = { width: 1512, height: 982 };
  Object.defineProperty(window, "screen", {
    value: { ...window.screen, width: screen.width, height: screen.height },
    configurable: true,
  });
  Object.defineProperty(window, "outerWidth", {
    value: fills ? screen.width : 1400,
    configurable: true,
  });
  Object.defineProperty(window, "outerHeight", {
    value: fills ? screen.height : 900,
    configurable: true,
  });
  window.dispatchEvent(new Event("resize"));
  return () => {
    Object.defineProperty(window, "outerWidth", { value: 0, configurable: true });
    Object.defineProperty(window, "outerHeight", { value: 0, configurable: true });
  };
}

/**
 * THE RIGHT PANEL, ON THE GLASS.
 *
 * `appFrame.test.ts` pins which arm of `Regions.aside` each density answers.
 * This is the half that file explicitly defers to here, plus the two claims
 * that are only true of a rendered tree:
 *
 *  - **the scrim does not cover the file tree.** `Regions.scrim` is one
 *    boolean and cannot say what it lies over, so the region sweep states the
 *    rule as "a column is never the panel a scrim is dismissing" and leaves
 *    "and is not covered by it" to this file. At `medium` the panel is over
 *    the note while the tree keeps its column, and a full-body scrim would
 *    grey out and make inert the region somebody reaches for to leave;
 *  - **the control and the region agree.** A toggle drawn where the command is
 *    a no-op, or a panel with no way to open it, is the pair `frame.ts` spends
 *    a section keeping honest, and neither is visible in a pure function.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. The scrim's `left` offset removed, so it covers the body.
 *     → **1 fails**: `the scrim spares the file tree beside it`.
 *  2. `asideToggle` dropped to `asideToggleFor(density) !== null`, ignoring
 *     whether a panel was supplied.
 *     → **1 fails**: `a surface with no panel is offered no way to open one`.
 *  3. `toggleAside` written without its `asideToggleFor` guard, so a press at
 *     compact writes `asideOpen`.
 *     → **1 fails**: `pressing at a phone width opens nothing, then or later`.
 *
 *     The test had to grow its second half before this sabotage could fail it,
 *     and that is the finding rather than a detail. Asserting only that the
 *     panel is absent at compact passes with the guard gone — `regionsFor`
 *     refuses to *draw* one there whatever the preference says — so the
 *     written state was wrong and invisible, surfacing on the next resize.
 *     Which is the ⌘B failure exactly: a command writing a field the layout it
 *     was pressed on never reads.
 */
describe("the right panel", () => {
  /*
    No button for it in the top bar (Dev2, 2026-11-19, on that button:
    "remove"). At a pointer density a supplied panel is always there: shut, it
    is its strip of tabs in a slim column, and the panel's own tabs open it.
    The probe stands in for those tabs, which belong to the console's panel.
  */
  const whole = (frame: ReturnType<typeof mountFrame>) => frame.find("probe-aside-whole")?.textContent;
  const probe = () => createElement(TogglesProbe);

  test("a desktop draws the shut panel as a strip, and opens it beside the note", () => {
    const frame = mountFrame(1440, probe());
    expect(frame.find("frame-aside-toggle")).toBeNull();
    expect(frame.find("aside")).not.toBeNull();
    expect(whole(frame)).toBe("false");

    frame.press("probe-toggle-aside");

    expect(whole(frame)).toBe("true");
    // Beside, not over: no scrim, and the tree is still there.
    expect(frame.find("frame-scrim")).toBeNull();
    expect(frame.find("explorer")).not.toBeNull();
    frame.unmount();
  });

  test("a tablet draws the strip beside the note, and opens the panel over it behind a scrim", () => {
    const frame = mountFrame(1000, probe());
    expect(frame.find("aside")).not.toBeNull();
    expect(frame.find("frame-scrim")).toBeNull();

    frame.press("probe-toggle-aside");
    expect(frame.find("frame-scrim")).not.toBeNull();
    frame.unmount();
  });

  /**
   * The drawing fact `appFrame.test.ts` defers to this file.
   *
   * The scrim starts where the editor does. Asserted through the injected
   * stylesheet rather than by eye, because jsdom lays nothing out: the style
   * react-native-web resolves for the scrim carries the offset or it does not.
   */
  test("the scrim spares the file tree beside it", () => {
    const frame = mountFrame(1000, probe());
    frame.press("probe-toggle-aside");

    const scrim = frame.find("frame-scrim");
    expect(scrim).not.toBeNull();
    const left = window.getComputedStyle(scrim!).left;
    // The tree's own width, so everything left of it is untouched.
    expect(left).toBe(`${layout.explorerWidth}px`);
    frame.unmount();
  });

  test("and covers everything when there is no tree to spare", () => {
    const frame = mountFrame(1000, probe(), { explorer: false });
    frame.press("probe-toggle-aside");

    const scrim = frame.find("frame-scrim");
    expect(scrim).not.toBeNull();
    expect(window.getComputedStyle(scrim!).left).toBe("0px");
    frame.unmount();
  });

  test("a phone draws no panel and offers no control", () => {
    const frame = mountFrame(390);
    expect(frame.find("frame-aside-toggle")).toBeNull();
    expect(frame.find("aside")).toBeNull();
    frame.unmount();
  });

  /**
   * The command is a genuine no-op at compact, not merely unreachable: a chord
   * or a console could reach the frame API, and a `toggleAside` that wrote the
   * preference anyway would leave the panel open the moment somebody widened
   * the window, with nothing on the phone having said so.
   */
  test("pressing at a phone width opens nothing, then or later", () => {
    const frame = mountFrame(390, probe());
    frame.press("probe-toggle-aside");
    expect(frame.find("aside")).toBeNull();

    // Widen it: the strip, not the panel, because nothing was written.
    frame.resize(1440);
    expect(whole(frame)).toBe("false");
    frame.unmount();
  });

  test("a surface with no panel has no strip and no control", () => {
    const frame = mountFrame(1440, "the note", { aside: false });
    expect(frame.find("frame-aside-toggle")).toBeNull();
    expect(frame.find("aside")).toBeNull();
    frame.unmount();
  });

  test("closing it puts it back to its strip", () => {
    const frame = mountFrame(1440, probe());
    frame.press("probe-toggle-aside");
    expect(whole(frame)).toBe("true");

    frame.press("probe-toggle-aside");
    expect(whole(frame)).toBe("false");
    expect(frame.find("aside")).not.toBeNull();
    frame.unmount();
  });

  /**
   * A preference, so it survives the window changing shape — which is the
   * whole reason `asideOpen` is not cleared by `panelsClearedFor`. What it
   * *draws* as changes with the density; that it is open does not.
   */
  test("it is still open after the window changes shape", () => {
    const frame = mountFrame(1440, probe());
    frame.press("probe-toggle-aside");
    expect(frame.find("frame-scrim")).toBeNull();

    frame.resize(1000);
    expect(whole(frame)).toBe("true");
    expect(frame.find("frame-scrim")).not.toBeNull();

    frame.resize(1440);
    expect(whole(frame)).toBe("true");
    expect(frame.find("frame-scrim")).toBeNull();
    frame.unmount();
  });

  test("pressing the scrim shuts it to its strip", () => {
    const frame = mountFrame(1000, probe());
    frame.press("probe-toggle-aside");
    expect(frame.find("frame-scrim")).not.toBeNull();

    frame.press("frame-scrim");
    expect(frame.find("frame-scrim")).toBeNull();
    expect(whole(frame)).toBe("false");
    expect(frame.find("aside")).not.toBeNull();
    frame.unmount();
  });

  /**
   * A column is resizable and an overlay is not, and that is not an oversight.
   * The overlay is pinned to the trailing edge over the note, so dragging its
   * edge would resize a thing that is already covering the thing it would be
   * making room in. The strip is not resizable either: it is its tabs' width.
   */
  test("the open column has a drag handle; the strip and the overlay do not", () => {
    const wide = mountFrame(1440, probe());
    expect(wide.find("aside-resizer")).toBeNull();
    wide.press("probe-toggle-aside");
    expect(wide.find("aside-resizer")).not.toBeNull();
    wide.unmount();

    const tablet = mountFrame(1000, probe());
    tablet.press("probe-toggle-aside");
    expect(tablet.find("aside-resizer")).toBeNull();
    tablet.unmount();
  });
});

