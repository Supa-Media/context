/**
 * Agent Mail's early start: which addresses carry it (`mailAhead.ts`), and what its script asks for in a page
 * (`apps/mobile/public/mail-ahead.js`, run after `note-reader.js` as the shell runs them).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { mailAheadAddress, withMailAhead } from "./mailAhead";

const PUBLIC = join(__dirname, "..", "..", "..", "apps", "mobile", "public");
const SHELL = readFileSync(join(PUBLIC, "index.html"), "utf8");
const SCRIPTS = ["note-reader.js", "mail-ahead.js"].map((name) => readFileSync(join(PUBLIC, name), "utf8"));
const CONVEX = "https://deployment.example.test";
const NS = "httpsdeploymentexampletest";

describe("the address", () => {
  const at = (path: string) => mailAheadAddress(new URL(`https://context.lc${path}`))?.slug ?? null;
  it("is Agent Mail's, whatever is open in it", () => {
    for (const path of ["/mail/harbor", "/mail/harbor/inbox/mail/a.md?thread=t_1", "/mail/@Harbor?view=team", "/console/harbor?mail=1", "/console/@harbor?mail=1&view=team"]) expect(at(path)).toBe("harbor");
  });
  it("is nothing else", () => {
    for (const path of ["/", "/mail", "/mail/", "/mail/a%2Fb", "/mail/..%2Fx", "/mailbox/harbor", "/console/harbor", "/console/harbor?mail=0", "/console/harbor/settings?mail=1"]) expect(at(path)).toBeNull();
  });
});

describe("the shell", () => {
  beforeEach(() => void vi.stubGlobal("fetch", vi.fn(() => new Response("not found", { status: 404 }))));
  afterEach(() => vi.unstubAllGlobals());
  const navigate = async (path: string, extra: Record<string, string> = {}) => {
    const env = { CONVEX_ORIGIN: "https://example-deployment.convex.site", ASSETS: { fetch: async () => new Response(SHELL, { headers: { "Content-Type": "text/html; charset=utf-8" } }) } as unknown as Fetcher, ...extra };
    const context = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    return (await worker.fetch(new Request(`https://context.lc${path}`, { headers: { "Sec-Fetch-Dest": "document", Accept: "text/html" } }), env, context)) as Response;
  };
  it("carries it at Agent Mail's address, before the app's own scripts, with the policy unchanged", async () => {
    const mail = await navigate("/console/harbor?mail=1");
    const html = await mail.text();
    expect(html).toContain('<div id="mail-ahead" data-convex-url="https://example-deployment.convex.cloud" data-mcp-endpoint="https://mcp.context.lc/mcp" data-slug="harbor" hidden></div>\n    <script src="/note-reader.js" defer></script>\n    <script src="/mail-ahead.js" defer></script>');
    expect(html.indexOf("mail-ahead")).toBeLessThan(html.indexOf('<div id="root">'));
    expect(html).not.toContain('id="note-reader"');
    expect(mail.headers.get("Content-Security-Policy")).toBe((await navigate("/console/harbor")).headers.get("Content-Security-Policy"));
  });
  it("carries nothing at another address, or with the reader off", async () => {
    expect(await (await navigate("/console/harbor")).text()).not.toContain("mail-ahead");
    expect(await (await navigate("/console/harbor?mail=1", { NOTE_READER: "off" })).text()).not.toContain("mail-ahead");
  });
  it("opens the connections to the two hosts it asks", async () => {
    const html = await (await navigate("/mail/harbor")).text();
    expect(html).toContain('<link rel="preconnect" href="https://example-deployment.convex.cloud" crossorigin>\n    <link rel="preconnect" href="https://mcp.context.lc" crossorigin>\n    <div id="mail-ahead"');
  });
  it("adds nothing where no control plane is known, and escapes what it adds", () => {
    expect(withMailAhead("<body></body>", { convexUrl: null, mcpEndpoint: "x" }, { slug: "harbor" })).toBeNull();
    expect(withMailAhead("<body></body>", { convexUrl: CONVEX, mcpEndpoint: '"><script>' }, { slug: "harbor" })).toContain('data-mcp-endpoint="&quot;&gt;&lt;script&gt;"');
  });
});

const jwt = (seconds: number) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds, sub: "u|session1234" })).toString("base64url")}.s`;
type Left = Record<"signedIn" | "workspaceId" | "grant" | "inbox" | "asks" | "threads", Promise<unknown>> & { instanceId: string };

/** Both scripts in a fake page, as `slug`'s mail. */
function run({ token = jwt(3600), slug = "harbor", refuse = "", refresh = null, copies = {}, chats }: { chats?: unknown[]; token?: string | null; slug?: string; refuse?: string; refresh?: string | null; copies?: Record<string, string> } = {}) {
  const kept = new Map<string, string>(Object.entries({ [`__convexAuthJWT_${NS}`]: token, [`__convexAuthRefreshToken_${NS}`]: refresh, ...copies }).filter((each): each is [string, string] => each[1] !== null));
  const fresh = { token: jwt(3600), refreshToken: "refresh-2" };
  const calls: { url: string; body: Record<string, unknown>; auth?: string }[] = [];
  const fetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body, auth: init.headers.authorization });
    if (refuse !== "" && body.path === refuse) return { status: 500, json: async () => null };
    const value = body.path === "functions/workspaces:listMyWorkspaces" ? [{ slug: "other", workspaceId: "w0" }, { slug: "harbor", workspaceId: "w1" }] : body.path === "auth:signIn" ? { tokens: fresh } : { accessToken: "grant", expiresAt: 1, scopes: [] };
    return { status: 200, json: async () => (body.path === undefined ? { ask: body.ask, ...(chats && body.ask === "chats" ? { chats } : {}) } : { status: "success", value }) };
  };
  const attributes: Record<string, string> = { "data-convex-url": CONVEX, "data-mcp-endpoint": "https://gateway.example.test/mcp", "data-slug": slug };
  const window: Record<string, unknown> = { location: { pathname: `/mail/${slug}` }, dispatchEvent: () => true };
  const document = { getElementById: (id: string) => (id === "mail-ahead" ? { getAttribute: (name: string) => attributes[name] ?? null } : null), documentElement: { setAttribute: () => {} } };
  const localStorage = { get length() { return kept.size; }, key: (index: number) => [...kept.keys()][index] ?? null, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  const navigator = { locks: { request: (_name: string, run: () => unknown) => Promise.resolve(run()) } };
  for (const source of SCRIPTS) {
    new Function("module", "window", "document", "localStorage", "navigator", "fetch", "setTimeout", "clearTimeout", "Event", "AbortController", "URL", "atob", source)(undefined, window, document, localStorage, navigator, fetch, setTimeout, clearTimeout, Event, AbortController, URL, atob);
  }
  return { calls, kept, fresh, left: window.__mailAhead as Left };
}

describe("the script", () => {
  it("asks for one token, as the console it hands on, and the two lists the page opens on", async () => {
    const { calls, left } = run();
    expect(await left.inbox).toEqual({ status: 200, body: { ask: "chats" } });
    expect(await left.asks).toEqual({ status: 200, body: { ask: "asks" } });
    expect(await left.workspaceId).toBe("w1");
    expect(calls.map((call) => call.body.path ?? call.body)).toEqual(["functions/workspaces:listMyWorkspaces", "functions/agentGrant:mintConsoleGrant", { ask: "chats", view: "inbox" }, { ask: "asks" }]);
    expect(calls[1]!.body.args).toEqual({ workspaceId: "w1", consoleInstanceId: left.instanceId });
    expect(calls.slice(2).every((call) => call.url === "https://gateway.example.test/files/mail" && call.auth === "Bearer grant")).toBe(true);
  });
  it("asks what the top eight chats open on, each once, in one read behind the list", async () => {
    const named = Array.from({ length: 10 }, (_, at) => ({ chat: `c${at}` }));
    const { calls, left } = run({ chats: [{ chat: null }, named[0], ...named] });
    const top = named.slice(0, 8).map((each) => each.chat);
    expect(await left.threads).toEqual({ chats: top, answer: { status: 200, body: { ask: "threads" } } });
    expect(calls.at(-1)!.body).toEqual({ ask: "threads", chats: top });
    const none = run({ chats: [] });
    expect([await none.left.threads, none.calls.filter((call) => call.body.ask === "threads")]).toEqual([null, []]);
  });
  it("asks for nothing without a sign-in, and for no token in a workspace that is not the person's", async () => {
    const out = run({ token: null });
    expect([await out.left.grant, await out.left.inbox, out.calls]).toEqual([null, null, []]);
    const stranger = run({ slug: "elsewhere" });
    expect([await stranger.left.grant, await stranger.left.asks]).toEqual([null, null]);
    expect(stranger.calls).toHaveLength(1);
  });
  it("takes the workspace's id from the app's copy on this device, by its name, and asks for the list without one", async () => {
    const copy = (id: string, slug: string) => ({ [`context.lc.offline\u001fv2\u001fcontext\u001f${id}\u001f`]: JSON.stringify({ value: { slug, workspaceId: id }, cachedAt: 1 }) });
    const known = run({ copies: { ...copy("w0", "other"), ...copy("w1", "harbor") } });
    expect(await known.left.inbox).toEqual({ status: 200, body: { ask: "chats" } });
    expect(known.calls[0]!.body.args).toEqual({ workspaceId: "w1", consoleInstanceId: known.left.instanceId });
    for (const copies of [copy("w0", "other"), { ...copy("w1", "harbor"), "context.lc.offline\u001fv2\u001fcontext\u001fw9\u001f": "{" }]) {
      const out = run({ copies });
      expect(await out.left.workspaceId).toBe("w1");
    }
    const signedOut = run({ token: null, copies: copy("w1", "harbor") });
    expect([await signedOut.left.grant, signedOut.calls]).toEqual([null, []]);
  });
  it("renews a sign-in that has run out, once, and leaves the new one for the app", async () => {
    const { calls, left, kept, fresh } = run({ token: jwt(-60), refresh: "refresh-1" });
    expect(await left.inbox).toEqual({ status: 200, body: { ask: "chats" } });
    expect(await left.signedIn).toBe(fresh.token);
    expect([...kept.values()]).toEqual([fresh.token, "refresh-2"]);
    expect(calls.filter((call) => call.body.path === "auth:signIn")).toHaveLength(1);
  });
  it("answers null for whatever fails, never throws", async () => {
    for (const refuse of ["functions/workspaces:listMyWorkspaces", "functions/agentGrant:mintConsoleGrant"]) {
      const { left } = run({ refuse });
      expect([await left.grant, await left.inbox, await left.asks]).toEqual([null, null, null]);
    }
  });
});
