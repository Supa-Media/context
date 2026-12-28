import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import vm from "node:vm";
import worker, { FRAME_PATH } from "../src/worker.js";
import { MAX_STILL_CHARS, STILL_PATH, stillDocument, stillPolicy, stillResponse } from "../src/still.js";

/**
 * The scripts-off HTML block's page (docs/decisions/app-and-console/html-blocks.md).
 * What a browser then does with it is `apps/mobile/e2e/webkit/htmlBlockFrame.spec.ts`.
 *
 * Sabotage record (applied, seen failing, reverted):
 * 1. the inner frame given `allow-scripts` → "the author's HTML only ever goes in a frame whose sandbox is empty";
 * 2. `'unsafe-inline'` added to `script-src` → "the policy, exactly";
 * 3. the origin check removed → "takes HTML only from its parent, at an allowed origin, once".
 */

const APP = "https://context.lc";
const ENV = { FRAME_ANCESTORS: `${APP} https://www.context.lc` };
const get = (path, method = "GET") => worker.fetch(new Request(`https://context-embed.example.workers.dev${path}`, { method }), ENV);
const scriptIn = (html) => /<script>([\s\S]*?)<\/script>/.exec(html)[1];

function directives(csp) {
  return Object.fromEntries(csp.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
}

test("the policy, exactly", async () => {
  const response = await get(STILL_PATH);
  assert.equal(response.status, 200);
  const script = scriptIn(await response.text());
  assert.deepEqual(directives(response.headers.get("content-security-policy")), {
    "default-src": ["'none'"],
    // Our one script by its hash. No 'unsafe-inline', so an author's script or on* handler never matches.
    "script-src": [`'sha256-${createHash("sha256").update(script).digest("base64")}'`],
    "style-src": ["'unsafe-inline'"],
    "img-src": ["data:"],
    "connect-src": ["'none'"],
    "frame-src": ["'none'"],
    "form-action": ["'none'"],
    "base-uri": ["'none'"],
    "frame-ancestors": [APP, "https://www.context.lc"],
    sandbox: ["allow-scripts"],
  });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("nobody configured to frame it means nobody may, and only a read is answered", async () => {
  assert.match(await stillPolicy([]), /frame-ancestors 'none'/);
  assert.equal((await get(STILL_PATH, "POST")).status, 405);
  assert.equal(await (await get(STILL_PATH, "HEAD")).text(), "");
  assert.equal((await stillResponse(new Request("https://x.test/"), [])).status, 200);
});

/** Runs the page's real script with a stand-in document. */
function open(allowed = [APP]) {
  const parent = { sent: [], postMessage(data) { this.sent.push(data); } };
  const frames = [];
  let listener = null;
  const window = { parent, addEventListener: (_type, fn) => { listener = fn; } };
  const document = {
    createElement: (tag) => ({ tag, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } }),
    body: { appendChild: (node) => frames.push(node) },
  };
  vm.runInNewContext(scriptIn(stillDocument(allowed)), { window, document });
  const message = (over = {}, data = {}) => listener({ source: parent, origin: APP, data: { v: 1, type: "context-embed:still", html: "<p>hi</p>", ...data }, ...over });
  return { parent, frames, message };
}

test("the author's HTML only ever goes in a frame whose sandbox is empty", () => {
  const page = open();
  assert.deepEqual(JSON.parse(JSON.stringify(page.parent.sent)), [{ v: 1, type: "context-embed:ready" }]);
  const hostile = '</script><script>window.PWNED=1</script><img src=x onerror="PWNED=1">';
  page.message({}, { html: hostile });
  assert.equal(page.frames.length, 1);
  assert.equal(page.frames[0].tag, "iframe");
  assert.equal(page.frames[0].attributes.sandbox, "");
  assert.equal("src" in page.frames[0].attributes, false);
  assert.ok(page.frames[0].attributes.srcdoc.endsWith(hostile));
});

test("takes HTML only from its parent, at an allowed origin, once", () => {
  for (const over of [{ source: {} }, { origin: "https://evil.test" }, { origin: "null" }, { origin: "https://context.lc.evil.test" }]) {
    const page = open();
    page.message(over);
    assert.equal(page.frames.length, 0, JSON.stringify(over));
  }
  // A live mock's message is not one of these, so neither page draws the other's.
  for (const data of [{ type: "context-embed:render" }, { v: 2 }, { html: 5 }, { html: "x".repeat(MAX_STILL_CHARS + 1) }]) {
    const page = open();
    page.message({}, data);
    assert.equal(page.frames.length, 0, Object.keys(data)[0]);
  }
  const page = open();
  page.message();
  page.message({}, { html: "again" });
  assert.equal(page.frames.length, 1);
});

test("live mocks keep the page and the policy they had", async () => {
  const csp = directives((await get(FRAME_PATH)).headers.get("content-security-policy"));
  assert.deepEqual(csp.sandbox, ["allow-scripts"]);
  assert.ok(csp["script-src"].includes("'unsafe-inline'"));
});
