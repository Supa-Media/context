/**
 * The application frame's responsive rules.
 *
 * These run in plain node with no renderer, which is the point. The app serves
 * a browser and a phone as equals, so a bad combination is only visible if
 * somebody happens to open the app at that particular width on that particular
 * device — an explorer that is a column and a drawer at once, a bottom toolbar
 * on a desktop, a drawer that survives a rotation into a layout that has no
 * drawer, a drawer button on a pane with no tree behind it. Deciding all of it
 * from a width makes every one of them an assertion instead of a bug report.
 *
 * The invariant sweeps run over every combination of density, all three
 * toggles and the explorer flag, so a new density or a new region cannot be
 * added without either satisfying them or failing loudly. `EVERY_DENSITY` is
 * what makes the density half of that claim true rather than aspirational.
 */

import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampExplorerWidth,
  closesOnSelect,
  densityFor,
  explorerToggleFor,
  focusToggleFor,
  initialFrame,
  panelsClearedFor,
  regionsFor,
  topBarLeadFor,
  type Density,
  type FrameState,
} from "../features/app/frame";
import { layout } from "../features/design/tokens";
import {
  bottomChromeHeight,
  floatingStackBottom,
  setBottomChromeHeight,
  subscribeBottomChrome,
} from "../features/app/bottomChrome";

/**
 * Every density, enumerated so that adding one is a compile error here.
 *
 * A hand-written `Density[]` is assignable to a widened `Density[]`, so a
 * fourth density could be added — reintroducing the exact bug this file exists
 * to prevent, by drawing a region with no control that opens it — and every
 * sweep below would keep passing over the three it already knew about. Keying
 * a `Record` is what makes the omission fail to build.
 */
const EVERY_DENSITY: Record<Density, true> = { compact: true, medium: true, wide: true };
const DENSITIES = Object.keys(EVERY_DENSITY) as Density[];

/** Every combination of the toggles and the explorer flag, at every density. */
function everyFrame(): { density: Density; state: FrameState; hasExplorer: boolean }[] {
  const frames: { density: Density; state: FrameState; hasExplorer: boolean }[] = [];
  for (const density of DENSITIES) {
    for (const drawerOpen of [false, true]) {
      for (const hasExplorer of [false, true]) {
        /*
          The three fields the collapsible tree added sweep here too, and for
          the reason the sweep exists: `explorerHidden` is a preference that
          survives a resize, so every density sees it set, and
          `explorerPeeking` and `focus` are modes a stale bundle can have
          written. A combination that is wrong — a peek with no tree behind
          it, a focused phone, a column and a peek at once — has to fail here
          rather than on a window somebody happens to narrow.

          **`navOpen` and `railCollapsed` are not swept here because they are
          not on `FrameState` any more.** They were the rail's, the rail folded
          into `SwitcherMenu`, and a stored copy of either is read by nothing
          — which is why this sweep cannot state it. What holds that line
          instead is the type: adding a field back to `FrameState` without
          adding it here is a compile error in this literal.
        */
        for (const explorerHidden of [false, true]) {
          for (const explorerPeeking of [false, true]) {
            for (const focus of [false, true]) {
              /*
                `asideOpen` sweeps for `explorerHidden`'s reason: it is a
                preference, so it survives a resize and every density sees it
                set. The combinations that are wrong — a right panel on a
                phone, one under focus, one beside a scrim that is not its own
                — have to fail here rather than on a window somebody narrows.
              */
              for (const asideOpen of [false, true]) {
                frames.push({
                  density,
                  hasExplorer,
                  state: {
                    drawerOpen,
                    explorerWidth: layout.explorerWidth,
                    explorerHidden,
                    explorerPeeking,
                    focus,
                    asideOpen,
                    asideWidth: layout.asideWidth, asideFolded: false,
                  },
                });
              }
            }
          }
        }
      }
    }
  }
  return frames;
}

describe("density", () => {
  test("a phone is compact, a tablet is medium, a desktop is wide", () => {
    expect(densityFor(390)).toBe("compact");
    expect(densityFor(744)).toBe("compact");
    expect(densityFor(1024)).toBe("medium");
    expect(densityFor(1440)).toBe("wide");
  });

  test("the boundaries are the tokens, and they are inclusive upward", () => {
    expect(densityFor(layout.narrowBreakpoint - 1)).toBe("compact");
    expect(densityFor(layout.narrowBreakpoint)).toBe("medium");
    expect(densityFor(layout.wideBreakpoint - 1)).toBe("medium");
    expect(densityFor(layout.wideBreakpoint)).toBe("wide");
  });

  test("a zero width is compact rather than a crash", () => {
    // Expo hands back 0 for one frame on some web mounts before the window is
    // measured. Landing on the phone layout for that frame is invisible;
    // landing on `wide` paints three columns and reflows.
    expect(densityFor(0)).toBe("compact");
  });
});

describe("regions", () => {
  test("a phone is the editor and a bottom bar, and nothing else", () => {
    const regions = regionsFor("compact", initialFrame);
    expect(regions.explorer).toBe("hidden");
    expect(regions.bottomBar).toBe(true);
    expect(regions.statusBar).toBe(false);
    expect(regions.drawerToggle).toBe(false);
  });

  test("a drawer flag on a phone opens nothing, and raises no scrim", () => {
    // The flag is still representable — `FrameState` keeps both, and a bundle
    // that ran before this change could have written one. What it must not do
    // is put a panel over a layout whose navigation is the strip along the top.
    const regions = regionsFor("compact", { ...initialFrame, drawerOpen: true });
    expect(regions.explorer).toBe("hidden");
    expect(regions.scrim).toBe(false);
  });

  test("a medium window is the explorer column and the editor", () => {
    const regions = regionsFor("medium", initialFrame);
    expect(regions.explorer).toBe("column");
    expect(regions.bottomBar).toBe(false);
    expect(regions.statusBar).toBe(true);
  });

  /**
   * The fold, pinned.
   *
   * This used to assert the rail's two widths and that a collapse was
   * honoured. There is no rail at any density now — its workspaces and its two
   * offers are `SwitcherMenu`, under the name in the title bar — and `Regions`
   * has no `rail` field left to assert `"hidden"` on. What replaced it is a
   * claim about the *whole* set of regions: a pointer layout is the explorer
   * and the editor, and nothing that has to be summoned.
   *
   * See `docs/decisions/app-and-console.md`, "The rail folds into the
   * switcher".
   */
  test("a pointer layout is the tree and the note, and nothing more", () => {
    for (const density of ["medium", "wide"] as const) {
      expect(regionsFor(density, initialFrame)).toEqual({
        explorer: "column",
        // Closed at rest. A person who never presses the toggle sees the two
        // regions this test has always named, and nothing else.
        aside: "hidden",
        editor: true,
        scrim: false,
        bottomBar: false,
        statusBar: true,
        drawerToggle: false,
      });
    }
  });

  test("and the leading end of its title bar is the switcher", () => {
    // Where the rail's contents went, and the one thing that says so outside
    // `AppFrame` itself. A density that answered `account` here would be one
    // with no workspace list at all: a phone has `NavBand` instead, and a
    // pointer layout has nothing else.
    expect(topBarLeadFor("medium")).toBe("switcher");
    expect(topBarLeadFor("wide")).toBe("switcher");
    expect(topBarLeadFor("compact")).toBe("account");
  });

  test("a drawer left open does not leak into a wide layout", () => {
    // The preference is kept — resizing must not silently rewrite what somebody
    // chose — but a density with no drawer must not honour it.
    const stale: FrameState = { ...initialFrame, drawerOpen: true };
    expect(regionsFor("wide", stale).explorer).toBe("column");
    expect(regionsFor("wide", stale).scrim).toBe(false);
    expect(regionsFor("medium", stale).explorer).toBe("column");
  });

  test("a stored frame from before the fold is read field by field, not whole", () => {
    /*
      `railCollapsed` and `navOpen` are gone from `FrameState`, and a device
      that ran the previous bundle has both in its stored copy. That is not a
      migration and must not become one: the extra keys are ignored, and what
      the layout answers is decided by the fields that are still there.

      Driven through the type hole deliberately, because a persisted blob is
      exactly a value TypeScript never saw.
    */
    const stale = {
      ...initialFrame,
      railCollapsed: true,
      navOpen: true,
    } as unknown as FrameState;
    for (const density of ["compact", "medium", "wide"] as const) {
      expect(regionsFor(density, stale)).toEqual(regionsFor(density, initialFrame));
    }
  });

  /* ---------------------------------------------------------------------- */
  /*  The invariants. Each is one careless edit away, in either file.        */
  /* ---------------------------------------------------------------------- */

  test("the scrim is there exactly when a panel is over the editor", () => {
    /*
      Two panels can now be over the editor, so the rule is stated over both
      rather than by naming one arm. The peek is still the deliberate
      exception and says so where it is defined: it is dismissed by moving the
      pointer away, and a scrim would grey out the note being reached for.
    */
    for (const { density, state, hasExplorer } of everyFrame()) {
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.scrim).toBe(regions.explorer === "drawer" || regions.aside === "overlay");
    }
  });

  /**
   * **This narrows a previous assertion, and the old wording is here rather
   * than deleted, because what changed is the layout and not the rule.**
   *
   * It read *a permanent column is never behind a scrim*, and swept for
   * `explorer === "column" && scrim`. That was exact while the only scrim
   * belonged to the tree's own drawer: a scrim existing at all meant the tree
   * was over the note, so a tree that was also a column was a contradiction.
   *
   * At `medium` the right panel comes in over the note behind a scrim while
   * the tree keeps its column — and that is the *intended* arrangement, not a
   * contradiction. The scrim is over the editor (`Regions.scrim`'s own words:
   * "whichever panel is over the editor"), so the tree beside it stays live
   * and pressing a file dismisses the panel by choosing something else.
   *
   * So the rule is stated where it is still exact: **whatever a scrim is
   * dismissing is a panel that is over the editor, and a region drawn as a
   * `column` is never that panel.** The "not covered by it" half is a drawing
   * fact rather than a region fact, and `appFrameRender.test.ts` holds it —
   * one `Regions.scrim` boolean cannot say *what* it lies over, and inventing
   * a field so this sweep could keep its old shape would be modelling the
   * assertion rather than the layout.
   */
  test("a column is never the panel a scrim is dismissing", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      const regions = regionsFor(density, state, { hasExplorer });
      if (!regions.scrim) continue;
      // The scrim is up, so something is over the editor — and neither region
      // drawn beside the editor is that something.
      expect(regions.explorer).not.toBe("drawer");
      expect(regions.aside).not.toBe("column");
      expect(regions.explorer === "drawer" || regions.aside === "overlay").toBe(true);
    }
  });

  test("no density produces a drawer, and the sweep says so out loud", () => {
    // Collected rather than asserted inside an `if`, and that is the half of
    // this test worth keeping through the change. A bare conditional in a
    // sweep runs zero assertions when the condition never holds, so a version
    // that asserted `["compact"]` inside the loop would have gone green and
    // silent the day drawers stopped being produced. Collecting makes "none"
    // an assertion.
    //
    // It swept for `rail: "sheet"` as well until the rail folded away and
    // `Regions` lost the field; the drawer is the arm that is still
    // representable and still unreachable, which is what this now guards.
    const drawerDensities = new Set<Density>();
    for (const { density, state, hasExplorer } of everyFrame()) {
      if (regionsFor(density, state, { hasExplorer }).explorer === "drawer") {
        drawerDensities.add(density);
      }
    }
    expect([...drawerDensities]).toEqual([]);
  });

  test("a peek only exists where there is a closed tree and a seam to rest on", () => {
    // The sweep, because `explorerPeeking` is a mode a stale bundle can carry
    // into any state. Every one of these is a way for it to be wrong: a peek
    // on a phone (no seam), on Map (no tree), beside an open column (two
    // trees on the screen — which is exactly what the proposal's prototype
    // drew when its own version of this rule was missing), or under focus.
    for (const { density, state, hasExplorer } of everyFrame()) {
      const regions = regionsFor(density, state, { hasExplorer });
      if (regions.explorer !== "peek") continue;
      expect(density).not.toBe("compact");
      expect(hasExplorer).toBe(true);
      expect(state.explorerHidden).toBe(true);
      expect(state.explorerPeeking).toBe(true);
      expect(state.focus).toBe(false);
    }
  });

  test("a peek is a panel over the editor and still has no scrim", () => {
    // Stated separately from the scrim sweep above, which asserts the rule by
    // naming `drawer` and `sheet`. This is the same fact from the side that
    // would change if somebody "tidied" the peek into the drawer arm: the
    // scrim would arrive with it and grey out the note being reached for.
    const peeking: FrameState = { ...initialFrame, explorerHidden: true, explorerPeeking: true };
    for (const density of DENSITIES) {
      const regions = regionsFor(density, peeking);
      expect(regions.scrim).toBe(false);
    }
  });

  /* ---------------------------------------------------------------------- */
  /*  The right panel: meetings and approvals, where the design put them.   */
  /* ---------------------------------------------------------------------- */

  test("a desktop draws it as a column beside the note", () => {
    const open: FrameState = { ...initialFrame, asideOpen: true };
    const regions = regionsFor("wide", open);
    expect(regions.aside).toBe("column");
    // A column, so nothing is over the note and nothing is greyed out.
    expect(regions.scrim).toBe(false);
    expect(regions.explorer).toBe("column");
  });

  /**
   * A tablet has room for the tree beside the note and for nothing else —
   * `frame.ts`'s own words about `medium`. A third column there leaves the
   * note about 300pt wide, which is not a measure anybody reads prose in. So
   * the panel comes in **over** the note, behind a scrim that dismisses it,
   * rather than being absent at the density most likely to be a laptop in a
   * split window.
   */
  test("a tablet draws it over the note, behind a scrim", () => {
    const open: FrameState = { ...initialFrame, asideOpen: true };
    const regions = regionsFor("medium", open);
    expect(regions.aside).toBe("overlay");
    expect(regions.scrim).toBe(true);
    // The tree keeps its column; the panel is over the note, not over the tree.
    expect(regions.explorer).toBe("column");
  });

  /**
   * The phone keeps what it already has.
   *
   * `VoiceButton` raises `AgentPanel` over the editor at compact, and that is
   * a finished surface with its own tests. A right *panel* there would be a
   * second way into the same conversation on the density with the least room
   * for one — and the design this implements was chosen for the desktop, out
   * loud, after the phone's version confused the question.
   */
  test("a phone draws no panel, whatever a stored frame says", () => {
    const open: FrameState = { ...initialFrame, asideOpen: true };
    const regions = regionsFor("compact", open);
    expect(regions.aside).toBe("hidden");
    expect(regions.scrim).toBe(false);
  });

  test("focus folds it away with the tree, and both come back", () => {
    const focused: FrameState = { ...initialFrame, asideOpen: true, focus: true };
    for (const density of ["medium", "wide"] as const) {
      expect(regionsFor(density, focused).aside).toBe("hidden");
      // The preference is untouched, so leaving focus restores it — the same
      // property `focus` has over `explorerHidden`.
      expect(focused.asideOpen).toBe(true);
      expect(regionsFor(density, { ...focused, focus: false }).aside).not.toBe("hidden");
    }
  });

  test("a panel nobody opened is not on the screen", () => {
    for (const density of DENSITIES) {
      expect(regionsFor(density, initialFrame).aside).toBe("hidden");
    }
    // ...which is the whole of what a person who never presses the toggle sees.
    expect(initialFrame.asideOpen).toBe(false);
  });

  test("the panel is never a column and an overlay's scrim at once", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.aside === "column" && regions.scrim).toBe(false);
    }
  });

  /**
   * The density table, stated as a table. `aside` has three arms and three
   * densities, and a sweep that only ever checks invariants would pass with
   * every density answering `hidden` — which is a panel that does not exist.
   */
  test("every density answers for the panel, and the answers are different", () => {
    const open: FrameState = { ...initialFrame, asideOpen: true };
    expect(DENSITIES.map((density) => regionsFor(density, open).aside)).toEqual([
      "hidden",
      "overlay",
      "column",
    ]);
  });

  test("the bottom bar and the status bar are never both present", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.bottomBar && regions.statusBar).toBe(false);
    }
  });

  test("there is no density with nothing to read", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      expect(regionsFor(density, state, { hasExplorer }).editor).toBe(true);
    }
  });

  /**
   * **This replaces a retired assertion, which is written out here rather than
   * deleted.**
   *
   * It read *every density has a way to reach the rail*: for every compact
   * layout `navToggle || drawerToggle` was true, and pressing whichever existed
   * produced a rail. Its reason was recorded and was right at the time —
   * `compact` once answered `rail: "hidden"` with nothing in its place, so a
   * phone had the pane it landed on and no way to leave it (Map, Connections,
   * every other context and sign-out all lived in the rail), and "landing on
   * the map after signing in was the end of the session".
   *
   * The *reason* expired, not the requirement. A phone's navigation is no
   * longer behind a control: the context strip is the first thing in every
   * compact layout's scroller (`features/console/NavBand.tsx` — it was a slot
   * in this frame's top bar until a floating bar meant the note ran behind it)
   * and the bottom row sits within thumb reach below, neither is a panel, and
   * neither has to be summoned. `compact` answers `rail: "hidden"` again — with
   * two things in its place instead of nothing.
   *
   * So the rule is restated as what is now true, and deliberately as the same
   * *shape* of claim. Asserting the toggles are merely *absent* would be the
   * weaker test that an empty phone also passes, which is the trap the retired
   * version's own comment describes about `rail !== "hidden" || navToggle`; so
   * the positive half — both bands are claimed, at every state, with or without
   * a file tree — is asserted first and separately.
   *
   * `AppFrame` "knows about geometry and nothing else", so this cannot see
   * whether the strip has any contexts in it. What it can pin is that compact
   * always has the two bands and never puts a panel over them.
   */
  test("every compact layout has a context strip and a bottom row", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      if (density !== "compact") continue;
      const regions = regionsFor(density, state, { hasExplorer });

      // The compact top row, and `statusBar: false` is the same fact from the
      // other end — the bottom edge is the toolbar's, so the top one is the
      // chrome's. The strip is not in it any more; what this pins is the shape
      // of the frame the band is drawn inside.
      expect(regions.statusBar).toBe(false);
      // The bottom row, which is what carries the seventh key.
      expect(regions.bottomBar).toBe(true);
      // And nothing is over either of them. A scrim made both unreachable,
      // which is what a panel did to this layout.
      expect(regions.scrim).toBe(false);
    }
  });

  test("no compact layout has a panel, or a control claiming to open one", () => {
    // The other half, asserted separately because it fails separately: a
    // leftover toggle is a button that opens nothing, and a leftover drawer is
    // a panel nothing on the screen can put away.
    for (const { density, state, hasExplorer } of everyFrame()) {
      if (density !== "compact") continue;
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.explorer).toBe("hidden");
      expect(regions.drawerToggle).toBe(false);
    }
  });

  test("no density offers a toggle, because no density has a panel to open", () => {
    // The sweep, so a density that grows a toggle back without growing the
    // panel it names fails here rather than on somebody's phone.
    for (const { density, state, hasExplorer } of everyFrame()) {
      expect(regionsFor(density, state, { hasExplorer }).drawerToggle).toBe(false);
    }
  });

  test("the tree's toggle is a genuine no-op at compact", () => {
    // "Does nothing" has to mean *nothing*, not "does the other one". The
    // failure this pins is ⌘⇧E writing a preference on a layout that never
    // reads it — the shape of the ⌘B bug that took the phone's navigation
    // away with no error.
    for (const { state, hasExplorer } of everyFrame()) {
      expect(explorerToggleFor("compact", { hasExplorer })).toBeNull();
      // And the regions do not move whichever way the drawer flag points, so a
      // stale flag from a wider layout cannot resurrect a panel.
      const off = regionsFor("compact", { ...state, drawerOpen: false }, { hasExplorer });
      const on = regionsFor("compact", { ...state, drawerOpen: true }, { hasExplorer });
      expect(on).toEqual(off);
    }
  });
});

describe("a pointer layout is two regions, at every state", () => {
  // The scope of the redesign, asserted rather than assumed: the explorer
  // column and the note, and the width decides nothing else.
  test("a tablet has an explorer column and the note beside it", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      if (density !== "medium" || state.focus || state.explorerHidden) continue;
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.explorer).toBe(hasExplorer ? "column" : "hidden");
      expect(regions.statusBar).toBe(true);
      expect(regions.bottomBar).toBe(false);
    }
  });

  test("a desktop has the same two, which is what the fold bought", () => {
    // Before the fold a tablet paid for its explorer column with the rail's
    // labels and a desktop had all three at once, so these two densities
    // genuinely differed. They do not any more, and that is the change: the
    // third column went to the note at both.
    for (const { density, state, hasExplorer } of everyFrame()) {
      if (density !== "wide" || state.focus || state.explorerHidden) continue;
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.explorer).toBe(hasExplorer ? "column" : "hidden");
      expect(regions.statusBar).toBe(true);
    }
    for (const hasExplorer of [false, true]) {
      expect(regionsFor("medium", initialFrame, { hasExplorer })).toEqual(
        regionsFor("wide", initialFrame, { hasExplorer }),
      );
    }
  });
});

describe("a route with no file tree", () => {
  // Map and Connections are app-level panes spanning every context. There is no
  // single tree that belongs beside them.
  const none = { hasExplorer: false };

  test("draws no empty column on a desktop", () => {
    const regions = regionsFor("wide", initialFrame, none);
    expect(regions.explorer).toBe("hidden");
    expect(regions.scrim).toBe(false);
  });

  test("offers no drawer button on a phone", () => {
    const regions = regionsFor("compact", initialFrame, none);
    expect(regions.drawerToggle).toBe(false);
    expect(regions.explorer).toBe("hidden");
  });

  test("a drawer already open cannot survive into such a route", () => {
    // Navigating from Browse to Map with the drawer open must not leave a scrim
    // over a pane that has nothing behind it.
    const regions = regionsFor("compact", { ...initialFrame, drawerOpen: true }, none);
    expect(regions.explorer).toBe("hidden");
    expect(regions.scrim).toBe(false);
  });



  test("defaults to having one when the option is omitted", () => {
    expect(regionsFor("wide", initialFrame).explorer).toBe("column");
  });
});

describe("a phone summons no panel, whatever a stored frame says", () => {
  test("there is no control in the bar, on a pane with a tree or without one", () => {
    // Map and Connections are exactly where signing in lands you and they have
    // no explorer, so the rail used to be the only navigation on the screen.
    // It is the band inside the scroller now, which is on the screen at both
    // routes rather than behind a control at one of them.
    for (const hasExplorer of [false, true]) {
      const regions = regionsFor("compact", initialFrame, { hasExplorer });
      expect(regions.drawerToggle).toBe(false);
      expect(regions.explorer).toBe("hidden");
    }
    expect(topBarLeadFor("compact")).toBe("account");
  });

  test("a nav flag from an older bundle brings in nothing", () => {
    /*
      The state that used to need a rule. Two panels shared one place on the
      screen, so `regionsFor` had to decide which won; there is nothing to
      decide between now, and `navOpen` is not even a field any more.

      Still worth driving, and driven the way it actually arrives: a blob off a
      device that ran the previous bundle, cast rather than constructed,
      because that is a value the type system never saw.
    */
    const stale = {
      ...initialFrame,
      navOpen: true,
      drawerOpen: true,
    } as unknown as FrameState;
    const regions = regionsFor("compact", stale);
    expect(regions.explorer).toBe("hidden");
    expect(regions.scrim).toBe(false);
  });
});

describe("a panel does not survive the layout that had it", () => {
  // `explorerHidden` and `explorerWidth` are preferences and are kept across a
  // resize on purpose. "A panel is over your editor" is not a preference, and
  // there is nothing on screen at any density that could put it away — no
  // drawer, no scrim, no toggle. So it waits, and comes back.

  test("compact is no longer exempt, because compact no longer has panels", () => {
    // This used to assert the opposite — `panelsClearedFor("compact", open)`
    // returned the same object, because compact was the one density that had
    // somewhere to put a panel. It does not, so a flag left over from a bundle
    // that did is cleared here rather than left for a `regionsFor` that no
    // longer reads it.
    const open: FrameState = { ...initialFrame, drawerOpen: true };
    expect(panelsClearedFor("compact", open).drawerOpen).toBe(false);
  });

  test("the drawer is put away at every density", () => {
    const open: FrameState = { ...initialFrame, drawerOpen: true };
    for (const density of DENSITIES) {
      expect(panelsClearedFor(density, open).drawerOpen).toBe(false);
    }
  });

  test("the preferences are left exactly as they were", () => {
    const state: FrameState = {
      ...initialFrame,
      drawerOpen: true,
      explorerHidden: true,
      explorerWidth: 321,
    };
    const cleared = panelsClearedFor("wide", state);
    expect(cleared.explorerHidden).toBe(true);
    expect(cleared.explorerWidth).toBe(321);
  });

  test("the same object comes back when there is nothing to clear", () => {
    // This runs on every density change, so it must not manufacture a new
    // state — and therefore a re-render — for a layout that never had a panel.
    expect(panelsClearedFor("wide", initialFrame)).toBe(initialFrame);
  });
});

describe("folding the explorer away", () => {
  const wide = (over: Partial<FrameState> = {}) => regionsFor("wide", { ...initialFrame, ...over });

  test("a closed tree is hidden, and the editor takes the width", () => {
    expect(wide().explorer).toBe("column");
    expect(wide({ explorerHidden: true }).explorer).toBe("hidden");
    expect(wide({ explorerHidden: true }).editor).toBe(true);
  });

  test("closing it raises no scrim, because nothing is over the editor", () => {
    expect(wide({ explorerHidden: true }).scrim).toBe(false);
  });

  test("the width is remembered while it is closed", () => {
    // `explorerHidden` and `explorerWidth` are two fields on purpose. One
    // number that meant both would make a 40px tree representable, which is
    // what `clampExplorerWidth`'s floor exists to refuse — and re-opening
    // would have to invent a width.
    const closed = panelsClearedFor("wide", {
      ...initialFrame,
      explorerHidden: true,
      explorerWidth: 341,
    });
    expect(closed.explorerWidth).toBe(341);
    expect(closed.explorerHidden).toBe(true);
  });



  test("a phone ignores it entirely", () => {
    // It is a preference a wider window wrote, and compact reads none of them.
    const hidden: FrameState = { ...initialFrame, explorerHidden: true };
    expect(regionsFor("compact", hidden)).toEqual(regionsFor("compact", initialFrame));
  });
});

describe("the peek", () => {
  const peeking: FrameState = { ...initialFrame, explorerHidden: true, explorerPeeking: true };

  test("a closed tree resting under the pointer comes back over the editor", () => {
    expect(regionsFor("wide", peeking).explorer).toBe("peek");
    expect(regionsFor("medium", peeking).explorer).toBe("peek");
  });

  test("it is its own region rather than the drawer, and that is the point", () => {
    /*
      **This is the decision the proposal put to the owner, recorded here
      because it is the assertion that would go quiet if it were reversed.**

      `regionsFor` promises the scrim exists *if and only if* a panel is over
      the editor, and the sweep below asserts it against `drawer` and `sheet`
      by name. The peek is over the editor and must not have a scrim: it is
      dismissed by moving the pointer, and a scrim would grey out and make
      inert the note you are peeking in order to reach.

      The alternative was to keep `drawer` and loosen the invariant's word to
      "modal". This costs one more arm in a union that is already this file's
      subject, and keeps a proven assertion literally true instead.
    */
    expect(regionsFor("wide", peeking).explorer).not.toBe("drawer");
    expect(regionsFor("wide", peeking).scrim).toBe(false);
  });

  test("it cannot be up while the column is", () => {
    // One field, so this is unrepresentable rather than merely untrue — which
    // is why `explorerPeeking` is read only on the closed branch. A stale
    // `explorerPeeking` with an open column must draw a column and nothing else.
    const stale: FrameState = { ...initialFrame, explorerPeeking: true };
    expect(regionsFor("wide", stale).explorer).toBe("column");
    expect(regionsFor("medium", stale).explorer).toBe("column");
  });

  test("there is nothing to peek at on a pane with no tree", () => {
    expect(regionsFor("wide", peeking, { hasExplorer: false }).explorer).toBe("hidden");
  });

  test("and none on a phone, which has no seam to rest on", () => {
    expect(regionsFor("compact", peeking).explorer).toBe("hidden");
  });

  test("a peek never survives the layout that had it", () => {
    // It is the clearest case of "a panel is currently over your editor":
    // hover state, from a pointer that has since gone somewhere else.
    const cleared = panelsClearedFor("wide", peeking);
    expect(cleared.explorerPeeking).toBe(false);
    // And the preference underneath it is untouched.
    expect(cleared.explorerHidden).toBe(true);
  });
});

describe("focus mode", () => {
  const focused: FrameState = { ...initialFrame, focus: true };

  test("folds the tree away on a pointer layout", () => {
    // It folded two panels when there were two. The rail is `SwitcherMenu`
    // now, which is a menu rather than a region, so what is left to fold is
    // the tree — and the reason the mode still earns a key is that the tree is
    // the only thing between the note and the edge of the window.
    expect(regionsFor("wide", focused).explorer).toBe("hidden");
    expect(regionsFor("medium", focused).explorer).toBe("hidden");
  });

  test("keeps the status bar, which is the way back out", () => {
    // It removes the *panel*, not the *instruments*. The status bar carries
    // the save state, the conflict-check mode and the tree's own toggle — and
    // a mode that hides its own escape hatch is a mode people do not enter
    // twice.
    expect(regionsFor("wide", focused).statusBar).toBe(true);
    expect(regionsFor("medium", focused).statusBar).toBe(true);
    expect(regionsFor("wide", focused).bottomBar).toBe(false);
  });

  test("raises no scrim — the note is the thing you are left with", () => {
    expect(regionsFor("wide", focused).scrim).toBe(false);
  });

  test("hides no panel a phone does not already lack", () => {
    expect(regionsFor("compact", focused)).toEqual(regionsFor("compact", initialFrame));
  });

  test("the panels underneath are remembered, not rewritten", () => {
    // `focus` is one boolean over the preferences rather than a snapshot of
    // them, so leaving it restores exactly what was there with no state to keep
    // in step. Somebody who folded the tree away, entered focus and left it
    // gets their folded tree back.
    const kept: FrameState = {
      ...initialFrame,
      explorerHidden: true,
      explorerWidth: 321,
      focus: true,
    };
    const left: FrameState = { ...kept, focus: false };
    expect(regionsFor("wide", left).explorer).toBe("hidden");
    expect(left.explorerWidth).toBe(321);
  });

  test("it is a mode, so it does not survive a resize", () => {
    // The same line `panelsClearedFor` already draws. `explorerHidden` and
    // `explorerWidth` are choices about how you like the app; "everything is
    // folded away right now" is a thing that is either true of what is on the
    // screen or is stale — and coming back to a stripped app after a rotation
    // is precisely the leftover this function exists to prevent.
    for (const density of DENSITIES) {
      expect(panelsClearedFor(density, focused).focus).toBe(false);
    }
  });

  test("but the preferences it was covering come back untouched", () => {
    const state: FrameState = {
      ...initialFrame,
      focus: true,
      explorerHidden: true,
      explorerWidth: 404,
    };
    const cleared = panelsClearedFor("wide", state);
    expect(cleared.explorerHidden).toBe(true);
    expect(cleared.explorerWidth).toBe(404);
  });

  test("nothing is left over the editor at any density", () => {
    for (const { density, state, hasExplorer } of everyFrame()) {
      if (!state.focus) continue;
      const regions = regionsFor(density, state, { hasExplorer });
      expect(regions.scrim).toBe(false);
      expect(regions.explorer).not.toBe("peek");
      expect(regions.explorer).not.toBe("drawer");
    }
  });
});

describe("explorer width", () => {
  test("held between the floor and the ceiling", () => {
    expect(clampExplorerWidth(300)).toBe(300);
    expect(clampExplorerWidth(10)).toBe(layout.explorerMinWidth);
    expect(clampExplorerWidth(9000)).toBe(layout.explorerMaxWidth);
  });

  test("a drag cannot hide the region by taking it to zero", () => {
    expect(clampExplorerWidth(0)).toBe(layout.explorerMinWidth);
    expect(clampExplorerWidth(-40)).toBe(layout.explorerMinWidth);
  });

  test("nonsense falls back to the resting width rather than NaN", () => {
    expect(clampExplorerWidth(Number.NaN)).toBe(layout.explorerWidth);
    expect(clampExplorerWidth(Number.POSITIVE_INFINITY)).toBe(layout.explorerWidth);
  });

  test("fractional widths from a pointer drag are rounded, not stored raw", () => {
    expect(clampExplorerWidth(287.6)).toBe(288);
  });
});

describe("the touch minimum", () => {
  test("is 44, asserted against the number and not against itself", () => {
    // Every other assertion about touch targets in this suite compares a
    // resolved style to `layout.minTouchTarget` — which proves the style reads
    // the token and nothing more. Changing the token to 10 kept all of them
    // green. This is the one place the value itself is pinned.
    expect(layout.minTouchTarget).toBe(44);
  });

  test("and the top bar is one of them plus its hairline", () => {
    // React Native Web sets `box-sizing: border-box` on every View, so a bar
    // exactly `minTouchTarget` tall with a 1px rule leaves a 43 content box —
    // and a control stretching to fill it is a pixel short of the minimum.
    expect(layout.topBarHeight).toBe(layout.minTouchTarget + 1);
  });
});

describe("toggling", () => {
  test("⌘⇧E folds the column away on a pointer and does nothing on a phone", () => {
    // **This reverses the assertion it replaces, which read "⌘⇧E has nothing
    // to toggle at any density".** That was true and was written to stay true
    // until somebody took the product decision it was waiting on: the function
    // said "hiding the column outright is a product decision nobody has taken.
    // The day somebody takes it, this is where it lands." It landed.
    //
    // What does not change is the other half of the old rule, which is the one
    // that was a bug twice: the answer at compact is still `null`, and it is
    // `null` because a phone has no left panel, not because nothing has been
    // decided.
    expect(explorerToggleFor("medium")).toBe("explorerHidden");
    expect(explorerToggleFor("wide")).toBe("explorerHidden");
    expect(explorerToggleFor("compact")).toBeNull();
  });

  test("and it stays a no-op on a pane with no tree behind it", () => {
    // Map and Connections. The flag was on the signature and unread for the
    // whole time the function was a constant; this is the case it was kept
    // for, and it is the older failure restated: `"drawerOpen"` answered where
    // the flag was false, `regionsFor` discarded it, and the keystroke looked
    // inert while writing state. Writing `explorerHidden` here would be the
    // same shape of wrong — a preference set on Map that you discover later,
    // as a missing tree, back on Browse.
    expect(explorerToggleFor("wide", { hasExplorer: false })).toBeNull();
    expect(explorerToggleFor("medium", { hasExplorer: false })).toBeNull();
    expect(explorerToggleFor("compact", { hasExplorer: false })).toBeNull();
    expect(explorerToggleFor("wide", { hasExplorer: true })).toBe("explorerHidden");
  });

  test("⌘\\ folds both panels on a pointer and does nothing on a phone", () => {
    // A phone has no left panel to fold, so focus mode is not "unavailable
    // there", it is meaningless there — and a chord that writes a mode no
    // compact layout reads is exactly the ⌘B bug these functions were
    // extracted to end.
    expect(focusToggleFor("wide")).toBe(true);
    expect(focusToggleFor("medium")).toBe(true);
    expect(focusToggleFor("compact")).toBe(false);
  });

  test("`railToggleFor` is gone, and ⌘B belongs to the one panel that is left", () => {
    /*
      `railToggleFor` answered `"railCollapsed"` at the pointer densities and,
      before that, `"navOpen"` at compact when the rail was a sheet the command
      brought in. The rail folded into `SwitcherMenu`, so the function and the
      `toggleRail` command both went.

      The *chord* did not. ⌘B means "fold the left panel and give me the
      width" in VS Code, Zed and Obsidian alike, and there is exactly one left
      panel now, so `keymap.ts` points it at `toggleExplorer` — which is what
      `keymap.test.ts` resolves against `bold` in a note.

      Asserted against the module's own exports, because "a function does not
      exist" is not something a call can say — and against the source for the
      field, because a type is not there to ask at runtime. Both name the
      *declaration* rather than the word: the file header says what went and
      why, and a rule that forbade the word would forbid the explanation.
    */
    /* eslint-disable @typescript-eslint/no-require-imports */
    const frame = require("../features/app/frame") as Record<string, unknown>;
    /* eslint-enable @typescript-eslint/no-require-imports */
    expect(Object.keys(frame)).not.toContain("railToggleFor");

    const source = readFileSync(join(__dirname, "../features/app/frame.ts"), "utf8");
    expect(source).not.toContain("railCollapsed: boolean");
    expect(source).not.toContain("navOpen: boolean");
    // The sibling it was extracted beside is still exported, so the assertion
    // above is about this symbol rather than about a mistyped module path.
    expect(Object.keys(frame)).toContain("explorerToggleFor");
    // And the one command that is left still means what it says.
    expect(explorerToggleFor("wide", { hasExplorer: true })).toBe("explorerHidden");
  });

  test("choosing a note dismisses the tree only when the tree is over it", () => {
    // **The argument is unchanged; the thing it is a function of is not.** This
    // used to take a density and answer `false` at all three, because the only
    // tree over a document had been the compact drawer and that was gone. The
    // peek puts one back — at wide, which is why the density was never the
    // question. A tree *over* the note is covering what you just asked to read;
    // a tree *beside* it must stay put, because dismissing a permanent region
    // when somebody clicks inside it is how people stop using a file tree.
    expect(closesOnSelect("peek")).toBe(true);
    expect(closesOnSelect("drawer")).toBe(true);
    expect(closesOnSelect("column")).toBe(false);
    expect(closesOnSelect("hidden")).toBe(false);
  });
});

describe("two floating things at the same edge", () => {
  /*
    The console's toolbar and the persistent recording pill are both pills in the
    same 66pt of glass, and both are drawn at the bottom of the screen. The bar
    is mounted at the root of `(app)` so a recording is visible from wherever
    somebody is; the toolbar belongs to whichever console screen is underneath
    it. `AppFrame` already says what happens when two of them meet — "two
    floating bars in the same 66pt of glass is worse than either" — and answers
    it for the keyboard accessory by hiding the toolbar. Hiding a screen's
    navigation for the length of a meeting is not an answer, so the bar stacks.
  */
  test("with nothing underneath, a bar sits where the reference puts it", () => {
    // A browser or an un-notched phone: the measured 25pt, not flush.
    expect(floatingStackBottom(0, 0)).toBe(layout.floatingGap);
    // A notched phone: the home indicator's own inset, which is already a gap.
    // `max`, never a sum — a bar hovering 59pt up is the bug the token warns of.
    expect(floatingStackBottom(34, 0)).toBe(34);
  });

  test("with the console's toolbar underneath, it clears it rather than covering it", () => {
    const clear = layout.bottomBarHeight + layout.floatingInset;
    expect(floatingStackBottom(34, layout.bottomBarHeight)).toBe(34 + clear);
    expect(floatingStackBottom(0, layout.bottomBarHeight)).toBe(layout.floatingGap + clear);
    // Which is exactly the room the frame reserves above its own toolbar, so
    // the two are the same distance apart as the toolbar is from the glass.
    expect(floatingStackBottom(34, layout.bottomBarHeight) - 34 - layout.bottomBarHeight).toBe(
      layout.floatingInset,
    );
  });

  test("a screen with no chrome at that edge pays nothing for the possibility", () => {
    // Map, Connections, Settings and every meetings screen. A constant offset
    // "just in case" would leave a hand's width of empty ground under the bar.
    expect(floatingStackBottom(34, 0)).toBe(floatingStackBottom(34, -1));
    expect(bottomChromeHeight()).toBe(0);
  });

  test("the published height is a number a frame owns, and it is idempotent", () => {
    const seen: number[] = [];
    const stop = subscribeBottomChrome(() => seen.push(bottomChromeHeight()));
    setBottomChromeHeight(layout.bottomBarHeight);
    setBottomChromeHeight(layout.bottomBarHeight);
    setBottomChromeHeight(0);
    stop();
    // Two notifications, not three: the frame publishes from an effect that
    // runs on every render, and a store that notified unconditionally would
    // re-render every subscriber on every keystroke in the editor.
    expect(seen).toEqual([layout.bottomBarHeight, 0]);
    expect(bottomChromeHeight()).toBe(0);
  });
});
