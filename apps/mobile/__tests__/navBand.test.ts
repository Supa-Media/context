/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ContextStrip, CurrentContextPill } from "../features/console/ContextStrip";
import { NavBand, NavBandProvider } from "../features/console/NavBand";
import type { ConsoleContext } from "../features/console/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * **The context you are in is a button at the head of the breadcrumb.**
 *
 * This is the second answer to one defect and the record of the first answer
 * being wrong, which is why it is a file rather than two more cases in
 * `contextStrip.test.ts`.
 *
 * The strip named the current context one row above a breadcrumb that named it
 * again. The first fix deleted the breadcrumb's context segment — duplication
 * gone, and the **way up** gone with it: a top-level folder has no ancestors,
 * so the path row was empty and nothing on the screen led back to the root of
 * your own context. It shipped that way. The owner's report of it is the
 * specification these tests encode:
 *
 * > when I'm on a workspace, the button for that workspace should essentially
 * > move to the breadcrumb… that workspace button removes from the workspace
 * > column, but is put in the breadcrumbs column. So I'm still able to get to
 * > the root.
 *
 * So: **moved**, not deleted. The assertions below are about what is on the
 * screen and what a press does, never about a flag — the failure was a control
 * that was not there, and a boolean saying it should have been would have been
 * green throughout.
 */

function context(over: Partial<ConsoleContext> = {}): ConsoleContext {
  return {
    id: `ws_${over.slug ?? "nora"}`,
    slug: "nora",
    kind: "personal",
    role: "owner",
    status: "ok",
    ...over,
  } as ConsoleContext;
}

interface Mounted {
  find: (testID: string) => HTMLElement | null;
  need: (testID: string) => HTMLElement;
  text: () => string;
  press: (testID: string) => void;
  /** Re-render the same root with new props — the same DOM node stays, unless a `key` says otherwise. */
  rerender: (node: ReactElement) => void;
  unmount: () => void;
}

let live: Array<() => void> = [];

afterEach(() => {
  for (const close of live) close();
  live = [];
});

function mount(node: ReactElement): Mounted {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container, {
    onUncaughtError: () => {},
    onCaughtError: () => {},
  });
  act(() => {
    root.render(node);
  });
  const close = () => {
    act(() => root.unmount());
    container.remove();
  };
  live.push(close);

  const find = (testID: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  return {
    find,
    need: (testID) => {
      const node = find(testID);
      if (node === null) throw new Error(`no element with testID ${testID}`);
      return node;
    },
    text: () => container.textContent ?? "",
    press: (testID) => {
      const node = find(testID);
      if (node === null) throw new Error(`no element with testID ${testID}`);
      act(() => {
        node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    },
    rerender: (node) => {
      act(() => {
        root.render(node);
      });
    },
    unmount: close,
  };
}

interface BandOver {
  current?: ReactElement | null;
  contexts?: ReactElement | null;
  path?: ReactElement | null;
  trailKey?: string;
}

/** The element `mountBand` mounts, exposed so a test can `rerender` with new `over`. */
function bandElement(over: BandOver = {}, onOpenRoot: () => void = () => {}): ReactElement {
  const current =
    over.current === undefined
      ? createElement(CurrentContextPill, {
          context: context({ slug: "nora" }),
          onOpenRoot,
          onSelect: () => {},
        })
      : over.current;
  return createElement(NavBandProvider, {
    nodes: { contexts: over.contexts ?? null, current },
    children: createElement(NavBand, { path: over.path ?? null, trailKey: over.trailKey }),
  });
}

/** The band as the console layout builds it, with a stub path row. */
function mountBand(over: BandOver = {}, onOpenRoot: () => void = () => {}): Mounted {
  return mount(bandElement(over, onOpenRoot));
}

/* -------------------------------------------------------------------------- */

describe("the context you are in", () => {
  /**
   * SABOTAGE: `nodes.current` set to `null` in `console/_layout`. Fails here —
   * and this is exactly the shipped defect, so it is the case that has to fail
   * loudest.
   */
  test("is drawn in the band, as a button", () => {
    const band = mountBand();
    const pill = band.need("nav-context-nora");
    expect(pill.getAttribute("role")).toBe("button");
    expect(band.text()).toContain("@nora");
  });

  /**
   * The way up, which is the whole reason the button exists rather than a
   * label. `onOpenRoot` stays `() => void` at this layer regardless of what a
   * caller does with the press — `NavBand`/`ContextStrip` do not know or care
   * whether that is a navigation or not — so this only proves the wiring:
   * exactly one press, exactly one call.
   *
   * **What used to be asserted here was stronger than the prop actually
   * promises**, and the strength was wrong: this test's own name read "presses
   * to somewhere, and that somewhere is asked for", on the assumption that
   * `onOpenRoot` necessarily produces a navigation. It no longer does —
   * `console/_layout.tsx` calls `data.files.deselect()` directly, and there is
   * no "somewhere" to ask for, on purpose (see `breadcrumbRoot.test.ts`, "the
   * press calls deselect and makes no router call"). A test at this layer
   * cannot see that distinction either way, since `mountBand` supplies its own
   * stub handler rather than the layout's real one — which is exactly why it
   * must not claim more than "the button calls its prop".
   *
   * SABOTAGE: the press handler wired to fire twice (once on `mousedown`,
   * once on `click`). Fails here.
   */
  test("presses call the handler once, whatever it does", () => {
    const opened: number[] = [];
    const band = mountBand({}, () => opened.push(1));
    band.press("nav-context-nora");
    expect(opened).toHaveLength(1);
  });

  /**
   * The name says where you are AND what the press does. On the strip the
   * label was "@nora, the context you are in", which was true of a pill whose
   * press went nowhere visible. This one navigates, so a screen reader is told.
   *
   * SABOTAGE: reverted the label to the strip's. Fails here.
   */
  test("says what it is and what pressing it does", () => {
    const band = mountBand();
    expect(band.need("nav-context-nora").getAttribute("aria-label")).toBe(
      "@nora, the context you are in — open its root",
    );
  });

  test("is absent outside a context, where there is no root to open", () => {
    // Map, Connections and Settings with nothing selected.
    const band = mountBand({ current: null });
    expect(band.find("nav-context-nora")).toBeNull();
  });
});

describe("the band's two rows", () => {
  /**
   * The button and the path scroll together: they are one line — *this context,
   * then this folder* — and two scrollers would let the button sit still while
   * the path it heads slid out from under it.
   *
   * SABOTAGE: moved the `ScrollView` back inside `Breadcrumb.pathOnly`. Fails
   * here, because the button is then outside it.
   */
  test("the context button and the path are in one scroller", () => {
    const path = createElement("span", { "data-testid": "stub-path" }, "/ 1-projects");
    const band = mountBand({ path });
    const trail = band.need("nav-band-trail");
    expect(trail.contains(band.need("nav-context-nora"))).toBe(true);
    expect(trail.contains(band.need("stub-path"))).toBe(true);
  });

  test("and that row is horizontal, because a path is longer than a phone", () => {
    const band = mountBand();
    expect(getComputedStyle(band.need("nav-band-trail")).flexDirection).not.toBe("column");
  });

  /**
   * The falloff, asserted as far as jsdom can see it — `contextStrip.test.ts`
   * makes the same assertion the same way and records why: react-native-web
   * compiles the gradient to an atomic class and jsdom's `cssstyle` drops
   * `background-image: linear-gradient(…)` as a value it cannot parse, so
   * `getComputedStyle` answers `""` whether the fade is there or not. The class
   * is what is observable, and it is only emitted for a declaration that was
   * made. **Whether it looks right is unverified here**; that was checked in a
   * real browser, which is how the row's missing falloff was found at all.
   *
   * It is on this row because a path overflows it far more often than the
   * contexts overflow the one above — `1-projects/october-group-airbnb-trip` is
   * already past a 390pt screen — and `ContextStrip`'s rule is that a thing cut
   * by a hard edge reads as a rendering bug where the same thing under a
   * falloff reads as a list.
   *
   * SABOTAGE: removed the fade from `NavBand`. Fails here.
   */
  test("the path row fades at its trailing edge rather than being cut", () => {
    const band = mountBand({ path: createElement("span", null, "/ 1-projects") });
    const fade = band.need("nav-band-fade");
    expect(fade.className).toContain("r-backgroundImage");
    // It lies over the last segment, so it must not be able to eat a press.
    expect(fade.getAttribute("aria-hidden")).toBe("true");
    expect(getComputedStyle(fade).pointerEvents).toBe("none");
  });

  /**
   * **The scroll position is a property of the DOM node, not of the path it
   * happens to show.** Nothing about re-rendering with a new (or a shorter)
   * `path` resets it on its own — a browser tab's scroll position does not
   * reset just because the page's content changed under it either — so a
   * caller that wants "the same position" to keep its scroll and "a new
   * position" to start over has to say which this render is, which is what
   * `trailKey` is for.
   *
   * `scrollLeft` rather than a real drag: jsdom does no layout at all, so
   * there is nothing here for a real gesture to be clamped against — but the
   * property is real state on the element, which is exactly the state a
   * `key` change has to throw away.
   *
   * SABOTAGE: `key={trailKey}` dropped from `NavBand`'s `ScrollView`. Fails on
   * the second assertion — the same DOM node survives every render regardless
   * of `trailKey`, so `scrollLeft` would still read 120 after "leaf-two".
   */
  test("a new position resets the row's scroll; the same position keeps it", () => {
    const band = mountBand({
      trailKey: "a/b",
      path: createElement("span", { "data-testid": "stub-path" }, "leaf-one"),
    });
    const trail = band.need("nav-band-trail");
    trail.scrollLeft = 120;

    // Same position, re-rendered — the note's own draft changing, say. The
    // row is the same DOM node, so the scroll survives.
    band.rerender(
      bandElement({
        trailKey: "a/b",
        path: createElement("span", { "data-testid": "stub-path" }, "leaf-one, redrawn"),
      }),
    );
    expect(band.need("nav-band-trail").scrollLeft).toBe(120);

    // A different position — a shallower note opened next. A fresh row, and a
    // fresh row's scroll starts at zero exactly as a newly opened tab's does.
    band.rerender(
      bandElement({
        trailKey: "c",
        path: createElement("span", { "data-testid": "stub-path" }, "leaf-two"),
      }),
    );
    expect(band.need("nav-band-trail").scrollLeft).toBe(0);
  });

  test("the band draws nothing at all when it has neither row", () => {
    // Every pointer density, and the landing page's picture of the console.
    const band = mountBand({ current: null, contexts: null, path: null });
    expect(band.find("nav-band")).toBeNull();
  });

  test("a context with nothing to switch to still gets its own button", () => {
    /*
      One workspace of their own, no shared ones. `stripEntries` answers `null` so there is no
      contexts row — and the person still has to be able to reach their root,
      which is the row that is left.
    */
    const band = mountBand({ contexts: null });
    expect(band.find("nav-band")).not.toBeNull();
    expect(band.find("nav-context-nora")).not.toBeNull();
  });

  /**
   * **The head of the path is quieter than the switcher above it.**
   *
   * Row one means "go there"; the head at the front of row two means "you are
   * here" — the same fact `pillCurrent`'s fill already states in colour, which
   * is what made drawing both at the same size and with the same shadow read
   * as one control repeated rather than two different ones. Both rows are
   * mounted for real here — `ContextStrip` for the switcher, `NavBand` for the
   * head — rather than compared against a literal, so a change to either
   * pill's actual rendered style is what this reads.
   *
   * SABOTAGE: `head && styles.pillHead` dropped from `Pill`'s style array —
   * the whole variant reverted, as if `head` were accepted and never drawn.
   * Fails here, and only here: `head` and `current` set disjoint properties
   * (size/shadow/radius versus background), so — checked, not assumed —
   * reordering the two against each other changes nothing this test or any
   * other can see; dropping the styles entirely is the mutation this guard
   * actually answers for.
   */
  test("the head of the path is quieter than the switcher above it", () => {
    const strip = mount(
      createElement(ContextStrip, {
        contexts: [context({ slug: "supa", id: "ws_supa" })],
        currentSlug: null,
        recent: [],
        loading: false,
        onOpen: () => {},
        onSelect: () => {},
      }),
    );
    const stripMark = strip.need("mark-context-strip-supa");

    const band = mountBand();
    const headMark = band.need("mark-nav-context-nora");

    const stripHeight = Number.parseFloat(getComputedStyle(stripMark).height);
    const headHeight = Number.parseFloat(getComputedStyle(headMark).height);
    expect(headHeight).toBeLessThan(stripHeight);

    // Flat: the head carries no shadow of its own (guide section 5).
    expect(["", "none"]).toContain(getComputedStyle(headMark).boxShadow);
  });
});
