import { describe, expect, it, vi } from "vitest";
import * as entry from "./index";
import {
  MAX_SHOT_HEIGHT,
  HIDDEN_HEIGHT_SOURCE,
  MEASURE_SOURCE,
  SIZES,
  SECTION_SHOT_HEIGHT,
  parseShootRequest,
  sectionSource,
  publicHttpsUrl,
  shoot,
  type BrowserLike,
  type Measurements,
  type PageLike,
} from "./shoot";

const MEASURED: Measurements = {
  overflowX: 0,
  wide: [],
  bottomReachable: true,
  scrollHeight: 2000,
  viewportHeight: 844,
  clipped: [],
  brokenImages: [],
  headings: ["h1 Welcome"],
  textLength: 120,
};

function fakeBrowser(options: { pageHeight?: number; failOn?: number; slowOn?: number; blank?: boolean; loads?: () => Promise<void>; section?: number } = {}) {
  const calls: string[] = [];
  let opened = 0;
  let closed = false;
  const browser: BrowserLike = {
    async newPage() {
      const index = opened++;
      let screen = 0;
      const page: PageLike = {
        async setViewport(viewport) {
          screen = viewport.height;
          calls.push(`viewport ${viewport.width}x${viewport.height}`);
        },
        async goto(url) {
          calls.push(`goto ${url}`);
          await options.loads?.();
          if (options.failOn === index) throw new Error("net::ERR_FAILED");
          if (options.slowOn === index) throw new Error("Navigation timeout of 10000 ms exceeded");
        },
        async waitForSelector() {
          if (options.blank) throw new Error("Waiting for selector failed");
        },
        async bringToFront() {
          calls.push(`front ${index}`);
        },
        async evaluate<T>(source: string) {
          if (source === MEASURE_SOURCE) return MEASURED as T;
          // Like the app: content as tall as the page, laid out to the screen.
          if (source === HIDDEN_HEIGHT_SOURCE) return Math.max(0, (options.pageHeight ?? 1500) - screen) as T;
          if (source.includes("scrollIntoView")) return (options.section ?? -1) as T;
          return undefined as T;
        },
        async screenshot() {
          return new Uint8Array([0xff, 0xd8, 0xff]);
        },
        on() {},
        async close() {
          calls.push("page closed");
        },
      };
      return page;
    },
    async close() {
      closed = true;
    },
  };
  return { browser, calls, closed: () => closed };
}

describe("which addresses a browser may be pointed at", () => {
  it("takes a public https page, and every size by default", () => {
    expect(parseShootRequest({ url: "https://context.lc/@atlas/about" })).toEqual({
      url: "https://context.lc/@atlas/about",
      sizes: ["phone", "tablet", "desktop"],
    });
    expect(parseShootRequest({ url: "https://atlas.ctxlc.site/", sizes: ["phone", "phone", "watch"] })).toEqual({
      url: "https://atlas.ctxlc.site/",
      sizes: ["phone"],
    });
  });

  it("refuses anything that could reach a private network or carry a credential", () => {
    for (const url of [
      "http://context.lc/@atlas",
      "https://127.0.0.1/",
      "https://10.0.0.8/",
      "https://[::1]/",
      "https://localhost/",
      "https://metadata.internal/",
      "https://printer.local/",
      "https://intranet/",
      "https://user:pass@context.lc/",
      "https://context.lc:8443/",
      "file:///etc/passwd",
      "javascript:alert(1)",
    ]) {
      expect(parseShootRequest({ url }), url).toBeNull();
    }
    expect(parseShootRequest({ url: "https://context.lc/", sizes: ["watch"] })).toBeNull();
    expect(parseShootRequest(null)).toBeNull();
  });

  /*
    A TRAILING DOT IS THE SAME NAME, AND MUST NOT BE A DIFFERENT ANSWER.

    `localhost.` is `localhost` to every resolver, but to the rules above it is
    neither: `host === "localhost"` misses it, and the dot it carries satisfies
    the `includes(".")` test that otherwise refuses a single-label host. The
    same one character walks `.local`, `.internal` and `.localhost` past their
    `endsWith` checks.

    No private network is demonstrably reachable from this Worker, so this is
    the second lock rather than the first — which is the whole reason to keep
    it shut. A lock that only holds while the lock in front of it holds is not
    a second lock, and the comment on `publicHttpsUrl` promises "no local or
    internal name" without qualification.

    Every name here is one the list above already refuses undotted; the point
    is that a hostile list proves only the shapes it was written with.
  */
  it("refuses a local name however many dots trail it", () => {
    for (const host of ["localhost", "foo.localhost", "printer.local", "metadata.internal"]) {
      for (const suffix of ["", ".", "..", "..."]) {
        const url = `https://${host}${suffix}/`;
        expect(parseShootRequest({ url }), url).toBeNull();
        expect(publicHttpsUrl(url), url).toBeNull();
      }
    }
    // An ordinary public name keeps working, dot or no dot.
    expect(publicHttpsUrl("https://context.lc./")).not.toBeNull();
  });
});

describe("photographing a page", () => {
  it("measures each width as a visitor gets it, then photographs it full length", async () => {
    const fake = fakeBrowser({ pageHeight: 1500 });
    const result = await shoot(fake.browser, { url: "https://context.lc/@atlas", sizes: ["phone", "desktop"] });
    expect(result.failures).toEqual([]);
    expect(result.shots.map((shot) => [shot.size, shot.width, shot.height, shot.truncated])).toEqual([
      ["phone", SIZES.phone.width, 1500, false],
      ["desktop", SIZES.desktop.width, 1500, false],
    ]);
    expect(result.shots[0]!.measurements).toEqual(MEASURED);
    expect(result.shots[0]!.jpeg).toBe(btoa(String.fromCharCode(0xff, 0xd8, 0xff)));
    // Measured at the visitor's screen, then the screen grown to the content
    // (never the page restyled, which collapses the app), and every page closed.
    const own = fake.calls.filter((call) => /390x|front 0/.test(call));
    expect(own).toEqual(["viewport 390x844", "front 0", "viewport 390x1500"]);
    expect(fake.calls.filter((call) => call === "page closed")).toHaveLength(2);
    expect(fake.closed()).toBe(true);
  });

  it("cuts a very long page at the cap and says so", async () => {
    const fake = fakeBrowser({ pageHeight: MAX_SHOT_HEIGHT * 3 });
    const [shot] = (await shoot(fake.browser, { url: "https://context.lc/@atlas", sizes: ["phone"] })).shots;
    expect(shot).toMatchObject({ height: MAX_SHOT_HEIGHT, truncated: true, below: MAX_SHOT_HEIGHT * 2 });
  });

  it("starts the picture at a section, says what is below it, and names the headings when nothing says those words", async () => {
    const request = parseShootRequest({ url: "https://context.lc/@atlas", sizes: ["phone"], section: " Photos " })!;
    expect(request.section).toBe("Photos");
    const seen = fakeBrowser({ pageHeight: MAX_SHOT_HEIGHT * 3, section: 700 });
    expect((await shoot(seen.browser, request)).shots[0]).toMatchObject({ height: SECTION_SHOT_HEIGHT, truncated: true, below: 700 });
    expect((await shoot(fakeBrowser({ section: 0 }).browser, request)).shots[0]).toMatchObject({ truncated: false });
    const none = await shoot(fakeBrowser().browser, request);
    expect(none.failures).toEqual([{ size: "phone", reason: 'nothing on the page says "Photos". Its headings: h1 Welcome' }]);
    for (const section of ["", 4, "x".repeat(201)]) expect(parseShootRequest({ url: "https://context.lc/", section })).toBeNull();
    // The words go in as data: they can never end the script they are in.
    expect(() => new Function(`return ${sectionSource('a"); alert(1); ("').replace("})()", "})")}`)).not.toThrow();
  });

  it("a width that fails is reported, the others still come back, and the browser is closed", async () => {
    const fake = fakeBrowser({ failOn: 1 });
    const result = await shoot(fake.browser, { url: "https://context.lc/@atlas", sizes: ["phone", "tablet", "desktop"] });
    expect(result.shots.map((shot) => shot.size)).toEqual(["phone", "desktop"]);
    expect(result.failures).toEqual([{ size: "tablet", reason: "net::ERR_FAILED" }]);
    expect(fake.closed()).toBe(true);
  });

  it("loads every width at once, then photographs them one at a time with its own tab in front", async () => {
    let loading = 0;
    let most = 0;
    const loads = async () => {
      most = Math.max(most, ++loading);
      await new Promise((resolve) => setTimeout(resolve, 5));
      loading -= 1;
    };
    const fake = fakeBrowser({ loads });
    await shoot(fake.browser, { url: "https://context.lc/@atlas", sizes: ["phone", "tablet", "desktop"] });
    expect(most).toBe(3);
    const after = fake.calls.slice(fake.calls.indexOf("front 0")).filter((call) => /front|closed/.test(call));
    expect(after).toEqual(["front 0", "page closed", "front 1", "page closed", "front 2", "page closed"]);
  });

  it("a page still loading at the limit is photographed as it stands, and says so; one still blank fails", async () => {
    const drawn = await shoot(fakeBrowser({ slowOn: 0 }).browser, { url: "https://context.lc/@atlas", sizes: ["phone"] });
    expect(drawn.failures).toEqual([]);
    expect(drawn.shots[0]!.errors.join()).toContain("still loading after 10 seconds");
    const blank = await shoot(fakeBrowser({ slowOn: 0, blank: true }).browser, { url: "https://context.lc/@atlas", sizes: ["phone"] });
    expect(blank).toMatchObject({ shots: [], failures: [{ size: "phone", reason: "Navigation timeout of 10000 ms exceeded" }] });
  });

  it("the measuring script is a string, so the bundler cannot wrap it in helpers the page lacks", () => {
    expect(typeof MEASURE_SOURCE).toBe("string");
    expect(MEASURE_SOURCE).not.toMatch(/__name/);
    expect(() => new Function(`return ${MEASURE_SOURCE.replace("})()", "})")}`)).not.toThrow();
  });
});

describe("the entry module", () => {
  it("exports only its handler and its Durable Objects, which is all workerd accepts", () => {
    expect(Object.keys(entry).sort()).toEqual(["BrowserIdle", "BrowserUseLedger", "default"]);
    expect(typeof entry.default.fetch).toBe("function");
    // wrangler.jsonc binds these classes by name.
    expect(typeof entry.BrowserIdle.prototype.alarm).toBe("function");
    expect(typeof entry.BrowserUseLedger.prototype.record).toBe("function");
  });

  it("answers nothing but POST /shoot, and refuses a bad address before any browser opens", async () => {
    const env = { BROWSER: { fetch: () => Promise.reject(new Error("no browser in tests")) } } as never;
    expect((await entry.default.fetch(new Request("https://shots/"), env)).status).toBe(404);
    const bad = await entry.default.fetch(
      new Request("https://shots/shoot", { method: "POST", body: JSON.stringify({ url: "https://127.0.0.1/" }) }),
      env,
    );
    expect(bad.status).toBe(400);
  });

  it("logs a failed page read by its codes only, never the address", async () => {
    const env = { BROWSER: { fetch: () => Promise.reject(new Error("no browser in tests")) } } as never;
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await entry.default.fetch(
        new Request("https://shots/read", { method: "POST", body: JSON.stringify({ url: "https://slow.example.com/secret-path" }) }),
        env,
      );
      expect(response.status).toBe(503);
      const lines = logged.mock.calls.map(([line]) => String(line));
      const failed = lines.map((line) => JSON.parse(line)).find((line) => line.event === "site_shots_read_failed");
      expect(failed).toMatchObject({ stage: "launch", refused: true, browserUse: "not_configured" });
      expect(lines.join("\n")).not.toContain("slow.example.com");
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});

describe("a saved page that is not published", () => {
  const HTML = "<!doctype html><main>Saved</main>";

  it("takes the page and up to three parts, within bounds", () => {
    const ask = { url: "https://context.lc/@atlas", html: HTML, sizes: ["phone"], sections: ["", "Photos"] };
    expect(parseShootRequest(ask)).toEqual({ ...ask, url: "https://context.lc/@atlas" });
    expect(parseShootRequest({ ...ask, sections: ["a", "b", "c", "d"] })).toBeNull();
    expect(parseShootRequest({ ...ask, html: "" })).toBeNull();
    expect(parseShootRequest({ ...ask, url: "http://127.0.0.1/" })).toBeNull();
  });

  it("is drawn in place of what the address serves, and the tab can go nowhere else", async () => {
    const fake = fakeBrowser({ section: 40 });
    const done: string[] = [];
    const main = { url: () => "", evaluate: async () => undefined as never };
    const browser: BrowserLike = {
      ...fake.browser,
      async newPage() {
        const page = await fake.browser.newPage();
        let asked: (value: unknown) => void = () => undefined;
        const send = (name: string, navigation: boolean, frame: unknown) =>
          asked({
            isNavigationRequest: () => navigation,
            frame: () => frame,
            respond: async (answer: { body: string }) => void done.push(`${name}: ${answer.body}`),
            continue: async () => void done.push(`${name}: let go`),
            abort: async () => void done.push(`${name}: stopped`),
          });
        return {
          ...page,
          mainFrame: () => main,
          async setRequestInterception() {},
          on: (event, handler) => void (event === "request" && (asked = handler)),
          async goto() {
            send("page", true, main);
            send("font", false, main);
            send("embed", true, {});
            send("elsewhere", true, main);
          },
        };
      },
    };
    const result = await shoot(browser, { url: "https://context.lc/@atlas", sizes: ["phone"], html: HTML, sections: [""] });
    expect(result.shots.map((shot) => shot.section)).toEqual([""]);
    expect(result.drawn).toBe(true);
    expect(done).toEqual([`page: ${HTML}`, "font: let go", "embed: let go", "elsewhere: stopped"]);
  });

  it("photographs each part, and the top when the page does not show a heading", async () => {
    const found = await shoot(fakeBrowser({ section: 10 }).browser, { url: "https://context.lc/@atlas", sizes: ["phone"], sections: ["", "Photos"] });
    expect(found.shots.map((shot) => [shot.section, shot.height])).toEqual([["", 1500], ["Photos", SECTION_SHOT_HEIGHT]]);
    const missing = await shoot(fakeBrowser({ section: -1 }).browser, { url: "https://context.lc/@atlas", sizes: ["phone"], sections: ["Photos"] });
    expect(missing.failures).toEqual([]);
    expect(missing.shots.map((shot) => shot.missed)).toEqual([true]);
  });

  it("is never shown as the live page by a browser that cannot hold a request", async () => {
    const result = await shoot(fakeBrowser().browser, { url: "https://context.lc/@atlas", sizes: ["phone"], html: HTML });
    expect(result.shots).toEqual([]);
    expect(result.failures[0]!.reason).toContain("not published");
  });
});
