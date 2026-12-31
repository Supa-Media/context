/**
 * @jest-environment jsdom
 *
 * The default look of a published website is drawn twice: by the app
 * (`WebsitePage`, `SiteFrame`, `NoteBody`) and, for a page anyone may open, as
 * HTML by the router (`packages/shared/src/siteDesign/defaultPage.ts`). A
 * visitor must not be able to tell which one drew a page, so one page with
 * every kind of block is drawn both ways, at the three widths, in Light and
 * Dark, and every run of text has to have the same words, face, size, colour,
 * padding and margins. jsdom lays nothing out and drops `gap`, so this does not
 * see gaps, heights, corners or how a picture is fitted: look at both when you change
 * one of those.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("convex/react", () => ({ useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }), useMutation: () => jest.fn() }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ResolvedWebsitePage } from "@context/shared";
import { emojiPictures } from "@context/shared/src/notePage/emojiPictures";
import { publishedImages } from "@context/shared/src/notePage/publishedImages";
import { DEFAULT_LOOK_COLORS, DEFAULT_LOOK_CSS, defaultPageHtml } from "@context/shared/src/siteDesign/defaultPage";
import { ThemeProvider } from "../features/design/theme";
import { WebsitePage } from "../features/site/website/WebsitePage";

const PICTURE = "data:image/png;base64,iVBORw0KGgo=";
const markdown = `# The page's own title

Words with **bold**, *slant*, ~~struck~~, ==marked==, \`code\`, <u>under</u>, <kbd>K</kbd>, :wave-us:, [here](/team) and [away](https://example.com).

# One
## Two
### Three
#### Four
##### Five
###### Six

- A bullet
- **Another** bullet

1. First
2. Second

> A quote with **bold** and [a link](/team)

\`\`\`
some code
\`\`\`

---

![[paste-0123456789abcdef.png]]

![[paste-ffffffffffffffff.png]]

[<kbd>Start</kbd>](https://example.com/start) [<kbd>Or this</kbd>](/team)

| Head | Other |
| --- | --- |
| \`cell\` | words |
`;
const view: Extract<ResolvedWebsitePage, { kind: "page" }> = {
  kind: "page",
  siteName: "Acme & Co",
  routePath: "/about",
  audience: "public",
  title: "About",
  description: null,
  markdown,
  navigation: [
    { routePath: "/", title: "Home" },
    { routePath: "/about", title: "About" },
  ],
  emoji: { "wave-us": PICTURE },
  images: { "paste-0123456789abcdef.png": PICTURE },
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function drawnByApp(scheme: "light" | "dark", width: number): HTMLElement {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const page = createElement(WebsitePage, { name: view.siteName, view, handle: "acme", navigate: () => {}, signIn: () => {} });
  act(() => root.render(createElement(ThemeProvider, { scheme, children: page })));
  act(() => void window.dispatchEvent(new Event("resize")));
  return container;
}

/** The stylesheet as a window this wide reads it: jsdom applies neither media queries nor custom properties. */
function cssAt(scheme: "light" | "dark", width: number): string {
  const lines = DEFAULT_LOOK_CSS.split("\n").flatMap((line) => {
    const wide = /^@media \(min-width:(\d+)px\)\{(.*)\}$/.exec(line);
    if (wide !== null) return width >= Number(wide[1]) ? [wide[2]!] : [];
    return line.startsWith("@media") || line.startsWith(":root") ? [] : [line];
  });
  return lines.join("\n").replace(/var\(--(\w+)\)/g, (_, name: string) => (DEFAULT_LOOK_COLORS[scheme] as Record<string, string>)[name]!);
}

function drawnByRouter(scheme: "light" | "dark", width: number): HTMLElement {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = cssAt(scheme, width);
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = defaultPageHtml(view, "acme", { emoji: emojiPictures(view.emoji), images: publishedImages(view.images) });
  cleanups.push(() => {
    style.remove();
    container.remove();
  });
  return container;
}

const INHERITED = ["color", "font-family", "font-size", "line-height", "font-weight", "font-style", "letter-spacing"];
const AROUND = ["max-width", "background-color", "margin-top", "padding-top", "padding-bottom", "padding-left", "padding-right", "border-left-width"];
const UNSET: Record<string, string> = { "font-weight": "400", "font-style": "normal", "letter-spacing": "normal" };
const plain = (value: string) => value.replace(/[\s"']/g, "").replace(/\b0(?=\.)/g, "").toLowerCase();

/** Every run of text, and what is in force where it stands. */
function texts(root: HTMLElement, ground: string): { text: string; look: Record<string, string> }[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element) => {
    if (!styles.has(element)) styles.set(element, getComputedStyle(element));
    return styles.get(element)!;
  };
  const found: { text: string; look: Record<string, string> }[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const chain: CSSStyleDeclaration[] = [];
    for (let up = node.parentElement; up !== null && up !== root; up = up.parentElement) chain.push(styleOf(up));
    if (chain.some((style) => style.display === "none")) continue;
    const look: Record<string, string> = {};
    for (const name of INHERITED) {
      const own = chain.map((style) => style.getPropertyValue(name)).find((value) => value !== "" && value !== "inherit");
      look[name] = own === undefined || own === "normal" ? (UNSET[name] ?? "") : plain(own);
    }
    for (const name of AROUND) {
      look[name] = chain
        .map((style) => plain(style.getPropertyValue(name)))
        .filter((value) => ![ground, "", "0", "0px", "none", "100%", "transparent", "rgba(0,0,0,0)", "auto", "medium"].includes(value))
        .join(" ");
    }
    const text = node.textContent!;
    const last = found.at(-1);
    // The app writes "1" and "." as two pieces.
    if (last !== undefined && text === "." && /^\d+$/.test(last.text)) last.text += text;
    else if (text !== "") found.push({ text, look });
  }
  return found;
}

describe("the default look, drawn by the app and by the router", () => {
  const windows = (["light", "dark"] as const).flatMap((scheme) => [390, 800, 1440].map((width) => ({ scheme, width })));
  test.each(windows)("is the same in $scheme at $width", ({ scheme, width }) => {
    // The page's own ground is on the document in one and on a box in the other.
    const probe = document.createElement("i");
    probe.style.backgroundColor = DEFAULT_LOOK_COLORS[scheme].ground;
    const ground = plain(probe.style.backgroundColor);
    const app = texts(drawnByApp(scheme, width), ground);
    const router = texts(drawnByRouter(scheme, width), ground);
    expect(router.map((run) => run.text)).toEqual(app.map((run) => run.text));
    const line = (run: (typeof app)[number]) => `${run.text}: ${Object.values(run.look).join(" | ")}`;
    expect(router.map(line)).toEqual(app.map(line));
    expect(app.length).toBeGreaterThan(40);
  });
});
