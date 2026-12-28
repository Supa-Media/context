import { describe, expect, it } from "vitest";
import {
  appPath,
  appShot,
  mayNavigate,
  parseAppShotRequest,
  passScript,
  type AppShotBrowser,
  type AppShotClock,
  type AppShotPage,
  type AppShotRequestHandle,
} from "./appShot";

const PASS = "a".repeat(64);
const ORIGIN = "https://app.example.com";

function fakeClock(): AppShotClock {
  let t = 0;
  return { now: () => t, sleep: async (ms) => void (t += ms) };
}

function fakeBrowser(options: { state?: string; busy?: boolean; navigations?: string[] } = {}) {
  const calls: string[] = [];
  const outcomes: Record<string, "continued" | "aborted"> = {};
  const handlers: Record<string, (request: AppShotRequestHandle) => void> = {};
  const main = {};
  const page: AppShotPage = {
    async setViewport(viewport) {
      calls.push(`viewport ${viewport.width}x${viewport.height}${viewport.isMobile ? " phone" : ""}`);
    },
    async evaluateOnNewDocument(source) {
      calls.push(`script ${source}`);
    },
    async setRequestInterception(on) {
      calls.push(`intercept ${on}`);
    },
    on(event, handler) {
      handlers[event] = handler;
    },
    mainFrame: () => main,
    async goto(url) {
      calls.push(`goto ${url}`);
      for (const address of options.navigations ?? []) {
        const request = {
          url: () => address,
          isNavigationRequest: () => true,
          frame: () => main,
          continue: () => void (outcomes[address] = "continued"),
          abort: () => void (outcomes[address] = "aborted"),
        };
        handlers.request?.(request);
        if (outcomes[address] === "continued") handlers.requestfinished?.(request);
      }
    },
    async evaluate<T>(source: string) {
      if (source.includes("signOut")) calls.push("signed out");
      if (source.includes("__contextRender.state")) return (options.state ?? "shown") as T;
      if (source.includes("progressbar")) return (options.busy ?? false) as T;
      return true as T;
    },
    async screenshot() {
      calls.push("screenshot");
      return "UE5H";
    },
    async close() {
      calls.push("page closed");
    },
  };
  const browser: AppShotBrowser = {
    async newPage() {
      return page;
    },
    async close() {
      calls.push("browser closed");
    },
  };
  return { browser, calls, outcomes };
}

describe("parseAppShotRequest", () => {
  it("defaults to 1440 wide, and 390 is drawn at a phone's height", () => {
    expect(parseAppShotRequest({ origin: ORIGIN, pass: PASS, to: "/console/@ada?map=1" })).toMatchObject({ width: 1440, height: 900 });
    expect(parseAppShotRequest({ origin: ORIGIN, pass: PASS, to: "/console/@ada", width: 390 })).toMatchObject({ width: 390, height: 844 });
  });

  it("refuses anything but an https origin, a well-formed pass and a console path", () => {
    const base = { origin: ORIGIN, pass: PASS, to: "/console/@ada" };
    expect(parseAppShotRequest({ ...base, origin: "http://app.example.com" })).toBeNull();
    expect(parseAppShotRequest({ ...base, origin: "https://app.example.com/x" })).toBeNull();
    expect(parseAppShotRequest({ ...base, origin: "https://user:pw@app.example.com" })).toBeNull();
    expect(parseAppShotRequest({ ...base, pass: "short" })).toBeNull();
    expect(parseAppShotRequest({ ...base, width: 100 })).toBeNull();
    expect(parseAppShotRequest({ ...base, height: 9_000 })).toBeNull();
  });

  it("an app path cannot leave the app", () => {
    expect(appPath("/console/@ada?note=a.md")).toBe("/console/@ada?note=a.md");
    expect(appPath("/mail/ada")).toBe("/mail/ada");
    expect(appPath("/org/ada?view=office")).toBe("/org/ada?view=office");
    for (const bad of ["//evil.example/console/", "https://evil.example/console/", "/signin", "/mailer/x", "/mail/\\evil", "/organic/x", "/org/\\evil", "/console/\\evil", "/console/\nx", "/\\evil.example"]) {
      expect(appPath(bad)).toBeNull();
    }
  });
});

describe("the pass", () => {
  it("is handed only to the app's own top page", () => {
    const script = passScript(ORIGIN, PASS, "/console/@ada");
    expect(script).toContain(`location.origin !== "${ORIGIN}"`);
    expect(script).toContain("window.top !== window");
  });

  it("the page may not be navigated anywhere but the app", () => {
    expect(mayNavigate(`${ORIGIN}/console/@ada`, ORIGIN)).toBe(true);
    expect(mayNavigate("https://evil.example/", ORIGIN)).toBe(false);
    expect(mayNavigate("javascript:alert(1)", ORIGIN)).toBe(false);
  });
});

describe("appShot", () => {
  it("opens the app's sign-in page with the pass in a script, takes the picture, signs out and closes", async () => {
    const { browser, calls, outcomes } = fakeBrowser({ navigations: [`${ORIGIN}/render`, "https://evil.example/"] });
    const request = parseAppShotRequest({ origin: ORIGIN, pass: PASS, to: "/console/@ada?map=1" })!;
    const result = await appShot(browser, request, fakeClock());
    expect(result).toEqual({ png: "UE5H", width: 1440, height: 900, settled: true });
    expect(calls.find((call) => call.startsWith("goto"))).toBe(`goto ${ORIGIN}/render`);
    // Never in an address.
    expect(calls.filter((call) => call.startsWith("goto")).join(" ")).not.toContain(PASS);
    expect(outcomes).toEqual({ [`${ORIGIN}/render`]: "continued", "https://evil.example/": "aborted" });
    expect(calls.slice(-4)).toEqual(["screenshot", "signed out", "page closed", "browser closed"]);
  });

  it("draws 390 as a phone", async () => {
    const { browser, calls } = fakeBrowser();
    await appShot(browser, parseAppShotRequest({ origin: ORIGIN, pass: PASS, to: "/console/@ada", width: 390 })!, fakeClock());
    expect(calls).toContain("viewport 390x844 phone");
  });

  it("a refused pass is an error and no picture", async () => {
    const { browser, calls } = fakeBrowser({ state: "refused" });
    const result = await appShot(browser, parseAppShotRequest({ origin: ORIGIN, pass: PASS, to: "/console/@ada" })!, fakeClock());
    expect(result).toEqual({ error: "the app refused the sign-in pass" });
    expect(calls).not.toContain("screenshot");
    expect(calls).toContain("browser closed");
  });

  it("a page that never stops spinning is still photographed, marked unsettled", async () => {
    const { browser } = fakeBrowser({ busy: true });
    const result = await appShot(browser, parseAppShotRequest({ origin: ORIGIN, pass: PASS, to: "/console/@ada" })!, fakeClock());
    expect(result).toMatchObject({ settled: false });
  });
});
