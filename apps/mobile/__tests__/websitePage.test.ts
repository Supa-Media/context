/**
 * @jest-environment jsdom
 *
 * The public website renderer, in every answer the server can give.
 *
 * What this holds: a page draws its title once and its menu with the current
 * page marked; the members gate follows the server's sign-in path exactly and
 * shows nothing of the page; missing, draft and refused pages are one
 * "Nothing here", and a site that is off offers no way home. And, found while
 * building this: a run of words inside a heading is drawn at the heading's
 * size, not pinned to body size by its own variant.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("../features/report/ReportLink", () => ({ ReportPageLink: () => null, currentAddress: () => "/" }));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ResolvedWebsitePage } from "@context/shared";
import { pageIcon, watchConsoleManifest } from "../features/app/homeScreen";
import { NoteBody } from "../features/share/NoteBody";
import { parseNote } from "../features/share/markdown";
import { WebsitePage, type WebsiteView } from "../features/site/website/WebsitePage";
import { SITE_SERIF_STYLESHEET_HREF, SITE_SERIF_STYLESHEET_ID } from "../features/site/siteFonts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function render(element: ReturnType<typeof createElement>): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(element));
  return container;
}

function mount(view: WebsiteView) {
  const navigate = jest.fn();
  const signIn = jest.fn();
  const root = render(createElement(WebsitePage, { name: "Acme", view, navigate, signIn }));
  return { root, navigate, signIn };
}

const page: ResolvedWebsitePage = {
  kind: "page",
  siteName: "Acme",
  routePath: "/about",
  audience: "public",
  title: "About us",
  description: null,
  markdown: "---\naudience: public\n---\n# About us\n\nWe make **plain** things.\n",
  navigation: [
    { routePath: "/", title: "Home" },
    { routePath: "/about", title: "About" },
  ],
};

const byTestId = (root: HTMLElement, id: string) => [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const click = (element: HTMLElement) => act(() => element.click());

describe("a page", () => {
  test("Back restores the console manifest when history catches up, and leaving removes it", async () => {
    const previous = location.href;
    history.replaceState(null, "", "/acme/sunday");
    const stop = watchConsoleManifest(window, "/console");
    const links = () => document.head.querySelectorAll('link[rel="manifest"]');
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(links()).toHaveLength(0);
      history.replaceState(null, "", "/console");
      window.dispatchEvent(new PopStateEvent("popstate"));
      expect(links()).toHaveLength(1);
      expect(links()[0]?.getAttribute("href")).toBe("/manifest.webmanifest");
    } finally {
      stop();
      history.replaceState(null, "", previous);
    }
    expect(links()).toHaveLength(0);
  });

  test("only the current public page supplies a Home Screen picture", () => {
    const root = createRoot(document.createElement("div"));
    roots.push(() => act(() => { root.unmount(); }));
    const visit = (view: WebsiteView) => {
      act(() => root.render(createElement(WebsitePage, {
        name: "Acme", handle: "acme", view, navigate: jest.fn(), signIn: jest.fn(),
      })));
      return [...document.head.querySelectorAll('link[rel="apple-touch-icon"]')].map(link => link.getAttribute("href"));
    };
    const pictured = { ...page, routePath: "/sunday messages", previewImage: "card.png" };
    const [icon] = visit(pictured);
    expect(icon).toMatch(/^\/og\/w\/@acme\.png\?path=%2Fsunday%20messages&v=[a-f0-9]{8}$/);
    expect(pageIcon(pictured, "acme", true)).toBe(icon?.replace("/w/@acme", "/page"));
    const favicon = "data:image/png;base64,AAAA";
    expect(visit({ ...pictured, favicon: "mark.png", images: { "mark.png": favicon } })).toEqual([favicon]);
    expect(visit({ ...pictured, favicon: "mark.png", images: { "mark.png": "https://example.com/pixel.png" } })).toEqual([icon]);
    expect(visit(pictured)).toEqual([icon]);
    const next = visit({ ...pictured, previewImage: "other.png" });
    expect(next).toHaveLength(1);
    expect(next[0]).not.toBe(icon);
    expect(visit({ ...pictured, audience: "members" })).toEqual([]);
    expect(visit(page)).toEqual([]);
  });

  test("draws its title once, then its body, and names itself in the tab", () => {
    const { root } = mount(page);
    const text = root.textContent ?? "";
    expect(text.split("About us").length - 1).toBe(1);
    expect(text).toContain("We make plain things.");
    expect(text).not.toContain("audience:");
    expect(document.title).toBe("About us · Acme");
  });

  // jsdom has no layout width, so this is the phone menu: folded until pressed.
  test("a note's own first heading is the page heading, even when it differs from the title", () => {
    const { root } = mount({ ...page, routePath: "/", title: "Home", navigation: [], markdown: "# Hi\n\nI do things.\n" });
    const headings = root.querySelectorAll('[role="heading"][aria-level="1"]');
    expect([...headings].map((h) => h.textContent)).toEqual(["Hi"]);
    expect(root.textContent).not.toContain("Home");
  });

  test("a homepage without a heading draws none; any other page draws its title", () => {
    const home = mount({ ...page, routePath: "/", title: "Home", markdown: "Hello.\n" }).root;
    expect(home.querySelectorAll('[role="heading"]')).toHaveLength(0);
    const other = mount({ ...page, markdown: "Hello.\n" }).root;
    expect([...other.querySelectorAll('[role="heading"]')].map((h) => h.textContent)).toEqual(["About us"]);
  });

  test("a desktop page signs its footer with the site's name; a phone keeps one quiet line", () => {
    // react-native-web measures clientWidth, which jsdom reports as 0.
    const setWidth = (width: number) => {
      Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
      act(() => window.dispatchEvent(new Event("resize")));
    };
    setWidth(1440);
    expect(mount(page).root.textContent).toContain("© Acme");
    setWidth(390);
    expect(mount(page).root.textContent).not.toContain("© Acme");
    setWidth(0);
  });

  test("the menu is the server's, in its order, with the current page marked", () => {
    const { root, navigate } = mount(page);
    expect(byTestId(root, "site-nav-item")).toHaveLength(0);
    click(byTestId(root, "site-menu")[0]!);
    const items = byTestId(root, "site-nav-item");
    expect(items.map((item) => item.textContent)).toEqual(["Home", "About"]);
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual([null, "page"]);
    click(items[0]!);
    expect(navigate).toHaveBeenCalledWith("/");
  });
});

describe("the members gate", () => {
  test("follows the server's sign-in path exactly and shows nothing of the page", () => {
    const { root, signIn } = mount({
      kind: "authentication_required",
      siteName: "Acme",
      navigation: [],
      signInPath: "/signin?return=abc",
    });
    expect(root.textContent).toContain("Members only");
    expect(byTestId(root, "site-nav-item")).toHaveLength(0);
    click(byTestId(root, "site-sign-in")[0]!);
    expect(signIn).toHaveBeenCalledWith("/signin?return=abc");
  });
});

describe("nothing here", () => {
  test("an unavailable page is one screen with a way home", () => {
    const { root, navigate } = mount({
      kind: "unavailable",
      siteName: "Acme",
      navigation: [],
    });
    expect(root.textContent).toContain("Nothing here");
    click(byTestId(root, "site-home")[0]!);
    expect(navigate).toHaveBeenCalledWith("/");
  });

  test("a site that is off has no home to offer", () => {
    const { root } = mount({ kind: "off" });
    expect(root.textContent).toContain("Nothing here");
    expect(byTestId(root, "site-home")).toHaveLength(0);
  });
});

describe("a heading's words", () => {
  test("take the heading's size in both looks", () => {
    for (const look of ["note", "site"] as const) {
      const root = render(createElement(NoteBody, { blocks: parseNote("## Plain words").blocks, look }));
      const heading = root.querySelector<HTMLElement>('[role="heading"]')!;
      const run = heading.querySelector<HTMLElement>("span, div")!;
      const size = (el: HTMLElement) => getComputedStyle(el).fontSize;
      expect(size(heading)).not.toBe("");
      // No size of its own, so it inherits the heading's (jsdom does not
      // cascade, so an inheriting run reads as empty here).
      expect(size(run)).toBe("");
    }
  });
});

describe("the heading face", () => {
  /*
    Every website page draws its headings in Instrument Serif, which came from
    Google Fonts' CSS, and that can never carry an integrity hash (the CASA
    scan, 2026-10-29). It is ours now: a page links our stylesheet once, and
    every face it names is an unmodified woff2 at the root, where a customer's
    domain serves it too.
  */
  test("a page links our own Instrument Serif stylesheet, once, and nothing from Google", () => {
    document.getElementById(SITE_SERIF_STYLESHEET_ID)?.remove();
    mount(page);
    mount({ ...page, routePath: "/", title: "Home" });
    const links = [...document.head.querySelectorAll<HTMLLinkElement>(`link#${SITE_SERIF_STYLESHEET_ID}`)];
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/context-site-serif.css");
    expect(links[0].rel).toBe("stylesheet");
    expect(document.head.innerHTML).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/);
  });

  test("every face it names is a woff2 in public/, with the licence beside it", () => {
    const publicDir = join(__dirname, "..", "public");
    const css = readFileSync(join(publicDir, SITE_SERIF_STYLESHEET_HREF.slice(1)), "utf8");
    const faces = [...css.matchAll(/font-family: "([^"]+)";\s*src: url\("([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
    expect(faces).toEqual([
      ["Instrument Serif", "/InstrumentSerif-latin-ext.woff2"],
      ["Instrument Serif", "/InstrumentSerif-latin.woff2"],
    ]);
    for (const [, url] of faces) {
      expect(readFileSync(join(publicDir, url.slice(1))).subarray(0, 4).toString("latin1")).toBe("wOF2");
    }
    expect(css).not.toMatch(/https?:/);
    expect(readFileSync(join(publicDir, "InstrumentSerif-OFL.txt"), "utf8")).toContain("SIL Open Font License");
  });
});
