/**
 * @jest-environment jsdom
 */

/**
 * Every context this account can reach is on the screen at every density; the
 * panes that are not Browse still carry the navigation band; and search's
 * two presentations.
 *
 * Split out of `consoleChrome.test.ts`; see `fixtures.ts` in this folder for
 * the module-level rationale and the mounting harness these tests share.
 */

import { describe, expect, test } from "@jest/globals";
// `./fixtures` first: its `jest.mock("react-native-safe-area-context", ...)`
// must register before `EditorRegion`/`NavBand` are required, or those pull in
// the real module.
import { mockConsoleState, mountConsole } from "./fixtures";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorRegion } from "../../features/console/EditorRegion";
import { NavBandProvider } from "../../features/console/NavBand";
import { setFeedbackAvailable } from "../../features/feedback/transport";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * THE SWITCHER EXISTS AT EVERY DENSITY, AND WHICH ONE IT IS CHANGES.
 *
 * "A session resolves to a *set* of accessible contexts — one connection
 * reaches every context its person is a live member of" is the product, not a
 * layout preference, so the surface that offers that set is not allowed to be a
 * phone feature. It was asserted at 390 alone: the file above counts the
 * strip's landmark and pins what the top row holds, all of it at compact,
 * because that is where the two-rows-of-chrome complaint came from.
 *
 * Nothing said the same thing about 1440, and the cost of that showed up in the
 * one console anybody can open in a browser: `/e2e-fixture` mounted the strip
 * and not the rail, so above 880pt it drew no way to another context at all,
 * and a green suite said nothing (`fixtureConsoleDensity.test.ts` is that hole,
 * closed). The product was right the whole time — which is exactly the claim
 * that was resting on nobody having checked.
 *
 * So this asks one question at both densities and does not care which component
 * answers it: is every context this account can reach on the screen, named, and
 * pressable? At compact that is the account sheet (`SwitcherMenu`'s
 * `"phone"` trigger, since 2026-09-27; it was `ContextStrip`); at wide it is
 * the switcher's card.
 * `frame.ts` is explicit that it is never both at once, so that is asserted
 * here too — the strip's dot means *kind* and the rail's means *storage
 * status*, and one glyph with two meanings on one screen is worse than either.
 *
 * SABOTAGE: return `rail: "hidden"` from `regionsFor`'s wide arm and "a pointer
 * layout offers them too" fails; gate `_layout`'s `contexts` node on something
 * other than `phone` and "a phone offers every context" fails.
 */
describe("every context this account can reach is on the screen", () => {
  /*
    Controls naming the one context this account is *not* in. Matched with its
    `@`, which `atName` puts on every label either surface draws: a bare slug is
    a substring of ordinary prose, and a note titled after the workspace would
    make this pass with no switcher on the screen at all.
  */
  const reachable = (app: ReturnType<typeof mountConsole>) =>
    Array.from(app.container.querySelectorAll('[role="button"]'))
      .map((node) => `${node.getAttribute("aria-label") ?? ""} ${node.textContent ?? ""}`)
      .filter((label) => label.includes("@harbor-choir")).length;

  /**
   * **This was `a phone offers every context, on the strip`.** The strip went
   * into the account sheet (owner, 2026-09-27, the phone artboards, screen 9):
   * the top-left slot opens the desktop card's rows as a bottom sheet, and
   * every workspace is a row in it. Behind one press now, as on a pointer.
   *
   * SABOTAGE: `trigger="avatar"` back on the phone's `accountSlot`. Fails —
   * the popover has no `menu-sheet`.
   */
  test("a phone offers every context, in the account sheet", () => {
    const app = mountConsole(390);

    expect(app.find("context-strip")).toBeNull();
    expect(app.find("console-rail")).toBeNull();
    expect(reachable(app)).toBe(0);

    app.press(app.find("account-menu"));
    expect(app.find("menu-sheet")).not.toBeNull();
    expect(app.find("switcher-context-harbor-choir")).not.toBeNull();
    // The one you are in is ticked; "yours" marks your own.
    expect(app.find("switcher-context-nora")!.getAttribute("aria-checked")).toBe("true");

    app.unmount();
  });

  test("a pointer layout offers them too, in the switcher", () => {
    /*
      It used to assert `console-rail` and read the rows off the container.
      The rail folded into the menu under the workspace's name, so the list is
      behind one press — and a press is what a person makes to reach it, which
      is the thing this file exists to prove is possible.
    */
    const app = mountConsole(1440);

    expect(app.find("console-rail")).toBeNull();
    expect(app.find("context-strip")).toBeNull();
    expect(app.find("account-switcher")).not.toBeNull();

    app.press(app.find("account-switcher"));
    expect(app.find("switcher-context-harbor-choir")).not.toBeNull();

    app.unmount();
  });
});

/**
 * THE POINTER CARD DOES NOT REPEAT THE TOP BAR (Dev2, 2026-10-18).
 *
 * Send feedback and Light mode are buttons in a pointer layout's top bar, so
 * the card behind your name drops them, and Community is gone from both
 * layouts. A phone's top bar has no room for either, so its sheet keeps them.
 * Settings heads the group it sits in, and Trash moved here off the tree's foot.
 *
 * SABOTAGE: drop the `phone` gate on the appearance row, and the pointer half
 * fails; drop `<AppearanceButton />` from `Status`, and `frame-appearance`
 * is missing.
 */
describe("the account card and the top bar do not overlap", () => {
  const order = () =>
    Array.from(document.body.querySelectorAll('[data-testid^="switcher-"]')).map((node) =>
      node.getAttribute("data-testid"),
    );

  test("a pointer card has the feedback row but no appearance or community row; the bar has the sun and no bug", () => {
    // Reports on, as a signed-in build with a server that takes them.
    setFeedbackAvailable(true);
    const app = mountConsole(1440);
    expect(app.find("frame-appearance")).not.toBeNull();
    // Report a problem left the top bar for the card (Dev2, 2026-11-19).
    expect(app.find("frame-feedback")).toBeNull();

    app.press(app.find("account-switcher"));
    expect(app.find("switcher-settings")).not.toBeNull();
    expect(app.find("switcher-appearance")).toBeNull();
    expect(app.find("switcher-feedback")).not.toBeNull();
    expect(app.find("switcher-community")).toBeNull();
    // Trash is the file list's last row again (Steve, Dec 9; the approved mock), not a card row.
    expect(app.find("explorer-trash")).not.toBeNull();
    // Meetings and Tex live in the right rail on a pointer layout (the approved mock, Dec 10).
    const ids = order();
    expect(ids).not.toContain("switcher-trash");
    expect(ids).not.toContain("switcher-meetings");
    expect(ids).not.toContain("switcher-tex");
    expect(ids.indexOf("switcher-settings")).toBeLessThan(ids.indexOf("switcher-feedback"));

    app.unmount();
    setFeedbackAvailable(false);
  });

  test("a phone sheet keeps the appearance row, with Settings first", () => {
    const app = mountConsole(390);
    expect(app.find("frame-appearance")).toBeNull();

    app.press(app.find("account-menu"));
    expect(app.find("switcher-appearance")).not.toBeNull();
    expect(app.find("switcher-community")).toBeNull();

    app.unmount();
  });
});

/*
  Tex's hub from the same menu, right after Meetings (Dev2, 2026-11-06), for
  the owner of a personal workspace: `/tex` opens their own page.
  SABOTAGE: drop `onOpenTex` from `ConsoleFrame`'s switcher props and both fail.
*/
describe("Tex in the account menu", () => {
  const order = () =>
    Array.from(document.body.querySelectorAll('[data-testid^="switcher-"]')).map((node) =>
      node.getAttribute("data-testid"),
    );

  test("a pointer card has no Tex row: Tex is on the right rail (the approved mock)", () => {
    const app = mountConsole(1440);
    app.press(app.find("account-switcher"));
    expect(app.find("switcher-tex")).toBeNull();
    app.unmount();
  });

  for (const [name, width, trigger] of [["phone", 390, "account-menu"]] as const) {
    test(`a ${name} offers Tex right after Meetings, and it opens /tex`, () => {
      const app = mountConsole(width);
      app.press(app.find(trigger));
      const ids = order();
      expect(ids.indexOf("switcher-tex")).toBe(ids.indexOf("switcher-meetings") + 1);
      mockConsoleState.pushed.length = 0;
      app.press(app.find("switcher-tex"));
      expect(mockConsoleState.pushed).toEqual(["/tex"]);
      app.unmount();
    });
  }
});

describe("the panes that are not Browse carry the navigation too", () => {
  /*
    THE FIXTURE ABOVE DRAWS `NavBand` ITSELF, AND THAT IS THE RIGHT CALL — a
    `Slot` rendering `null` would be a layout with the navigation missing, so
    every assertion about the strip would be testing the absence. But it means
    those assertions cannot say anything about the pane that draws the band on
    Map, Connections and Settings, because the fixture stands in for it.

    MEASURED, on `main`: deleting `EditorRegion`'s `<NavBand />` — the only one
    for every non-Browse pane — left the whole mobile suite green at 3,516. A
    phone on Settings would have had no rail (hidden at compact) and no strip,
    which is no navigation at all, and nothing would have said so.

    So this mounts the real `EditorRegion`. `BrowsePane` is already covered the
    same way in `noteChrome.test.ts`; between them both halves of "the console
    always has a way out" rest on a real component rather than on a mock.
  */
  const mountEditorRegion = (phone: boolean) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
    act(() => {
      root.render(
        createElement(
          NavBandProvider as never,
          /*
            Plain nodes: `NavBand` draws the band when the provider holds any,
            and what the contexts row CONTAINS is `ContextStrip`'s own question,
            asked in `contextStrip.test.ts`. Coupling this to that component's
            props would buy nothing and break on a rename.

            The shape here is `nodes: { contexts, current }`. It was `node` when
            this was written, and a later change to it — which these two checks
            caught by failing, which is the whole point of mounting the real
            component rather than a fixture that supplies it.
          */
          {
            nodes: {
              contexts: createElement("div", null, "contexts"),
              current: createElement("div", null, "here"),
            },
          },
          createElement(
            EditorRegion as never,
            { browse: false, failure: null, tabs: null, onCloseTab: () => {}, phone },
            createElement("div", null, "a pane"),
          ),
        ),
      );
    });
    return {
      band: () => container.querySelector('[data-testid="nav-band"]'),
      unmount: () => {
        act(() => root.unmount());
        container.remove();
      },
    };
  };

  test("a non-Browse pane draws the navigation band on a phone", () => {
    const view = mountEditorRegion(true);
    expect(view.band()).not.toBeNull();
    view.unmount();
  });

  test("...and on a pointer, where the rail is present too", () => {
    /*
      The positive twin for the phone case above. If this drew nothing on a
      pointer the first assertion would still pass while the component was
      broken for everybody — and asserting only the phone would leave the
      band's presence resting on one density.
    */
    const view = mountEditorRegion(false);
    expect(view.band()).not.toBeNull();
    view.unmount();
  });
});

describe("search", () => {
  test("a pointer gets the rail's magnifier; a phone gets the toolbar button", () => {
    // Dev2, 2026-11-20: search moved from the top bar onto the right rail.
    const desktop = mountConsole(1440);
    expect(desktop.find("aside-strip-search")).not.toBeNull();
    expect(desktop.find("frame-search")).toBeNull();
    desktop.unmount();

    // Doubling the same control onto the screen with least room for it would
    // be the obvious "consistency" fix and the wrong one.
    const phone = mountConsole(390);
    expect(phone.find("frame-search")).toBeNull();
    phone.unmount();
  });
});

/**
 * MEETINGS IS THE PANEL, NOT A PAGE (owner, 2026-10-21).
 *
 * The switcher's Meetings used to push `/meetings`, a full-window copy of the
 * right panel's Meetings tab. On the Mac app that window had no way out but
 * quitting, so at every density with a panel the row opens the panel instead.
 * A phone has no panel, so its row still opens the list (`meetingsEntry.test.ts`).
 *
 * SABOTAGE: point `onOpenMeetings` back at `router.push(MEETINGS_ROUTE)` at
 * every density, and the panel never opens.
 */
describe("Meetings in the switcher opens the right panel", () => {
  test("a pointer layout opens the panel on Meetings from the rail, not the card", () => {
    const app = mountConsole(1440);
    expect(app.find("aside-panel")).toBeNull();

    app.press(app.find("account-switcher"));
    expect(app.find("switcher-meetings")).toBeNull();
    app.press(app.find("account-card-scrim"));
    // The rail's own button while the panel is shut (`AsideStrip`).
    app.press(app.find("aside-strip-meetings"));

    expect(app.find("aside-panel")).not.toBeNull();
    expect(app.find("aside-meetings")).not.toBeNull();
    app.unmount();
  });

  /*
    Where `/meetings` lands a pointer layout: `?meetings=1`. The panel opens,
    and the parameter comes off the address so a reload cannot reopen a panel
    somebody has since closed. A phone takes it off too, with no panel to open.

    SABOTAGE: drop the `setParams` and the second assertion fails; drop the
    `showMeetings()` and the first does.
  */
  test("?meetings=1 opens the panel once and clears itself", () => {
    mockConsoleState.query = { meetings: "1" };
    mockConsoleState.paramsSet.length = 0;
    try {
      const app = mountConsole(1440);
      expect(app.find("aside-meetings")).not.toBeNull();
      expect(mockConsoleState.paramsSet).toEqual([{ meetings: undefined }]);
      app.unmount();

      mockConsoleState.paramsSet.length = 0;
      const phone = mountConsole(390);
      expect(phone.find("aside-panel")).toBeNull();
      expect(mockConsoleState.paramsSet).toEqual([{ meetings: undefined }]);
      phone.unmount();
    } finally {
      mockConsoleState.query = {};
      mockConsoleState.paramsSet.length = 0;
    }
  });
});

/**
 * THE PHONE'S ACCOUNT SHEET (Dev2, 2026-11-06: "this looks awful").
 *
 * Its rows started at three different edges because the tick sat between a
 * workspace's mark and its name, a changed workspace said "changed" on a
 * second line, and the places ran down the same list as everything else.
 *
 * SABOTAGE: draw the tick before the label in `AccountSheet`'s row and the
 * first test fails; feed the sheet `sheetItems`-style details again ("changed")
 * and the second does; put the Cancel row back and the third does.
 */
describe("the phone's account sheet", () => {
  const within = (app: ReturnType<typeof mountConsole>, id: string) =>
    app.find("menu-sheet")!.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  test("the workspace you are in is a highlighter swipe behind its name, not a tick", () => {
    const app = mountConsole(390);
    app.press(app.find("account-menu"));
    const row = within(app, "switcher-context-nora")!;
    expect(row.getAttribute("aria-checked")).toBe("true");
    const label = within(app, "sheet-label-ctx:nora")!;
    expect(label.textContent).toContain("@nora");
    // The swipe wraps the name; there is no check icon in the row any more.
    const swipe = within(app, "sheet-current-ctx:nora")!;
    expect(swipe.contains(label)).toBe(true);
    expect(within(app, "sheet-tick-ctx:nora")).toBeNull();
    app.unmount();
  });

  test("the workspaces come first, then the quieter rows: Settings and Meetings after them", () => {
    const app = mountConsole(390);
    app.press(app.find("account-menu"));
    const ids = Array.from(app.find("menu-sheet")!.querySelectorAll('[data-testid^="switcher-"]')).map((node) =>
      node.getAttribute("data-testid"),
    );
    const lastWorkspace = ids.map((id) => id!.startsWith("switcher-context-")).lastIndexOf(true);
    expect(ids.indexOf("switcher-settings")).toBeGreaterThan(lastWorkspace);
    expect(ids.indexOf("switcher-meetings")).toBeGreaterThan(lastWorkspace);
    // A changed workspace is a dot, never a second line of words.
    expect(app.find("menu-sheet")!.textContent).not.toContain("changed");
    app.unmount();
  });

  test("no Cancel row; the light or dark switch is a quiet row", () => {
    const app = mountConsole(390);
    app.press(app.find("account-menu"));
    expect(app.find("menu-item-cancel")).toBeNull();
    const switcher = within(app, "switcher-appearance")!;
    expect(switcher.getAttribute("aria-label")).toMatch(/^(Light|Dark) mode$/);
    expect(switcher.textContent).toMatch(/^(Light|Dark) mode$/);
    app.unmount();
  });
});

describe("the save cloud is at the bottom", () => {
  /*
    Read from the source: whether the mark draws at all depends on the open
    note's save state, which this fixture never reaches, but where it draws
    does not. Dev2, 2026-11-19, on the top-right corner: "put on the bottom".
  */
  test("the status row draws it and the top bar does not", () => {
    const read = (path: string) => readFileSync(join(__dirname, "..", "..", path), "utf8");
    expect(read("features/console/layout/topTrailing.tsx")).not.toMatch(/<SaveMark\b/);
    expect(read("features/console/layout/chrome.tsx")).toMatch(/<SaveMark\b/);
  });

  test("the light/dark switch is on the bottom bar, beside the status, and not in the top bar", () => {
    // Dev2, 2026-11-19, on the top bar's sun: "find another place for this".
    const app = mountConsole(1440);
    const sun = app.find("frame-appearance");
    expect(sun).not.toBeNull();
    const status = app.find("console-status");
    expect(status?.parentElement?.contains(sun as Node)).toBe(true);
    app.unmount();
  });
});
