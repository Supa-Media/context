import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "@jest/globals";

import {
  FONT_STYLESHEET_HREF,
  FONT_STYLESHEET_ID,
  LIBRON_STYLESHEET_HREF,
  LIBRON_STYLESHEET_ID,
} from "../features/design/fonts.web";
import { installsConsole, touchIconAddress } from "../features/app/homeScreen";
import { darkColors, lightColors } from "../features/design/tokens";

/**
 * THE SHELL THAT SHIPS, AND THE FACT THAT IT IS THE ONE BEING CHECKED.
 *
 * This suite used to read `app/+html.tsx` and assert its ground colours
 * against the palette. Every assertion passed. **The file was never served.**
 *
 * `+html.tsx` belongs to Expo Router's static rendering — it is rendered per
 * route when `expo.web.output` is `"static"` or `"server"`. This app's
 * `output` is unset, which means `"single"`, and the single-page export builds
 * its document from `public/index.html` when there is one and from Expo's
 * stock template when there is not. `@expo/cli`'s `createTemplateHtmlAsync`
 * never looks at `+html.tsx`.
 *
 * So the shipped shell was the stock template: no ground on `html`/`body`, no
 * fonts, no referrer policy. Measured against a real `expo export -p web` on a
 * 20 Mbps link, `/console/@name` was **pure white for 1.9 seconds** and then
 * repainted `#050506` when the app mounted. A white-to-black flash on every
 * refresh, and this suite was green throughout.
 *
 * Hence the last test here, which is the one that matters: a shell in a file
 * the bundler ignores is a shell nobody sees, so `+html.tsx` may not exist
 * while the output is single. Deleting that test and restoring the old file
 * puts the flash straight back.
 */

const mobileRoot = join(__dirname, "..");
const shell = readFileSync(join(mobileRoot, "public", "index.html"), "utf8");

describe("the web shell's ground", () => {
  test("the light rule paints the light palette's ground", () => {
    expect(shell).toContain(`background-color: ${lightColors.ground};`);
  });

  test("the dark rule paints the dark palette's ground", () => {
    expect(shell).toContain(`background-color: ${darkColors.ground};`);
  });

  test("light is the default and dark is the media query", () => {
    // `prefers-color-scheme` reports "light" for no-preference, and
    // `resolveScheme` treats only an explicit "light" as light — so the shell
    // has to default to light and override in the dark query, not the reverse.
    // A shell that guessed the other way flashes black at every light visitor.
    const darkAt = shell.indexOf("@media (prefers-color-scheme: dark)");
    const lightGroundAt = shell.indexOf(`background-color: ${lightColors.ground};`);
    const darkGroundAt = shell.indexOf(`background-color: ${darkColors.ground};`);
    expect(darkAt).toBeGreaterThan(-1);
    expect(lightGroundAt).toBeLessThan(darkAt);
    expect(darkGroundAt).toBeGreaterThan(darkAt);
  });

  test("both appearances are declared to the browser", () => {
    expect(shell).toContain('<meta name="color-scheme" content="light dark" />');
    expect(shell).toContain(
      `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${darkColors.ground}" />`,
    );
    expect(shell).toContain(
      `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${lightColors.ground}" />`,
    );
  });

  test("selection ink is the palette's text in each appearance", () => {
    expect(shell).toContain(`color: ${lightColors.text}; }`);
    expect(shell).toContain(`color: ${darkColors.text}; }`);
  });

  test("the type is linked from the head, not only injected at runtime", () => {
    /*
      `fonts.web.ts` appends the same stylesheet from app code, which is a
      belt to this brace and runs 3.3 MB of bundle later — far too late to
      stop a flash of fallback type. Pinning the two together means a change
      of family cannot silently apply to one of them.
    */
    expect(shell).toContain(`href="${FONT_STYLESHEET_HREF}"`);
  });

  test("and it carries the id the runtime injection looks for", () => {
    // Without it `ensureFontsLoaded` cannot see the link already in the head
    // and appends a second one on every web load — same href, so nothing
    // breaks and nothing tells you either.
    expect(shell).toContain(`id="${FONT_STYLESHEET_ID}"`);
  });

  test("Libron, the reading face, is linked from the head with its runtime id", () => {
    expect(shell).toContain(`<link id="${LIBRON_STYLESHEET_ID}" rel="stylesheet" href="${LIBRON_STYLESHEET_HREF}" />`);
  });

  test("every face libron.css names is a file in public/, with the licence beside it", () => {
    /*
      The stylesheet is served from our own origin, so a renamed or missing
      woff2 is a silent fallback to Georgia rather than an error anywhere.
      Root-level names only: a customer's domain serves one-segment static
      paths and nothing deeper (infra/router site.ts STATIC_FILE).
    */
    const publicDir = join(__dirname, "..", "public");
    const css = readFileSync(join(publicDir, LIBRON_STYLESHEET_HREF.slice(1)), "utf8");
    const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(urls).toHaveLength(4);
    for (const url of urls) {
      expect(url).toMatch(/^\/[A-Za-z0-9-]+\.woff2$/);
      expect(existsSync(join(publicDir, url.slice(1)))).toBe(true);
    }
    expect(shell).toContain('<link rel="preload" href="/Libron-Regular.woff2"');
    expect(readFileSync(join(publicDir, "Libron-OFL.txt"), "utf8")).toContain("SIL Open Font License");
  });

  test("every face context-fonts.css names is a file in public/, with both licences beside them", () => {
    // Served from our own origin like Libron: a renamed or missing woff2 is a silent fallback to system type.
    const publicDir = join(__dirname, "..", "public");
    const css = readFileSync(join(publicDir, FONT_STYLESHEET_HREF.slice(1)), "utf8");
    const faces = [...css.matchAll(/font-family: "([^"]+)";\s*src: url\("([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
    expect(faces.map(([family]) => family).sort()).toEqual([...Array(2).fill("Instrument Sans"), ...Array(6).fill("JetBrains Mono")]);
    for (const [, url] of faces) {
      expect(url).toMatch(/^\/[A-Za-z0-9-]+\.woff2$/);
      expect(readFileSync(join(publicDir, url.slice(1))).subarray(0, 4).toString("latin1")).toBe("wOF2");
    }
    for (const licence of ["InstrumentSans-OFL.txt", "JetBrainsMono-OFL.txt"]) {
      expect(readFileSync(join(publicDir, licence), "utf8")).toContain("SIL Open Font License");
    }
    expect(shell).toContain('<link rel="preload" href="/InstrumentSans-latin.woff2"');
  });

  test("the shell loads no stylesheet, font or script from Google Fonts", () => {
    // The CASA scan's missing-SRI finding was this link: Google's CSS differs per browser, so it can never carry a hash.
    expect(shell).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/);
    expect(FONT_STYLESHEET_HREF.startsWith("/")).toBe(true);
  });

  test("no URL of ours is handed to Google Fonts", () => {
    // `/invite/<token>?code=…` is the highest-value URL in the product and
    // this document makes cross-origin requests. Today's browser default
    // already sends only the origin; this is one default away from a leak.
    expect(shell).toContain('<meta name="referrer" content="no-referrer" />');
  });
});

describe("it is still a template Expo can fill in", () => {
  /*
    The single-page export treats this file as a template rather than a
    finished document: it substitutes the two placeholders, appends the
    bundle's <script> to <body>, and inserts stylesheet links and the favicon
    before </head>. Losing any of these is a blank page or a missing tag, and
    the failure is at build time on a file nobody re-reads.
  */
  test.each(["%LANG_ISO_CODE%", "%WEB_TITLE%", "</head>", '<div id="root">'])(
    "%s appears exactly once",
    (needle) => {
      /*
        Once, not merely present. Every one of these is the target of a plain
        `String.replace`, which takes the **first** match — so a second copy of
        one anywhere in the file, a comment included, silently steals the
        substitution. Writing this shell's own explanation into it did exactly
        that: the favicon link Expo inserts before the closing head tag landed
        inside the paragraph describing where Expo inserts it, and the export
        shipped with no favicon and a head that had never been touched.
      */
      expect(shell.split(needle)).toHaveLength(2);
    },
  );

  test("react-native-web's reset is present, since nothing else contributes it", () => {
    // `ScrollViewStyleReset` is a static-rendering component and cannot run
    // here; this is the same block, copied from Expo's stock template.
    expect(shell).toContain('<style id="expo-reset">');
    expect(shell).toContain("overflow: hidden;");
  });
});

describe("the shell being checked is the shell being served", () => {
  test("the export is single-page, so `public/index.html` is the document", () => {
    // If this ever becomes "static" or "server", `+html.tsx` is rendered
    // again and this whole suite is pointed at the wrong file — so the
    // assumption is asserted rather than assumed.
    const config = require(join(mobileRoot, "app.config.js"));
    const resolved = typeof config === "function" ? config({ config: {} }) : config;
    const expo = resolved.expo ?? resolved;
    expect(expo.web?.output ?? "single").toBe("single");
  });

  test("`app/+html.tsx` does not exist, because nothing would render it", () => {
    /*
      The bug this suite failed to catch, as a guard. A shell living there is
      dead code that reads like the served document — the palette assertions
      above passed against it for the whole time the site was flashing white.
    */
    expect(existsSync(join(mobileRoot, "app", "+html.tsx"))).toBe(false);
  });
});

/**
 * WHAT `public/` SHIPS, AND THE FACT THAT IT SHIPS AT ALL.
 *
 * `expo export --platform web` copies this directory to the output root, which
 * is how `/sw.js` and `/manifest.webmanifest` come to exist at the origin. That
 * is a fact about the build rather than about any file here, and nothing in the
 * repository asserted it — so a file could be added under a name that never
 * reaches a browser, or removed, and every test would stay green while the app
 * quietly stopped working offline.
 *
 * The service worker's scope is the strongest reason this matters:
 * `navigator.serviceWorker.register("/sw.js", { scope: "/" })` is refused
 * outright unless the script is served from the root. A worker one directory
 * down cannot control a navigation, which is the entire feature.
 *
 * Verified against a real export while this was written — `/tmp` output listing
 * `sw.js`, `manifest.webmanifest`, `icon.png` and `index.html` at the root —
 * and pinned here so the next person does not have to run one to find out.
 */
describe("the files the origin serves from `public/`", () => {
  test.each(["sw.js", "manifest.webmanifest", "icon.png"])("%s is there to be served", (name) => {
    expect(existsSync(join(mobileRoot, "public", name))).toBe(true);
  });

  test("the shared shell never forces page shortcuts to launch the console", () => {
    expect(shell).not.toContain('rel="manifest"');
    expect(installsConsole("/", "/")).toBe(true);
    expect(installsConsole("/console", "/console")).toBe(true);
    for (const url of ["/@church/sunday", "/church/objectives", "/s/link", "/console/@church", "/console?path=note"]) {
      expect(installsConsole(url, url)).toBe(false);
      expect(installsConsole(url, "/console")).toBe(false);
      expect(installsConsole("/console", url)).toBe(false);
    }
  });

  test("an inline icon has the public picture address the router serves", async () => {
    expect(await touchIconAddress("data:image/png;base64,iVBORw0KGgo=", "acme", "/about us")).toBe(
      "/_site/picture/acme/e1e10747c2374f621aa59fefede6ef99dc6acdb41b267ab4af408d5529f89ea8.png?path=%2Fabout%20us",
    );
  });

  test("the manifest is JSON, and says what an installed window opens into", () => {
    const manifest = JSON.parse(
      readFileSync(join(mobileRoot, "public", "manifest.webmanifest"), "utf8"),
    ) as { start_url: string; scope: string; display: string; icons: { src: string }[] };

    // `/console` and not `/`: on web the root is the landing page, and somebody
    // who installed this has an account. `scope` stays `/` so a link into any
    // route still opens in the installed window rather than bouncing to a tab.
    expect(manifest.start_url).toBe("/console");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
  });

  test("every icon the manifest names is a file that will be served", () => {
    const manifest = JSON.parse(
      readFileSync(join(mobileRoot, "public", "manifest.webmanifest"), "utf8"),
    ) as { icons: { src: string }[] };

    // A manifest naming an icon that does not exist is the failure mode here:
    // the install prompt simply never appears, with nothing in the console and
    // no test to catch it.
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith("/")).toBe(true);
      expect(existsSync(join(mobileRoot, "public", icon.src.slice(1)))).toBe(true);
    }
  });
});

/**
 * X ADS' PIXEL (Dev2, 2026-10-05): on context.lc's landing page, and only there.
 *
 * This document is every route, and X's script reports the address it loads
 * on — so a pixel that ran everywhere would hand X console, note and
 * invitation URLs (`/invite/<token>?code=…` among them). The snippet is run
 * here against a stand-in window to prove where it loads and where it does not.
 */
describe("the X pixel", () => {
  const start = shell.indexOf("<!-- X conversion tracking base code -->");
  const end = shell.indexOf("<!-- End X conversion tracking base code -->");
  const block = shell.slice(start, end);
  const script = block.slice(block.indexOf("<script>") + "<script>".length, block.indexOf("</script>"));

  function runAt(href: string): { loaded: string[]; queue: unknown[][] } {
    const url = new URL(href);
    const loaded: string[] = [];
    const win: Record<string, unknown> = {};
    const doc = {
      createElement: () => ({}) as { src?: string },
      getElementsByTagName: () => [
        { parentNode: { insertBefore: (el: { src?: string }) => loaded.push(el.src ?? "") } },
      ],
    };
    const twq = (...args: unknown[]) => (win.twq as (...a: unknown[]) => void)(...args);
    new Function("window", "document", "location", "twq", script)(win, doc, url, twq);
    const queue = ((win.twq as { queue?: unknown[][] } | undefined)?.queue ?? []).map((a) => [...a]);
    return { loaded, queue };
  }

  test("is X's base code with the rgib5 config, once, before the head closes", () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(end).toBeLessThan(shell.indexOf("</head>"));
    expect(shell.split("twq('config','rgib5')")).toHaveLength(2);
  });

  test("loads on the landing page, ad click id or page param included", () => {
    for (const href of ["https://context.lc/", "https://context.lc/?page=pricing&twclid=abc"]) {
      const { loaded, queue } = runAt(href);
      expect(loaded).toEqual(["https://static.ads-twitter.com/uwt.js"]);
      expect(queue).toEqual([["config", "rgib5"]]);
    }
  });

  test.each([
    "https://context.lc/console/@someone",
    "https://context.lc/invite/tok?code=123456",
    "https://context.lc/login",
    "https://context.lc/@someone/website",
    "https://staging.context.invalid/",
    "http://localhost:8081/",
  ])("does not load at %s", (href) => {
    expect(runAt(href)).toEqual({ loaded: [], queue: [] });
  });
});

/**
 * META'S PIXEL (Dev2, 2026-10-05): the same one condition as X's, plus an id.
 * Until the id is filled in it loads nothing anywhere.
 */
describe("the Meta pixel", () => {
  const start = shell.indexOf("<!-- Meta Pixel Code -->");
  const end = shell.indexOf("<!-- End Meta Pixel Code -->");
  const block = shell.slice(start, end);
  const script = block.slice(block.indexOf("<script>") + "<script>".length, block.indexOf("</script>"));
  const pageId = /var metaPixelId = "(\d*)";/.exec(script)?.[1];

  function runAt(href: string, id: string): { loaded: string[]; queue: unknown[][] } {
    const url = new URL(href);
    const loaded: string[] = [];
    const win: Record<string, unknown> = {};
    const doc = {
      createElement: () => ({}) as { src?: string },
      getElementsByTagName: () => [
        { parentNode: { insertBefore: (el: { src?: string }) => loaded.push(el.src ?? "") } },
      ],
    };
    const fbq = (...args: unknown[]) => (win.fbq as (...a: unknown[]) => void)(...args);
    const withId = script.replace(/var metaPixelId = "\d*";/, `var metaPixelId = "${id}";`);
    new Function("window", "document", "location", "fbq", withId)(win, doc, url, fbq);
    const queue = ((win.fbq as { queue?: unknown[][] } | undefined)?.queue ?? []).map((a) => [...a]);
    return { loaded, queue };
  }

  test("sits before the head closes, and its id is the server's", () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeLessThan(shell.indexOf("</head>"));
    expect(pageId).toBeDefined();
    const server = readFileSync(join(mobileRoot, "../convex/functions/lib/metaConversion.ts"), "utf8");
    const serverId = /META_PIXEL: \{ id: string \| null \} = \{ id: (null|"\d+") \}/.exec(server)?.[1];
    expect(serverId).toBe(pageId === "" ? "null" : `"${pageId}"`);
  });

  test("with an id, loads on the landing page and tracks one PageView", () => {
    const { loaded, queue } = runAt("https://context.lc/?fbclid=abc", "123456789012345");
    expect(loaded).toEqual(["https://connect.facebook.net/en_US/fbevents.js"]);
    expect(queue).toEqual([["init", "123456789012345"], ["track", "PageView"]]);
  });

  test.each([
    "https://context.lc/console/@someone",
    "https://context.lc/invite/tok?code=123456",
    "https://staging.context.invalid/",
  ])("with an id, does not load at %s", (href) => {
    expect(runAt(href, "123456789012345")).toEqual({ loaded: [], queue: [] });
  });

  test("without an id, loads nothing even on the landing page", () => {
    expect(runAt("https://context.lc/", "")).toEqual({ loaded: [], queue: [] });
  });
});
