// The sandbox picture upload helper: hashes the file it sends, sends the Buffer
// itself, and never prints the token. No network: fetch is mocked.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { describe, main, selfTest, TOKEN_ENV } from "./context-image-upload.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const TOKEN = "fake-ticket-0123456789";
const URL_ = "https://mcp.example/api/image-upload";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "ctx-upload-"));
  const file = join(dir, "dot.png");
  writeFileSync(file, PNG);
  return file;
}

async function run(argv, { fetchImpl, env = { [TOKEN_ENV]: TOKEN } } = {}) {
  const lines = [];
  const code = await main(argv, { env, out: (l) => lines.push(l), err: (l) => lines.push(l), fetchImpl });
  return { code, text: lines.join("\n") };
}

test("the self-test passes", async () => {
  assert.equal(await selfTest(() => {}, () => {}), 0);
});

test("meta prints the name, sha256 and byte count to pass to write upload", async () => {
  const file = fixture();
  const { code, text } = await run(["meta", file]);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(text), describe(PNG, "dot.png"));
  assert.equal(JSON.parse(text).bytes, 70);
});

test("put sends the file's raw Buffer with the ticket in X-Context-Ticket and prints the status", async () => {
  const file = fixture();
  const meta = describe(PNG, "dot.png");
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, init };
    return new Response("{}", { status: 201 });
  };
  const { code, text } = await run(["put", file, URL_, "--sha256", meta.sha256, "--bytes", String(meta.bytes)], { fetchImpl });
  assert.equal(code, 0);
  assert.match(text, /^HTTP 201$/m);
  assert.equal(sent.url, URL_);
  assert.ok(Buffer.isBuffer(sent.init.body));
  assert.equal(Buffer.compare(sent.init.body, PNG), 0);
  assert.equal(sent.init.headers["X-Context-Ticket"], TOKEN);
  assert.equal(sent.init.headers.Authorization, undefined);
  assert.equal(sent.init.headers["Content-Type"], "image/png");
  assert.ok(!text.includes(TOKEN));
});

test("a file that does not match the expected sha256 or size is never sent", async () => {
  const file = fixture();
  const mangled = Buffer.from(PNG.toString("utf8"), "utf8");
  let called = false;
  const fetchImpl = async () => {
    called = true;
    return new Response("", { status: 201 });
  };
  const wrongHash = await run(["put", file, URL_, "--sha256", describe(mangled, "").sha256], { fetchImpl });
  assert.equal(wrongHash.code, 1);
  const wrongSize = await run(["put", file, URL_, "--bytes", String(mangled.length)], { fetchImpl });
  assert.equal(wrongSize.code, 1);
  assert.equal(called, false);
});

test("the token never appears in output, even when the server or the network echoes it", async () => {
  const file = fixture();
  const refused = await run(["put", file, URL_], {
    fetchImpl: async () => new Response(`{"error":"bad ticket ${TOKEN}"}`, { status: 415 }),
  });
  assert.equal(refused.code, 1);
  assert.match(refused.text, /HTTP 415/);
  assert.ok(!refused.text.includes(TOKEN));
  const thrown = await run(["put", file, URL_], {
    fetchImpl: async () => {
      throw new Error(`connect failed Authorization: Bearer ${TOKEN}`);
    },
  });
  assert.equal(thrown.code, 1);
  assert.ok(!thrown.text.includes(TOKEN));
  const flagToken = await run(["put", file, URL_, "--token", TOKEN], {
    env: {},
    fetchImpl: async () => new Response(TOKEN, { status: 500 }),
  });
  assert.equal(flagToken.code, 1);
  assert.ok(!flagToken.text.includes(TOKEN));
});

test("put refuses with no token, or a URL that is not https", async () => {
  const file = fixture();
  const fetchImpl = async () => assert.fail("must not send");
  assert.equal((await run(["put", file, URL_], { env: {}, fetchImpl })).code, 2);
  assert.equal((await run(["put", file, "http://mcp.example/api/image-upload"], { fetchImpl })).code, 2);
});
