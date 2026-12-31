/**
 * The hands `mail-story.mjs` works with on a preview: a signed-in browser on Agent Mail, and an AI connection of the
 * same person's, bound to one of their made-up bots. Both go through the doors a person and a bot use.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gatewayLister, gatewayMover, gatewayNoteReader, gatewaySharer } from "../../../scripts/gateway-read-note.mjs";
import { sessionOf } from "./mail-shape-seed.mjs";

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** A part of the product the preview does not have yet. */
export class NotBuilt extends Error {}
const PHONE = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true };
const COMPUTER = { viewport: { width: 1480, height: 1010 } };
/** Browser headers a replayed read must not repeat. */
const NOT_OURS = /^(sec-|:)|^(content-length|host|accept-encoding|connection|origin|referer)$/;

/** Ask again until `read` answers something, or answer null after `ms`. A read that was still failing then says why. */
export async function until(read, ms = 15_000, every = 400) {
  const end = Date.now() + ms;
  for (;;) {
    let failed = null;
    const got = await read().catch((error) => {
      failed = error;
      return null;
    });
    if (got) return got;
    if (Date.now() > end) {
      if (failed !== null) throw failed;
      return null;
    }
    await wait(every);
  }
}

/** A persona from its storage state: its account's own calls to the control plane, in the workspace `slug`. */
export async function persona(file, slug) {
  const state = JSON.parse(readFileSync(file, "utf8"));
  const session = sessionOf(state);
  const [{ ConvexHttpClient }, { makeFunctionReference: ref }] = await Promise.all([import("convex/browser"), import("convex/server")]);
  const client = new ConvexHttpClient(session.convexUrl, { logger: false });
  client.setAuth(session.token);
  const all = await client.query(ref("functions/workspaces:listMyWorkspaces"), {});
  const workspace = all.find((each) => each.slug === slug);
  if (workspace === undefined) throw new Error(`That persona is not in ${slug}.`);
  // Read as the app reads, through the preview's own gateway beside its router.
  const gateway = session.origin.replace("//context-router-", "//context-mcp-");
  const readNote = gatewayNoteReader(gateway);
  const sharer = gatewaySharer(gateway);
  const held = (path) => ({ workspaceId: workspace.workspaceId, path, kind: "file", base: "private" });
  const files = (name, args) => client.action(ref(`functions/files:${name}`), { workspaceId: workspace.workspaceId, ...args });
  return {
    state,
    account: session.account,
    origin: session.origin,
    workspaceId: workspace.workspaceId,
    /** The name of the person's own workspace. */
    own: all.find((each) => each.kind === "personal" && each.role === "owner")?.slug ?? null,
    /** Says yes to an AI client's request, for this workspace or their own personal one. */
    approve: (requestId, personal = false) =>
      client.action(ref("functions/authorizations:approveAuthorization"), { requestId, workspaceId: personal ? all.find((each) => each.kind === "personal" && each.role === "owner").workspaceId : workspace.workspaceId }),
    root: async () => gatewayLister(gateway).folder(client, { workspaceId: workspace.workspaceId, path: "" }),
    read: (path) => readNote(client, { workspaceId: workspace.workspaceId, path }),
    write: (path, text, expectedEtag) => files("writeNote", { path, text, ...(expectedEtag === undefined ? {} : { expectedEtag }) }),
    move: (from, to) => gatewayMover(gateway).move(client, { workspaceId: workspace.workspaceId, from, to }),
    /** Holds a note back from the team and lets one person read it. */
    readOnlyFor: (path, userId) => sharer.list(client, { ...held(path), grantees: [{ userId, role: "view" }] }),
    hide: (path) => sharer.list(client, { ...held(path), grantees: [] }),
    share: (path) => sharer.tier(client, { workspaceId: workspace.workspaceId, path, kind: "folder", visibility: "team" }),
  };
}

/** A note written whole, over whatever is there. */
export async function put(who, path, text) {
  const had = await who.read(path).catch(() => null);
  return who.write(path, text, had?.etag).catch((error) => {
    if (!/Server Error/.test(String(error?.message))) throw error;
    // Said, never hidden: a write that only takes the second time is still a finding.
    console.log(`NOTE a write to ${path.split("/").pop()} failed and was sent once more: ${String(error.message).replace(/\s+/g, " ").slice(0, 200)}`);
    return who.write(path, text, had?.etag);
  });
}

/**
 * How long a press takes to show, counted in the page from the press itself: a test's click first waits for the row to
 * hold still, which a person doesn't do. `shows` is a selector that comes, or with `gone` one that leaves.
 * `kept` is words the page sends the server: it answers `{ shown, server }`, both in milliseconds.
 */
export async function pressTime(page, press, { shows, gone = false, kept = null }) {
  await page.evaluate(({ shows, gone }) => {
    window.storyPress = new Promise((done) => {
      const pressed = (event) => {
        if (event.type === "keydown" && event.key !== "Enter") return;
        for (const kind of ["pointerdown", "keydown"]) removeEventListener(kind, pressed, true);
        const look = () => ((document.querySelector(shows) === null) === gone ? done({ at: performance.timeOrigin + event.timeStamp, ms: performance.now() - event.timeStamp }) : requestAnimationFrame(look));
        requestAnimationFrame(look);
      };
      for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, pressed, true);
    });
  }, { shows, gone });
  const answered = kept === null ? null : page.waitForResponse((answer) => new URL(answer.url()).pathname.endsWith("/files/mail") && (answer.request().postData() ?? "").includes(kept), { timeout: 15_000 }).then(() => Date.now(), () => null);
  await press();
  const seen = await Promise.race([page.evaluate(() => window.storyPress), wait(15_000)]);
  if (seen === undefined) throw new Error("15 seconds after the press it had not shown.");
  const at = await answered;
  if (kept !== null && at === null) throw new Error("The server never answered what was sent.");
  return { shown: Math.round(seen.ms), server: at === null ? null : Math.round(at - seen.at) };
}

/** Agent Mail in a browser as `who`: its page, what it read, and the page's own requests asked again. */
export async function openMail(who, slug, { phone = false, dark = false, empty = false } = {}) {
  const { chromium } = createRequire(new URL("../../../apps/mobile/package.json", import.meta.url))("@playwright/test");
  // A container that keeps its own Chromium names it here.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const context = await browser.newContext({ storageState: who.state, colorScheme: dark ? "dark" : "light", ...(phone ? PHONE : COMPUTER) });
  const page = await context.newPage();
  const seen = { request: null, tokens: 0, failed: [] };
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/files/mail")) seen.request = { url: request.url(), headers: Object.fromEntries(Object.entries(request.headers()).filter(([name]) => !NOT_OURS.test(name))) };
  });
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.endsWith("/files/mail") && response.status() !== 200) seen.failed.push(response.status());
  });
  // Early in a load the page asks for its token by a plain request, later over its socket.
  page.on("request", (request) => new URL(request.url()).pathname === "/api/action" && (request.postData() ?? "").includes("mintConsoleGrant") && (seen.tokens += 1));
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => String(payload).includes("mintConsoleGrant") && (seen.tokens += 1)));
  const id = (testID) => page.getByTestId(testID).first();
  const start = Date.now();
  await page.goto(`${who.origin}/console/${slug}?mail=1`, { waitUntil: "domcontentloaded" });
  // The Asks key is there once the first list is.
  await id("agent-mail-asks").waitFor({ timeout: 45_000 });
  // `empty`: a workspace that may have no mail at all.
  if (!empty) await page.locator('[data-testid^="agent-mail-chat-"]').first().waitFor({ timeout: 45_000 });
  const firstList = Date.now() - start;
  if (!(await until(async () => seen.request, 20_000))) throw new Error("The page never read its mail.");
  const ask = async (body) => {
    const response = await fetch(seen.request.url, { method: "POST", headers: seen.request.headers, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json().catch(() => ({}))) };
  };
  const paged = async (body, keys) => {
    const all = Object.fromEntries(keys.map((key) => [key, []]));
    let next;
    let first;
    do {
      const got = await ask({ ...body, ...(next ? { next } : {}) });
      if (got.status !== 200) throw new Error(`Agent Mail answered ${got.status} to ${JSON.stringify(body)}.`);
      for (const key of keys) all[key].push(...(got[key] ?? []));
      first ??= got;
      next = got.next;
    } while (next);
    return { ...all, first };
  };
  // A phone shows one pane at a time and the Asks key is on the first, so whatever is open is stepped back out of.
  const toKey = async () => {
    const key = id("agent-mail-asks");
    const back = page.getByRole("button", { name: /^Back to (?!notes)/ }).first();
    for (let step = 0; phone && step < 4; step += 1) {
      await key.or(back).first().waitFor({ timeout: 20_000 });
      if (await key.isVisible()) return;
      await back.click();
    }
  };
  return {
    browser, context, page, seen, id, ask, firstList,
    gateway: seen.request.url.replace(/\/files\/mail$/, ""),
    asks: () => paged({ ask: "asks" }, ["you", "directs", "team"]),
    chats: (view = "inbox") => paged({ ask: "chats", view }, ["chats"]),
    threads: (chat) => paged({ ask: "threads", chat }, ["threads"]),
    row: (one) => page.getByTestId(`agent-mail-ask-${one.ask}`),
    said: () => id("agent-mail-ask-said").innerText({ timeout: 8_000 }).catch(() => null),
    toKey,
    toAsks: async () => {
      await toKey();
      await id("agent-mail-asks").click();
      await page.locator('[data-testid^="agent-mail-ask-"]').first().waitFor({ timeout: 20_000 });
    },
    close: () => browser.close(),
  };
}

const secret = (bytes) => bytes.toString("base64url");
const answerOf = async (response) => {
  const text = await response.text();
  const body = text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data:"))?.slice(5);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${new URL(response.url).pathname} answered ${response.status}, not JSON.`);
  }
};

/** An AI connection of `who`'s own, granted as an AI client's is, and bound to `bot` where one is named. */
export async function connect(who, gateway, slug, { name, bot = null, personal = false }) {
  const redirect = "http://127.0.0.1:8765/callback";
  const at = (path, init) => fetch(`${gateway}${path}`, { redirect: "manual", ...init });
  const { client_id } = await answerOf(await at("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) }));
  const verifier = secret(randomBytes(32));
  const asked = await at(`/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: redirect, code_challenge: secret(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", scope: "context:read context:write context:private", state: "story" })}`);
  const requestId = new URL(asked.headers.get("location") ?? "", gateway).searchParams.get("request_id");
  const { redirectTo } = await who.approve(requestId, personal);
  const code = new URL(redirectTo).searchParams.get("code");
  const { access_token: token } = await answerOf(await at("/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id, code_verifier: verifier }) }));
  let id = 0;
  const rpc = async (method, params) =>
    answerOf(await at("/mcp", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: (id += 1), method, params }) }));
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name, version: "1" } });
  const call = async (tool, args) => {
    const { result, error } = await rpc("tools/call", { name: tool, arguments: { context: `@${slug}`, ...args } });
    if (error) return { ok: false, text: error.message };
    const text = (result.content ?? []).map((part) => part.text ?? "").join("\n");
    return { ok: result.isError !== true, text };
  };
  const manage = (action, args) => call("manage", { action, args });
  if (bot !== null) {
    const bound = await manage("area", { bind_bot: bot });
    if (!bound.ok) throw new Error(`${bot} could not be bound: ${bound.text.slice(0, 200)}`);
  }
  return { name, bot, call, manage, mail: (path, mail) => call("write", { action: "mail", path, args: mail }) };
}
