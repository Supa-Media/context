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

/** Runs the reader in a fake page and resolves once it has given up or shown the note. */
async function runReader(options: {
  stored: Record<string, string>;
  locks?: boolean;
  /** What `auth:signIn` answers; `undefined` refuses. */
  renewed?: { token: string; refreshToken: string };
  /** Something the app writes while the reader waits for the lock. */
  appWritesFirst?: Record<string, string>;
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
    // Everything after the sign-in is refused: these tests stop at the sign-in.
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
    get parentNode() {
      return { removeChild: () => resolveDone() };
    },
    isConnected: true,
  };
  const drawn: string[] = [];
  const window: Record<string, unknown> = {
    dispatchEvent: () => true,
    __noteReaderText: {},
    __noteReaderPage: { drawFrame: () => drawn.push("bars"), setRole: () => drawn.push("role"), drawNote: () => drawn.push("note") },
  };
  const document = { getElementById: () => el, documentElement: { setAttribute: () => {} } };
  class FakeEvent {}
  new Function(
    "module", "window", "document", "localStorage", "navigator", "fetch", "setTimeout", "clearTimeout", "Event", "AbortController", "URL", "atob",
    SOURCE,
  )(undefined, window, document, localStorage, navigator, fetch, (fn: () => void, ms: number) => (ms > 7000 ? 0 : setTimeout(fn, ms)), () => {}, FakeEvent, AbortController, URL, atob);
  await finished;
  return { storage, calls, drawn, writesBeforeRelease, outcome: window.__noteReaderOutcome as { outcome: string; renewed: boolean } };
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
    expect(run.drawn).toEqual(["bars"]);
    const stranger = await runReader({ stored: {} });
    expect(stranger.drawn).toEqual([]);
    expect(stranger.outcome.outcome).toBe("no-sign-in");
  });
});
