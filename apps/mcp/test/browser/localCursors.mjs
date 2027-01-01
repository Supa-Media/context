/**
 * Two accounts on phones, in one note kept on somebody's computer, through the real app page, gateway and room.
 *
 * Not part of CI. Export the app with its fixtures first, as `artifacts/collaboration/README.md` says, then:
 *   WS_MODULE=<a folder of the `ws` package> node --experimental-strip-types apps/mcp/test/browser/localCursors.mjs
 * `--verbose` prints every request and frame; `SHOTS=<folder>` keeps a picture of each phone.
 */
import "../stubSessions.mjs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { chromium, devices, webkit } from "playwright";
import { localWorld, PEOPLE } from "../localWorld.mjs";
import { fakeRoomRuntime } from "../presence/fixtures.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { WebSocketServer } = require(process.env.WS_MODULE ?? "ws");
const PAGES = "http://127.0.0.1:8798";
const HOME = "ws_local_verify";
const TOKEN = (who) => `cat_${who}_${"0".repeat(32)}`;
const verbose = process.argv.includes("--verbose");

// Node has neither a 101 answer nor a pair of joined sockets; these are the two the room needs.
const PlainResponse = globalThis.Response;
globalThis.Response = class extends PlainResponse {
  constructor(body, init = {}) {
    super(body, init.status === 101 ? { ...init, status: 200 } : init);
    if (init.status === 101) Object.defineProperties(this, { status: { value: 101 }, webSocket: { value: init.webSocket } });
  }
};
globalThis.WebSocketPair = class {
  constructor() {
    const client = { early: [], real: null };
    let attachment = null;
    const server = {
      client,
      get readyState() { return client.real?.readyState ?? 1; },
      send(text) { if (client.real) client.real.send(text); else client.early.push(text); },
      close(code, reason) { client.real?.close(code, reason); },
      serializeAttachment(value) { attachment = structuredClone(value); },
      deserializeAttachment: () => attachment,
    };
    client.server = server;
    this[0] = client;
    this[1] = server;
  }
};

const { default: worker, PresenceRoom } = await import("../../src/index.js");
const w = localWorld({ workspaceId: HOME });
await w.connect();
const made = async (command) => (await (await w.app(command)).json()).result;
const folder = await made({ op: "create", kind: "folder", name: "team" });
await made({ op: "create", kind: "note", name: "plan.md", parent: folder.id, markdown: "# Plan\n\none two three four five\n\nanother line\n" });
await made({ op: "create", kind: "note", name: "other.md", parent: folder.id, markdown: "# Other\n" });
await w.app({ op: "share", id: folder.id, kind: "folder", base: "team", people: [], expected: 0 });

const rooms = new Map();
Object.assign(w.env, {
  CONTROL_PLANE_URL: "https://plane.test", GATEWAY_SECRET: "s".repeat(40), ALLOWED_ORIGINS: PAGES,
  LIVE_TICKET: { idFromName: (name) => name, get: () => ({ fetch: async () => new Response(null, { status: 200 }) }) },
  PRESENCE_ROOM: {
    idFromName: (name) => name,
    get(name) {
      if (!rooms.has(name)) {
        const runtime = fakeRoomRuntime();
        rooms.set(name, Object.assign(new PresenceRoom(runtime.state, w.env), { runtime }));
      }
      return { fetch: (request, init) => rooms.get(name).fetch(request instanceof Request ? request : new Request(request, init)) };
    },
  },
});
const session = (who) => ({
  grantId: `grant_${who}`, clientId: "context_console", actorUserId: who, defaultWorkspaceId: HOME,
  scopes: ["context:read", "context:write", "context:private"], workspaces: w.people[who], expiresAt: Date.now() + 3_600_000,
});
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (!request.url.startsWith("https://plane.test")) return await real(request);
  const body = await request.json().catch(() => ({}));
  if (request.url.endsWith("/gateway/session")) return Response.json({ session: session(body.accessToken.split("_")[1]) });
  if (request.url.endsWith("/by-grant")) {
    return Response.json({ sessions: body.grantIds.map((grantId) => {
      const who = grantId.slice(6);
      return { grantId, userId: who, workspaceId: HOME, role: PEOPLE[who].find((row) => row.hosting === "local").role, kind: "shared", scopes: session(who).scopes, grantedNames: [] };
    }) });
  }
  return new Response(null, { status: 404 });
};

const CORS = { "access-control-allow-origin": PAGES, "access-control-allow-headers": "*, authorization, content-type, x-fixture-user", "access-control-allow-methods": "*" };
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
const headersOf = (req) => Object.fromEntries(Object.entries(req.headers).filter(([, value]) => typeof value === "string"));
const gateway = createServer(async (req, res) => {
  if (req.method === "OPTIONS") return void res.writeHead(204, CORS).end();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  let answer;
  if (req.url === "/__fixture/action") {
    const { name } = JSON.parse(body.toString());
    answer = name === "mintConsoleGrant" ? Response.json({ accessToken: TOKEN(req.headers["x-fixture-user"]), expiresAt: Date.now() + 3_600_000 }) : Response.json({ code: "UNHANDLED", message: name }, { status: 400 });
  } else {
    answer = await worker.fetch(new Request(`http://127.0.0.1:8799${req.url}`, { method: req.method, headers: headersOf(req), ...(body.length > 0 ? { body } : {}) }), w.env, ctx);
  }
  if (verbose) console.log(req.method, req.url.split("?")[0], answer.status, body.toString().slice(0, 120), answer.ok ? "" : await answer.clone().text());
  res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...CORS }).end(Buffer.from(await answer.arrayBuffer()));
});
const sockets = new WebSocketServer({ noServer: true, handleProtocols: (offered) => [...offered].find((one) => !one.startsWith("context.ticket")) ?? false });
gateway.on("upgrade", async (req, raw, head) => {
  const answer = await worker.fetch(new Request(`http://127.0.0.1:8799${req.url}`, { headers: headersOf(req) }), w.env, ctx);
  if (verbose) console.log("socket", req.url.split("?")[0], answer.status, answer.status === 101 ? "" : await answer.text());
  if (answer.status !== 101) return void raw.end(`HTTP/1.1 ${answer.status} Refused\r\n\r\n`);
  const { server } = answer.webSocket;
  const room = [...rooms.values()].find((one) => one.runtime.open.includes(server));
  sockets.handleUpgrade(req, raw, head, (ws) => {
    answer.webSocket.real = ws;
    for (const text of answer.webSocket.early.splice(0)) ws.send(text);
    ws.on("message", (data) => {
      if (verbose) console.log("frame", data.toString().slice(0, 90));
      void room.webSocketMessage(server, data.toString());
    });
    ws.on("close", (code, reason) => {
      room.runtime.open.splice(room.runtime.open.indexOf(server), 1);
      void room.webSocketClose?.(server, code, reason.toString(), true);
    });
  });
});
await new Promise((resolve) => gateway.listen(8799, "127.0.0.1", resolve));
const pages = spawn(process.execPath, [join(HERE, "../../../mobile/e2e/webkit/static-server.mjs"), join(HERE, "../../../mobile/web-build"), "8798"], { stdio: "ignore" });

const engine = process.argv.includes("--webkit") ? webkit : chromium;
const browser = await engine.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {});
let failed = false;
const check = (label, passed, detail = "") => {
  failed ||= !passed;
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}${detail === "" ? "" : `: ${detail}`}`);
};
try {
  await new Promise((resolve) => setTimeout(resolve, 500));
  const open = async (user) => {
    const context = await browser.newContext({ ...devices["iPhone 15"] });
    const page = await context.newPage();
    page.on("pageerror", (error) => console.log(user, "page error", error.message));
    await page.goto(`${PAGES}/e2e-fixture?screen=collaboration&place=computer&user=${user}&note=team%2Fother.md`);
    await page.locator(".cm-content").waitFor({ timeout: 20_000 });
    // Opened the way a person does: the list with the note in it is on screen first, and reads it ahead.
    await page.evaluate(() => window.fixture.files.prefetchShown(["team/plan.md"]));
    await page.waitForTimeout(1_000);
    await page.evaluate(() => { window.fixture.files.select("team/plan.md"); });
    await page.getByText("one two three").waitFor({ timeout: 15_000 });
    await page.waitForFunction(() => window.fixture?.presence.phase === "live", {}, { timeout: 15_000 }).catch(() => {});
    return page;
  };
  const people = { owner: await open("owner"), editor: await open("editor") };
  for (const [who, page] of Object.entries(people)) {
    const state = JSON.parse(await page.locator("[data-testid=state]").innerText());
    check(`${who} is in the room`, state.phase === "live", JSON.stringify(state));
  }
  const carets = (page) => page.evaluate(() => [...document.querySelectorAll(".cm-presence-caret")].map((one) => {
    const box = one.getBoundingClientRect();
    return { name: one.textContent, height: Math.round(box.height), top: Math.round(box.top), seen: getComputedStyle(one).visibility };
  }));
  for (const [from, to] of [["owner", "editor"], ["editor", "owner"]]) {
    await people[from].getByText("one two three").tap();
    await people[from].keyboard.type("hi ");
    const started = Date.now();
    await people[to].locator(".cm-presence-caret").first().waitFor({ state: "attached", timeout: 5_000 }).catch(() => {});
    const seen = await carets(people[to]);
    check(`${to} sees ${from}'s cursor`, seen.length === 1, `${JSON.stringify(seen)} after ${Date.now() - started} ms`);
  }
  // Somebody typing on and on keeps their name, in the middle and at the end, and nobody is sent back to rejoin.
  const joined = await people.editor.evaluate(() => window.fixture.presence.members.length);
  for (const where of ["middle", "end"]) {
    if (where === "end") await people.owner.keyboard.press("ControlOrMeta+End");
    const held = [];
    for (let typed = 0; typed < 20; typed += 1) {
      await people.owner.keyboard.type("x");
      await people.owner.waitForTimeout(250);
      held.push((await carets(people.editor))[0]?.name ?? "none");
    }
    check(`the cursor and its name stay while typing at the ${where}`, held.slice(1).every((name) => name !== "" && name !== "none"), held.join(" "));
  }
  check("everybody is still in the room", (await people.editor.evaluate(() => window.fixture.presence.members.length)) === joined);
  if (process.env.SHOTS) for (const [who, page] of Object.entries(people)) await page.screenshot({ path: join(process.env.SHOTS, `${who}.png`) });
} catch (error) {
  check("the run finished", false, error.message);
} finally {
  await browser.close();
  pages.kill();
  gateway.close();
}
process.exit(failed ? 1 : 0);
