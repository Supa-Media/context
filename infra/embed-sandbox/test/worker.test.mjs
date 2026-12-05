import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import worker, { ancestors, contentSecurityPolicy, FRAME_PATH } from "../src/worker.js";
import { MAX_HTML_CHARS, ORIGIN_ALLOWED_SOURCE, shellDocument } from "../src/frame.js";

/** The shell's own matcher, run from the exact source the shell carries. */
const originAllowed = vm.runInNewContext(`(${ORIGIN_ALLOWED_SOURCE})`);

const STAGING = { FRAME_ANCESTORS: "https://staging.context.lc https://*.preview.context.lc http://localhost:*" };
const get = (path, env = STAGING, method = "GET") => worker.fetch(new Request(`https://context-embed.example.workers.dev${path}`, { method }), env);

function directives(csp) {
  return new Map(csp.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
}

test("the frame is served under the whole policy, exactly", async () => {
  const response = await get(FRAME_PATH);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  const csp = directives(response.headers.get("content-security-policy"));
  assert.deepEqual(csp.get("default-src"), ["'none'"]);
  assert.deepEqual(csp.get("script-src"), ["'unsafe-inline'"]);
  assert.deepEqual(csp.get("style-src"), ["'unsafe-inline'"]);
  assert.deepEqual(csp.get("img-src"), ["data:", "blob:"]);
  // It cannot call out: no fetch, XHR, WebSocket or beacon, and no form post.
  assert.deepEqual(csp.get("connect-src"), ["'none'"]);
  assert.deepEqual(csp.get("form-action"), ["'none'"]);
  assert.deepEqual(csp.get("base-uri"), ["'none'"]);
  // Only the app's origins may frame it.
  assert.deepEqual(csp.get("frame-ancestors"), ["https://staging.context.lc", "https://*.preview.context.lc", "http://localhost:*"]);
  // Sandboxed by the response itself, so even a page that frames it without the attribute, or opens it on its own,
  // gets an opaque origin: no cookies or storage of anyone's, ours or the app's. Never allow-same-origin.
  assert.deepEqual(csp.get("sandbox"), ["allow-scripts"]);
  for (const forbidden of ["allow-same-origin", "allow-top-navigation", "allow-popups", "allow-forms", "'unsafe-eval'", "*"]) {
    assert.ok(![...csp.values()].flat().includes(forbidden), `${forbidden} is not in the policy`);
  }
});

test("the frame sets no cookie and leaks no referrer", async () => {
  const response = await get(FRAME_PATH);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("permissions-policy"), /camera=\(\)/);
  // X-Frame-Options would override frame-ancestors in older browsers and refuse the app too.
  assert.equal(response.headers.get("x-frame-options"), null);
});

test("production's frame-ancestors is the app and nothing local", async () => {
  const response = await get(FRAME_PATH, { FRAME_ANCESTORS: "https://context.lc https://www.context.lc" });
  assert.deepEqual(directives(response.headers.get("content-security-policy")).get("frame-ancestors"), ["https://context.lc", "https://www.context.lc"]);
});

test("a configured ancestor that is not an origin is dropped, never widened", () => {
  assert.deepEqual(ancestors({ FRAME_ANCESTORS: "https://context.lc * 'self' https: http://evil.test https://a.test;script-src" }), ["https://context.lc"]);
  // Nothing configured means nobody may frame it.
  assert.match(contentSecurityPolicy(ancestors({})), /frame-ancestors 'none'/);
});

test("anything but GET /v1/frame is refused", async () => {
  assert.equal((await get("/")).status, 404);
  assert.equal((await get("/v1/frame/../secret")).status, 404);
  assert.equal((await get(FRAME_PATH, STAGING, "POST")).status, 405);
  assert.equal((await get("/health")).status, 200);
  const head = await get(FRAME_PATH, STAGING, "HEAD");
  assert.equal(head.status, 200);
  assert.ok(head.headers.get("content-security-policy").includes("sandbox allow-scripts"));
});

test("originAllowed takes exact origins, *. hosts and * ports, and nothing looser", () => {
  const list = ["https://context.lc", "https://*.preview.context.lc", "http://localhost:*"];
  assert.ok(originAllowed("https://context.lc", list));
  assert.ok(originAllowed("https://pr12.preview.context.lc", list));
  assert.ok(originAllowed("http://localhost:8081", list));
  for (const origin of [
    "null",
    "https://context.lc.evil.test",
    "https://evilcontext.lc",
    "http://context.lc",
    "https://preview.context.lc",
    "https://xpreview.context.lc",
    "https://context.lc:444",
    "https://localhost:8081",
    "http://localhost.evil.test:8081",
    undefined,
  ]) {
    assert.equal(originAllowed(origin, list), false, String(origin));
  }
});

/** The shell's script, run against a fake window: what it accepts, and what it writes. */
function runShell(allowed = ["https://staging.context.lc"]) {
  const html = shellDocument(allowed);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1, "one script, and no </script> inside it to end it early");
  const parent = { posts: [], postMessage(message, target) { this.posts.push({ message, target }); } };
  const listeners = [];
  const written = [];
  const window = { parent, addEventListener: (type, listener) => type === "message" && listeners.push(listener) };
  const document = { open: () => written.push("open"), write: (text) => written.push(text), close: () => written.push("close") };
  vm.runInNewContext(scripts[0][1], { window, document });
  const send = (data, { origin = "https://staging.context.lc", source = parent } = {}) => listeners.forEach((listener) => listener({ data, origin, source }));
  return { parent, written, send };
}

const RENDER = { v: 1, type: "context-embed:render", id: "m1", html: "<h1>Hi</h1>" };

test("the shell says it is ready, to its parent only", () => {
  const { parent } = runShell();
  assert.deepEqual(JSON.parse(JSON.stringify(parent.posts)), [{ message: { v: 1, type: "context-embed:ready" }, target: "*" }]);
});

test("the shell renders only its parent's message, from an app origin, in the schema", () => {
  const { written, send } = runShell();
  send(RENDER, { origin: "https://evil.test" });
  send(RENDER, { source: {} });
  send({ ...RENDER, v: 2 });
  send({ ...RENDER, type: "context-embed:size" });
  send({ ...RENDER, id: "../../x" });
  send({ ...RENDER, html: 5 });
  send({ ...RENDER, html: "x".repeat(MAX_HTML_CHARS + 1) });
  send("<h1>raw string</h1>");
  assert.deepEqual(written, []);
  send(RENDER);
  assert.equal(written.length, 3);
  assert.equal(written[0], "open");
  assert.ok(written[1].endsWith("<h1>Hi</h1>"));
  // A doctype first, so the page is laid out in standards mode (in quirks mode the page is as tall as its frame and never shrinks);
  // then the heartbeat and size script, posting to the origin that rendered it and no other.
  assert.match(written[1], /^<!doctype html><script>\(function mockScript[\s\S]*\)\("https:\/\/staging\.context\.lc","m1",1,"context-embed:"\)<\/script>/);
  // Once: a second render (from a mock that reached its own parent, say) is ignored.
  send({ ...RENDER, html: "<p>again</p>" });
  assert.equal(written.length, 3);
});

test("the mock's script posts only to the parent origin that rendered it", () => {
  const { written, send } = runShell();
  send(RENDER);
  const boot = /^<!doctype html><script>([\s\S]*)<\/script>/.exec(written[1])[1];
  const posts = [];
  const timers = [];
  const window = { parent: { postMessage: (message, target) => posts.push({ message, target }) }, addEventListener() {} };
  // The page is 321.4px tall in a 620px frame: the size is the page, not the frame it sits in (scrollHeight never drops below the frame).
  const document = { readyState: "complete", documentElement: { scrollHeight: 620, getBoundingClientRect: () => ({ height: 321.4 }) }, body: { scrollHeight: 620 }, addEventListener() {} };
  vm.runInNewContext(boot, { window, document, setInterval: (fn) => timers.push(fn), Math, Object });
  timers.forEach((fn) => fn());
  assert.ok(posts.length >= 2);
  for (const { target } of posts) assert.equal(target, "https://staging.context.lc");
  assert.deepEqual(JSON.parse(JSON.stringify(posts.find((post) => post.message.type === "context-embed:size").message)), { v: 1, id: "m1", type: "context-embed:size", height: 322 });
  assert.ok(posts.some((post) => post.message.type === "context-embed:beat"));
});
