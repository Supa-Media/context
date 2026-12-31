/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * `useNoteUrl` writes `?note=` — and decides whether the browser's own back
 * button gets a history entry for it.
 *
 * ## The anchor half, which is unchanged
 *
 * It writes a plain `?note=` with no anchor of its own — see its own comment.
 * An anchor is embedded inside a `note` value (`path#anchor`, the shape a
 * per-message search hit and a contact's activity link both produce), not a
 * second query key, so overwriting `note` here replaces whatever it held,
 * anchor included, the same as writing any other single value would.
 *
 * ## The half this file gained
 *
 * Every write used to be `setParams`, which replaces, so the address bar was a
 * label on the current screen rather than a record of where anybody had been —
 * and the browser's back button left the console from the third note as surely
 * as from the first. A navigation is a real `router.push` now. Which of the
 * two a write is comes from `noteAddress.ts`; what is asserted here is that
 * this hook carries it out, and the three conditions under which it declines
 * to.
 *
 * `Platform.OS` is `"web"` under jsdom, which is the platform the push is for:
 * a push on a native stack is a *screen*, and four followed links would be
 * four panes stacked on each other. `nativePush` below is the test that says
 * so.
 */
describe("useNoteUrl", () => {
  const calls: Record<string, unknown>[] = [];
  const pushed: string[] = [];
  const replaced: string[] = [];
  /** Parameters written on the screen already there. */
  const kept: Record<string, unknown>[] = [];
  const setParams = (params: Record<string, unknown>) => calls.push(params);

  jest.mock("expo-router", () => ({
    useNavigation: () => ({ setParams, replaceParams: (params: Record<string, unknown>) => kept.push(params) }),
    useRouter: () => ({ push: (href: string) => pushed.push(href), replace: (href: string) => replaced.push(href) }),
  }));

  const roots: (() => void)[] = [];
  afterEach(() => {
    while (roots.length > 0) roots.pop()!();
    document.body.innerHTML = "";
    calls.length = 0;
    pushed.length = 0;
    replaced.length = 0;
    kept.length = 0;
  });

  function mount(
    options: { slug?: string | null; pushable?: boolean; cleanUrls?: boolean; query?: Record<string, string | string[] | undefined> } = {},
  ): (note: string | null, mode: "push" | "replace") => void {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useNoteUrl } = require("../features/console/useNoteUrl") as typeof import("../features/console/useNoteUrl");
    let address: ((note: string | null, mode: "push" | "replace") => void) | null = null;
    function Probe() {
      address = useNoteUrl(options.slug === undefined ? "@nora" : options.slug, options.pushable ?? true, options.cleanUrls ?? false, null, options.query);
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    act(() => {
      root.render(createElement(Probe));
    });
    if (address === null) throw new Error("useNoteUrl did not return a callback");
    return address;
  }

  /*
    A note link carries its card's title and signature (`?t=…&k=…`). On the path route the note is path segments,
    so clearing it with `setParams` wrote the word: `/console/nora/undefined?t=…&k=…` (2026-12-22).
  */
  describe("a clean address that carries more than the note", () => {
    const link = { t: "Launch plan", k: "fake", slug: "nora", note: ["1-projects", "a.md"] };

    test("a note link's title and signature are about its note alone; anything else is not", () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { onlyNamesNote } = require("../features/console/useNoteUrl") as typeof import("../features/console/useNoteUrl");
      expect(onlyNamesNote(link)).toBe(true);
      expect(onlyNamesNote({ ...link, comment: "c1" })).toBe(true);
      expect(onlyNamesNote({ ...link, settings: "groups" })).toBe(false);
    });

    test("clearing the note goes to the workspace's root, and never writes \"undefined\"", () => {
      const address = mount({ slug: "nora", pushable: false, cleanUrls: true, query: { ...link, settings: "groups" } });
      act(() => address(null, "replace"));
      expect(replaced).toEqual(["/console/nora?settings=groups"]);
      expect(calls).toEqual([]);
    });

    test("another note is written as path segments, with the settings panel still open", () => {
      const address = mount({ slug: "nora", pushable: false, cleanUrls: true, query: { ...link, settings: "groups" } });
      act(() => address("1-projects/b.md", "push"));
      expect(replaced).toEqual(["/console/nora/1-projects/b.md?settings=groups"]);
      expect(pushed).toEqual([]);
      expect(calls).toEqual([]);
    });
  });

  /* A new screen would take the editor away from whoever is typing in it (SUPA-439). */
  describe("a correction on a clean address", () => {
    const at = { slug: "nora", note: ["1-projects", "a.md"] };

    test("writes the same screen's parameters, without the old note's card or anchor", () => {
      const address = mount({ slug: "nora", cleanUrls: true, query: { ...at, t: "A", k: "fake", "#": "day" } });
      act(() => address("1-projects/b.md", "replace"));
      expect(kept).toEqual([{ slug: "nora", note: ["1-projects", "b.md"] }]);
      expect(replaced).toEqual([]);
    });

    test("keeps an open settings panel", () => {
      const address = mount({ slug: "nora", pushable: false, cleanUrls: true, query: { ...at, settings: "groups" } });
      act(() => address("1-projects/b.md", "replace"));
      expect(kept).toEqual([{ settings: "groups", slug: "nora", note: ["1-projects", "b.md"] }]);
    });

    test("is a new screen where this one can't show it: the root, a note with no clean path, or from `?note=`", () => {
      const address = mount({ slug: "nora", cleanUrls: true, query: at });
      act(() => address(null, "replace"));
      act(() => address("1-projects/Unlisted name.md", "replace"));
      const fromQuery = mount({ slug: "nora", cleanUrls: true, query: { slug: "nora", note: "1-projects/a.md" } });
      act(() => fromQuery("1-projects/b.md", "replace"));
      expect(replaced).toEqual([
        "/console/nora",
        "/console/@nora?note=1-projects%2FUnlisted%20name.md",
        "/console/nora/1-projects/b.md",
      ]);
      expect(kept).toEqual([]);
    });
  });

  /* A reload asks the web server for the whole query, and a local note's name is not for it (SUPA-544). */
  describe("a workspace on a Mac", () => {
    beforeEach(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { knowLocalSlugs } = require("../features/console/localAddress") as typeof import("../features/console/localAddress");
      knowLocalSlugs([{ slug: "cabin", hosting: "local" }, { slug: "nora" }]);
    });

    test.each([false, true])("a note somebody opens is still an entry for Back, named after the # (clean addresses: %s)", (cleanUrls) => {
      const address = mount({ slug: "cabin", cleanUrls, query: { slug: "cabin", "#": "note=private/old.md" } });
      act(() => address("private/50% plan.md", "push"));
      expect(pushed).toEqual(["/console/@cabin#note=private%2F50%25%20plan.md"]);
      expect(pushed[0]!.split("#")[0]).not.toContain("private");
    });

    test("a correction, or a write beside an open panel, is the same screen's parameters", () => {
      const address = mount({ slug: "cabin", cleanUrls: true, query: { slug: "cabin", settings: "groups" }, pushable: false });
      act(() => address("private/b.md", "push"));
      act(() => address(null, "replace"));
      expect(calls).toEqual([{ note: undefined, "#": "note=private%2Fb.md" }, { note: undefined, "#": undefined }]);
      expect([...pushed, ...replaced]).toEqual([]);
    });

    test("an address that names only its note there can be pushed over; one with a heading or a panel is as before", () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { onlyNamesNote } = require("../features/console/useNoteUrl") as typeof import("../features/console/useNoteUrl");
      expect(onlyNamesNote({ slug: "cabin", "#": "note=a.md" })).toBe(true);
      expect(onlyNamesNote({ slug: "cabin", "#": undefined })).toBe(true);
      expect(onlyNamesNote({ slug: "nora", "#": "day" })).toBe(false);
      expect(onlyNamesNote({ slug: "cabin", "#": "note=a.md", settings: "groups" })).toBe(false);
    });

    test("the router reads the note back from that address, and writes it the same", () => {
      /* eslint-disable @typescript-eslint/no-var-requires */
      const { getStateFromPath } = require("expo-router/build/fork/getStateFromPath");
      const { getPathFromState } = require("expo-router/build/fork/getPathFromState");
      const { noteInFragment } = require("../features/console/localAddress") as typeof import("../features/console/localAddress");
      const { noteHref, noteFromQuery } = require("../features/console/nav") as typeof import("../features/console/nav");
      /* eslint-enable @typescript-eslint/no-var-requires */
      const config = { screens: { console: "console/:slug" } };
      const href = noteHref("cabin", "private/50% plan & more.md");
      const state = getStateFromPath(href, config);
      const params = state.routes[0].params;
      expect(params.note).toBeUndefined();
      // `useLocalSearchParams` decodes each value once.
      expect(noteFromQuery(noteInFragment(decodeURIComponent(params["#"])))).toBe("private/50% plan & more.md");
      expect(getPathFromState(state, config).split("#")[1]).toBe(href.split("#")[1]);
    });

    test("one in the cloud is addressed as it always was", () => {
      const address = mount({ slug: "nora" });
      act(() => address("1-projects/a.md", "push"));
      expect(pushed).toEqual(["/console/@nora?note=1-projects%2Fa.md"]);
    });
  });

  describe("a correction, which is what every write used to be", () => {
    test("writing a note writes only the note", () => {
      const address = mount();
      act(() => address("1-projects/a.md", "replace"));
      expect(calls.at(-1)).toEqual({ note: "1-projects/a.md" });
      expect(pushed).toEqual([]);
    });

    test("clearing the note (closing) clears it", () => {
      const address = mount();
      act(() => address(null, "replace"));
      expect(calls.at(-1)).toEqual({ note: undefined });
      expect(pushed).toEqual([]);
    });
  });

  describe("a navigation, which the browser's back button walks", () => {
    test("pushes the note's own address", () => {
      const address = mount();
      act(() => address("1-projects/a.md", "push"));
      expect(pushed).toEqual(["/console/@nora?note=1-projects%2Fa.md"]);
      // And it does NOT also write the parameter: two writes for one move is
      // two history entries, and back would need two presses to go anywhere.
      expect(calls).toEqual([]);
    });

    test("a navigation to the context's root pushes the bare context", () => {
      const address = mount();
      act(() => address(null, "push"));
      expect(pushed).toEqual(["/console/@nora"]);
      expect(calls).toEqual([]);
    });

    test("degrades to the parameter write when the address is carrying more than a note", () => {
      /*
        `pushable` is false with the settings overlay open or a query in the
        address. A push builds a fresh address out of the context and the note
        alone, so it would drop them — closing the settings panel as a side
        effect of the open note changing underneath it, which is the defect
        that overlay exists to avoid.
      */
      const address = mount({ pushable: false });
      act(() => address("1-projects/a.md", "push"));
      expect(pushed).toEqual([]);
      expect(calls.at(-1)).toEqual({ note: "1-projects/a.md" });
    });

    test("and when the route has not resolved its context yet", () => {
      // There is no href to push without a slug. `setParams` needs none, so
      // the write still happens rather than being dropped.
      const address = mount({ slug: null });
      act(() => address("1-projects/a.md", "push"));
      expect(pushed).toEqual([]);
      expect(calls.at(-1)).toEqual({ note: "1-projects/a.md" });
    });
  });
});
