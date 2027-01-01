/** @jest-environment jsdom */

/**
 * A designed site page in the browser: the frame and layout drawn around the
 * page's own words, its stylesheet scoped, links on the site followed in
 * place, and nothing a site wrote able to run.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { createElement } from "react";
import type { ResolvedWebsitePage, WebsiteDesign } from "@context/shared";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { createRoot } from "react-dom/client";
import { DesignedSite } from "../features/site/website/DesignedSite.web";
import { pageSections, sitePathOf } from "../features/site/website/designHtml";
import { parseNote } from "../features/share/markdown";
import { chatBlocks } from "../features/tex/chat/appChatMarkdown";
import * as observability from "../features/observability/client";
import * as siteSheet from "../features/site/website/siteSheet";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});

const view: Extract<ResolvedWebsitePage, { kind: "page" }> = {
  kind: "page",
  siteName: "Supa",
  routePath: "/code",
  audience: "public",
  title: "Code",
  description: null,
  markdown: "# Super smart people\n\n## Supa Radio\n\nTurn a song into a video.\n\n[Open](https://radio.supa.test)\n\n## Togather\n\nGroups and events.\n\n[More](/togather)\n",
  navigation: [
    { routePath: "/music", title: "Music" },
    { routePath: "/code", title: "Code" },
  ],
};

const design: WebsiteDesign = {
  frame:
    '<header><nav>{ each item in site.nav }<a href="{ item.link }" class="{ item.current }">{ item.title }</a>{ end }</nav><a href="/" class="logo">{ site.name }</a></header><main>{ content }</main>',
  template:
    '<h1 class="headline">{ page.title }</h1><div class="cards">{ each card in page.sections }<a class="card" href="{ card.link }"><h2>{ card.heading }</h2><p>{ card.text }</p></a>{ end }</div><img src=x onerror="window.pwned=1">',
  css: ".ctx-site .card { border-radius: 18px; }",
  fonts: ["https://fonts.googleapis.com/css2?family=Space+Grotesk", "https://evil.test/font.css"],
};

function render(navigate = jest.fn<(path: string) => void>(), drawn: WebsiteDesign = design) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(createElement(DesignedSite, { view, design: drawn, navigate, hrefFor: (path: string) => `/@supa${path === "/" ? "" : path}` })),
  );
  cleanups.push(() => act(() => root.unmount()));
  return { container, navigate };
}

test("Spotify's embed code on a line of its own is the player on the page, and a link where no frame is drawn", () => {
  const code =
    '<iframe style="border-radius:12px" src="https://open.spotify.com/embed/playlist/2RvTJ7SGqBzy2sMuVH6meK?utm_source=generator&theme=0" width="100%" height="352" frameBorder="0" loading="lazy"></iframe>';
  const { blocks } = parseNote(`## Setlist\nWorship\n${code}\nAfter\n`);
  expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "player", "paragraph"]);
  const { sections } = pageSections(blocks, { emoji: {}, images: {} });
  expect(sections[0]!.contentHtml).toMatch(/^<p>Worship<\/p><iframe [^<>]*><\/iframe><p>After<\/p>$/);
  expect(JSON.stringify(chatBlocks(code))).toContain("https://open.spotify.com/playlist/2RvTJ7SGqBzy2sMuVH6meK");
  expect(parseNote('<iframe src="https://evil.test/embed/playlist/2RvTJ7SGqBzy2sMuVH6meK"></iframe>').blocks[0]!.kind).toBe("paragraph");
});

test("an Instagram reel's embed code is the reel on a designed page, and a link where no frame is drawn", () => {
  const code = '<iframe src="https://www.instagram.com/reel/AbC_dEf-123/embed" width="100%" height="540"></iframe>';
  const { blocks } = parseNote(`## Film\n\n${code}\n\nAfter\n`);
  expect(blocks.map((block) => block.kind)).toEqual(["heading", "player", "paragraph"]);
  expect(pageSections(blocks, { emoji: {}, images: {} }).sections[0]!.contentHtml).toMatch(/^<iframe class="instagram-post" [^<>]*><\/iframe><p>After<\/p>$/);
  expect(JSON.stringify(chatBlocks(code))).toContain("https://www.instagram.com/reel/AbC_dEf-123/");
});

describe("a designed site page", () => {
  test("draws the frame, the layout and the page's sections inside the scoped container", () => {
    const { container } = render();
    const site = container.querySelector(".ctx-site")!;
    expect(site).not.toBeNull();
    expect(site.querySelector("h1.headline")!.textContent).toBe("Code");
    expect([...site.querySelectorAll(".card h2")].map((h) => h.textContent)).toEqual(["Supa Radio", "Togather"]);
    expect(site.querySelector("nav a.current")!.textContent).toBe("Code");
    expect(container.querySelector("style")!.textContent).toContain(".ctx-site .card { border-radius: 18px; }");
    expect(container.querySelector("style")!.textContent).toContain(".ctx-site {");
  });

  test("base: off leaves out Context's base sheet, keeping the site's own", () => {
    const { container } = render(undefined, { ...design, base: false });
    const sheet = container.querySelector("style")!.textContent!;
    expect(sheet).toBe(".ctx-site .card { border-radius: 18px; }");
  });

  test("a session recording is stopped before the site's own sheet goes on", () => {
    const order: string[] = [];
    const spies = [
      jest.spyOn(observability, "stopRecordingForVisit").mockImplementation(() => void order.push("recording stopped")),
      jest.spyOn(siteSheet, "canAdoptSheets").mockReturnValue(true),
      jest.spyOn(siteSheet, "adoptSiteSheet").mockImplementation(() => {
        order.push("sheet on");
        return () => {};
      }),
    ];
    try {
      render();
      expect(order).toEqual(["recording stopped", "sheet on"]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  test("the page scrolls itself, from the top of each new page", () => {
    // The app turns the document's own scrolling off, so a site that did not
    // bring a scroller of its own could never be read past the first screen.
    const { container } = render();
    const scroller = container.querySelector<HTMLElement>("[data-testid='site-scroll']")!;
    expect(scroller).not.toBeNull();
    expect(scroller.querySelector(".ctx-site")).not.toBeNull();
    expect(scroller.style.overflowY).toBe("auto");
    expect(scroller.style.height).toBe("100%");
  });

  test("nothing a site wrote runs", () => {
    const { container } = render();
    expect(container.innerHTML).not.toMatch(/onerror|<script/);
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  test("links on the site carry their real address and are followed in place", () => {
    const { container, navigate } = render();
    const togather = [...container.querySelectorAll<HTMLAnchorElement>(".card")].find((a) => a.textContent?.includes("Togather"))!;
    expect(togather.getAttribute("href")).toBe("/@supa/togather");
    act(() => togather.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
    expect(navigate).toHaveBeenCalledWith("/togather");

    const radio = [...container.querySelectorAll<HTMLAnchorElement>(".card")].find((a) => a.textContent?.includes("Supa Radio"))!;
    expect(radio.getAttribute("href")).toBe("https://radio.supa.test");
    navigate.mockClear();
    act(() => radio.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
    expect(navigate).not.toHaveBeenCalled();
  });

  test("every page on the site it links to is fetched as soon as it is drawn, never itself or another site", () => {
    const prefetch = jest.fn<(path: string) => void>();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(createElement(DesignedSite, { view, design, navigate: jest.fn(), hrefFor: (path: string) => path, prefetch })),
    );
    cleanups.push(() => act(() => root.unmount()));
    const asked = prefetch.mock.calls.map(([path]) => path);
    expect(asked).toEqual(expect.arrayContaining(["/music", "/", "/togather"]));
    expect(asked).not.toContain("/code");
    expect(asked.some((path) => path.includes("radio"))).toBe(false);
  });

  test("a re-render with the same page keeps what the address hid and what the visitor typed", () => {
    // A kept answer asked for again (the tab is shown again, or it went stale)
    // hands back an equal page as a new object. That must not redraw the page:
    // a redraw dropped `?months=` and wiped every answer (Dec 11, 2026).
    window.history.replaceState(null, "", "/@supa/code?months=2027-01");
    cleanups.push(() => window.history.replaceState(null, "", "/"));
    const drawn: WebsiteDesign = {
      ...design,
      template:
        '<form data-context-form="@supa/serving"><div data-context-if="months=2027-01" class="jan"><input name="answer" class="answer"></div>' +
        '<div data-context-if="months=2027-12" class="dec">December</div><button>Send</button></form>',
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const props = { design: drawn, navigate: jest.fn<(path: string) => void>(), hrefFor: (path: string) => path };
    act(() => root.render(createElement(DesignedSite, { ...props, view })));
    cleanups.push(() => act(() => root.unmount()));
    expect((container.querySelector(".dec") as HTMLElement).hidden).toBe(true);
    (container.querySelector(".answer") as HTMLInputElement).value = "Serving";

    act(() => root.render(createElement(DesignedSite, { ...props, view: { ...view } })));

    expect((container.querySelector(".dec") as HTMLElement).hidden).toBe(true);
    expect((container.querySelector(".jan") as HTMLElement).hidden).toBe(false);
    expect((container.querySelector(".answer") as HTMLInputElement).value).toBe("Serving");
  });

  test("a re-render never doubles the workspace name on a clean-URL site's links", () => {
    // HandleSite hands a new `hrefFor` on every render, so the link effect runs
    // again on links it already rewrote. Reading those rewritten hrefs again
    // wrote `/supa/supa/music` on some prod loads (2026-12-19, Clean URLs on).
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const cleanHref = (path: string) => `/supa${path === "/" ? "" : path}`;
    const draw = () =>
      act(() =>
        root.render(
          createElement(DesignedSite, { view, design, navigate: jest.fn<(path: string) => void>(), hrefFor: (path: string) => cleanHref(path) }),
        ),
      );
    cleanups.push(() => act(() => root.unmount()));
    draw();
    const hrefs = () => [...container.querySelectorAll<HTMLAnchorElement>("a[data-ctx-path]")].map((a) => a.getAttribute("href"));
    const first = hrefs();
    expect(first.length).toBeGreaterThan(0);
    expect(first).toEqual(expect.arrayContaining(["/supa", "/supa/music", "/supa/togather"]));
    draw();
    draw();
    expect(hrefs()).toEqual(first);
    expect([...container.querySelectorAll<HTMLAnchorElement>("a[data-ctx-path]")].map((a) => a.getAttribute("data-ctx-path"))).not.toEqual(
      expect.arrayContaining(["/supa", "/supa/music"]),
    );
    const music = container.querySelector<HTMLAnchorElement>('a[href="/supa/music"]')!;
    expect(music.getAttribute("data-ctx-path")).toBe("/music");
  });

  test("loads only Google Fonts", () => {
    render();
    const links = [...document.head.querySelectorAll("link")].map((link) => link.getAttribute("href"));
    expect(links).toEqual(["https://fonts.googleapis.com/css2?family=Space+Grotesk"]);
  });
});

describe("design HTML helpers", () => {
  test("sections split at ## and the intro drops the page's own title", () => {
    const blocks = parseNote("# Title\n\nIntro words.\n\n## One\n\nFirst.\n\n[Go](/one)\n\n## Two\n\nSecond.\n").blocks;
    const pictures = { emoji: {}, images: {} };
    const { introHtml, sections } = pageSections(blocks, pictures);
    expect(introHtml).toBe("<p>Intro words.</p>");
    expect(sections.map(({ heading, text, link }) => ({ heading, text, link }))).toEqual([
      { heading: "One", text: "First.", link: "/one" },
      { heading: "Two", text: "Second.", link: "" },
    ]);
  });

  test("only paths on this site are followed in place", () => {
    expect(sitePathOf("/code", "/")).toBe("/code");
    expect(sitePathOf("about", "/code")).toBe("/about");
    expect(sitePathOf("#site-top", "/")).toBeNull();
    expect(sitePathOf("//evil.test/x", "/")).toBeNull();
    expect(sitePathOf("https://evil.test", "/")).toBeNull();
    expect(sitePathOf("mailto:a@b.test", "/")).toBeNull();
  });
});
