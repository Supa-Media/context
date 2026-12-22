/**
 * The note reader's sign-in renewal (`signedIn` in `apps/mobile/public/note-reader.js`), run in a fake page.
 *
 * The reader may spend the stored refresh token only inside the browser lock `@convex-dev/auth` takes around its
 * own renewal, only when the stored JWT is not good, and it writes both new tokens back before the lock is let go.
 * Anything else must leave storage exactly as it was: the app then signs in as it always did, and nobody is ever
 * signed out by the reader.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(__dirname, "..", "..", "..", "apps", "mobile", "public", "note-reader.js"), "utf8");
const CONVEX = "https://deployment.example.test";
const NS = "httpsdeploymentexampletest";
const JWT_KEY = `__convexAuthJWT_${NS}`;
const REFRESH_KEY = `__convexAuthRefreshToken_${NS}`;

function jwt(expiresInSeconds: number): string {
  const body = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expiresInSeconds })).toString("base64url");
  return `h.${body}.s`;
}

interface Call {
  url: string;
  body: { path?: string; args?: Record<string, unknown> };
  auth: string | undefined;
}

class FakeEvent {
  constructor(readonly type: string) {}
}

/** Runs the reader in a fake page and resolves once it has given up or shown the note. */
async function runReader(options: {
  stored: Record<string, string>;
  locks?: boolean;
  /** What `auth:signIn` answers; `undefined` refuses. */
  renewed?: { token: string; refreshToken: string };
  /** Something the app writes while the reader waits for the lock. */
  appWritesFirst?: Record<string, string>;
  /** The control plane and the gateway answer, so the reader gets as far as showing the note. */
  answers?: boolean;
  /** How many looks at the page find no app yet. */
  looksBeforeApp?: number; loadingLooks?: number;
  /** The app sends the person to another page after the first look. */
  appLeaves?: boolean;
  /** Wait for the overlay to go, with the reader's long waits cut short, not only for the note to show. */
  untilGone?: boolean;
}) {
  const storage = new Map(Object.entries(options.stored));
  const calls: Call[] = [];
  const writesBeforeRelease: string[] = [];
  let lockHeld = false;
  const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (lockHeld) writesBeforeRelease.push(key);
      storage.set(key, value);
    },
  };
  const navigator =
    options.locks === false
      ? {}
      : {
          locks: {
            request: async (name: string, callback: () => Promise<unknown>) => {
              expect(name).toBe("__convexAuthRefreshToken");
              for (const [key, value] of Object.entries(options.appWritesFirst ?? {})) storage.set(key, value);
              lockHeld = true;
              try {
                return await callback();
              } finally {
                lockHeld = false;
              }
            },
          },
        };
  const fetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, auth: init.headers.authorization });
    const reply = (value: unknown) => ({ status: 200, json: async () => ({ status: "success", value }) });
    if (body.path === "auth:signIn") return options.renewed ? reply({ tokens: options.renewed }) : reply({ tokens: null });
    if (options.answers) {
      if (body.path === "functions/workspaces:listMyWorkspaces") return reply([{ slug: "alpha", workspaceId: "w1", role: "owner" }]);
      if (body.path === "functions/agentGrant:mintConsoleGrant") return reply({ accessToken: "grant", expiresAt: 1, scopes: [] });
      const read = { kind: "file", path: "inbox/about.md", text: "# About", etag: "e", visibility: "private", inherited: "private" };
      return { status: 200, json: async () => ({ ...read, exception: false, readOnly: false, encrypted: false }) };
    }
    // Otherwise everything after the sign-in is refused: most of these tests stop at the sign-in.
    return { status: 500, json: async () => null };
  };
  const attributes: Record<string, string> = {
    "data-convex-url": CONVEX,
    "data-mcp-endpoint": "https://gateway.example.test/mcp",
    "data-slug": "alpha",
    "data-path": "inbox/about.md",
  };
  let resolveDone: () => void;
  const finished = new Promise<void>((resolve) => (resolveDone = resolve));
  const el = {
    getAttribute: (name: string) => attributes[name] ?? null,
    setAttribute: () => {},
    get parentNode() {
      return {
        removeChild: () => {
          drawn.push("gone");
          resolveDone();
        },
      };
    },
    isConnected: true,
  };
  const drawn: string[] = [];
  const location = { pathname: "/console/alpha/inbox/about.md" };
  const window: Record<string, unknown> = {
    location,
    dispatchEvent: (event: FakeEvent) => {
      if (event.type === "note-reader:ready" && !options.untilGone) resolveDone();
      return true;
    },
    __noteReaderText: {},
    __noteReaderPage: { drawFrame: () => drawn.push("bars"), setRole: () => drawn.push("role"), drawNote: () => drawn.push("note") },
  };
  let looks = 0;
  let loadings = 0;
  const querySelector = (selector: string) => {
    if (selector.includes("note-loading")) {
      loadings += 1;
      return loadings <= (options.loadingLooks ?? 0) ? {} : null;
    }
    looks += 1;
    drawn.push("look");
    if (options.appLeaves) location.pathname = "/sign-in";
    return looks > (options.looksBeforeApp ?? 0) ? {} : null;
  };
  const document = { getElementById: () => el, querySelector, documentElement: { setAttribute: () => {} } };
  new Function(
    "module", "window", "document", "localStorage", "navigator", "fetch", "setTimeout", "clearTimeout", "Event", "AbortController", "URL", "atob",
    SOURCE,
  )(undefined, window, document, localStorage, navigator, fetch, (fn: () => void, ms: number) => (ms === 20000 && options.untilGone ? setTimeout(fn, 0) : ms > 7000 ? 0 : setTimeout(fn, ms === 50 ? 0 : ms)), () => {}, FakeEvent, AbortController, URL, atob);
  await finished;
  return { storage, calls, drawn, writesBeforeRelease, handed: window.__noteReader as { consoleInstanceId?: string } | undefined, outcome: window.__noteReaderOutcome as { outcome: string; renewed: boolean } };
}

const signIns = (calls: Call[]) => calls.filter((call) => call.body.path === "auth:signIn");

describe("the reader renews an expired sign-in only safely", () => {
  it("renews with the stored refresh token, unauthenticated, and writes both tokens before letting the lock go", async () => {
    const fresh = jwt(3600);
    const run = await runReader({ stored: { [JWT_KEY]: jwt(-60), [REFRESH_KEY]: "old-refresh" }, renewed: { token: fresh, refreshToken: "new-refresh" } });
    expect(signIns(run.calls)).toEqual([{ url: `${CONVEX}/api/action`, body: { path: "auth:signIn", args: { refreshToken: "old-refresh" }, format: "json" }, auth: undefined }]);
    expect(run.storage.get(JWT_KEY)).toBe(fresh);
    expect(run.storage.get(REFRESH_KEY)).toBe("new-refresh");
    expect(run.writesBeforeRelease).toEqual([JWT_KEY, REFRESH_KEY]);
    expect(run.outcome.renewed).toBe(true);
  });

  it("with a good JWT stored, spends nothing", async () => {
    const good = jwt(3600);
    const run = await runReader({ stored: { [JWT_KEY]: good, [REFRESH_KEY]: "r" } });
    expect(signIns(run.calls)).toEqual([]);
    expect(run.storage.get(REFRESH_KEY)).toBe("r");
  });

  it("when the app renewed while the reader waited for the lock, uses the app's JWT and spends nothing", async () => {
    const appJwt = jwt(3600);
    const run = await runReader({
      stored: { [JWT_KEY]: jwt(-60), [REFRESH_KEY]: "old-refresh" },
      appWritesFirst: { [JWT_KEY]: appJwt, [REFRESH_KEY]: "app-refresh" },
    });
    expect(signIns(run.calls)).toEqual([]);
    expect(run.storage.get(JWT_KEY)).toBe(appJwt);
    expect(run.storage.get(REFRESH_KEY)).toBe("app-refresh");
  });

  it("without a browser lock to share with the app, never renews", async () => {
    const run = await runReader({ stored: { [JWT_KEY]: jwt(-60), [REFRESH_KEY]: "r" }, locks: false });
    expect(run.calls).toEqual([]);
    expect(run.storage.get(REFRESH_KEY)).toBe("r");
    expect(run.outcome.outcome).toBe("no-sign-in");
  });

  it("a refusal writes nothing and leaves the session to the app", async () => {
    const expired = jwt(-60);
    const run = await runReader({ stored: { [JWT_KEY]: expired, [REFRESH_KEY]: "r" } });
    expect(signIns(run.calls)).toHaveLength(1);
    expect(run.storage.get(JWT_KEY)).toBe(expired);
    expect(run.storage.get(REFRESH_KEY)).toBe("r");
    expect(run.outcome.outcome).toBe("no-sign-in");
  });

  it("with no refresh token stored, asks nobody", async () => {
    const run = await runReader({ stored: { [JWT_KEY]: jwt(-60) } });
    expect(run.calls).toEqual([]);
    expect(run.outcome.outcome).toBe("no-sign-in");
  });

  it("draws the bars before it asks for anything, and only for somebody with a session here", async () => {
    const run = await runReader({ stored: { [JWT_KEY]: jwt(-60), [REFRESH_KEY]: "r" } });
    expect(run.drawn).toEqual(["bars", "gone"]);
    const stranger = await runReader({ stored: {} });
    expect(stranger.drawn).toEqual(["gone"]);
    expect(stranger.outcome.outcome).toBe("no-sign-in");
  });
});

describe("the reader beside the app", () => {
  const stored = { [JWT_KEY]: jwt(3600) };

  it("mints for a console of its own, and hands that console over with the grant", async () => {
    const mints: unknown[] = [];
    for (let i = 0; i < 2; i += 1) {
      const run = await runReader({ stored, answers: true });
      const mint = run.calls.find((call) => call.body.path === "functions/agentGrant:mintConsoleGrant");
      expect(mint?.body.args).toEqual({ workspaceId: "w1", consoleInstanceId: expect.stringMatching(/^[a-zA-Z0-9-]{8,64}$/) });
      expect(run.handed?.consoleInstanceId).toBe(mint?.body.args?.consoleInstanceId);
      mints.push(mint?.body.args?.consoleInstanceId);
    }
    expect(mints[0]).not.toBe(mints[1]);
  });

  it("giving up keeps its bars until the app's are there", async () => {
    const run = await runReader({ stored, looksBeforeApp: 2 });
    expect(run.outcome.outcome).toBe("failed");
    // Two looks with no app, then 0.8 seconds of the app's bars with nothing loading under them.
    expect(run.drawn).toEqual(["bars", ...Array(2 + 16).fill("look"), "gone"]);
  });

  it("the bars stay over the app's loading lines, and for no more than six seconds", async () => {
    const run = await runReader({ stored, loadingLooks: 40 });
    expect(run.drawn).toEqual(["bars", ...Array(40 + 16).fill("look"), "gone"]);
    const stuck = await runReader({ stored, loadingLooks: 1000 });
    expect(stuck.drawn).toEqual(["bars", ...Array(120).fill("look"), "gone"]);
  });

  it("a shown note on a very slow load stays until the app's bars are there", async () => {
    const run = await runReader({ stored, answers: true, looksBeforeApp: 2, untilGone: true });
    expect(run.outcome.outcome).toBe("shown");
    expect(run.drawn).toEqual(["bars", "role", "note", ...Array(2 + 16).fill("look"), "gone"]);
  });

  it("the app going to another page ends the wait", async () => {
    const run = await runReader({ stored, looksBeforeApp: 1000, appLeaves: true });
    expect(run.drawn).toEqual(["bars", "look", "gone"]);
  });

  it("with nobody signed in, goes at once so the sign-in page is not covered", async () => {
    const run = await runReader({ stored: { [REFRESH_KEY]: "r" }, looksBeforeApp: 1000 });
    expect(run.drawn).toEqual(["bars", "gone"]);
  });
});
