// Run against a closed import: node writable-smoke.cjs /path/to/Supa
// Only the host's disposable local copy is edited. No screenshots, logs or traces of customer content.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const {
  createReadStream,
  mkdtempSync,
  rmSync,
  existsSync,
} = require("node:fs");
const { join, resolve } = require("node:path");
const { once } = require("node:events");
const { createHash, randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");
if (process.argv.length !== 3)
  throw Error("Provide the imported workspace directory");
const source = resolve(process.argv[2]);
const home = mkdtempSync(join(require("node:os").tmpdir(), "context-copy-"));
const secret = randomBytes(20).toString("hex");
const marker = "devicecheck" + randomBytes(8).toString("hex");
const id = "supa-local";
const errors = [];
let browser,
  server,
  url,
  stage = "source checksum";

async function checksum() {
  const hash = createHash("sha256");
  const db = join(source, "workspace.sqlite");
  for (const file of [db, db + "-wal"]) {
    if (file !== db && !existsSync(file)) continue;
    for await (const chunk of createReadStream(file)) hash.update(chunk);
  }
  return hash.digest("hex");
}
async function stop() {
  if (server && server.exitCode === null && !server.signalCode) {
    server.kill();
    await once(server, "exit");
  }
}
async function api(path, body, status = 200) {
  const response = await fetch(url + path, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + secret,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status);
  if (status === 200) return response.json();
}
async function open() {
  stage = "starting local host";
  server = spawn(
    "python3",
    [
      "-B",
      join(__dirname, "host.py"),
      source,
      home,
      "--port",
      "0",
      "--writable-copy",
    ],
    {
      env: { ...process.env, LOCAL_CONSOLE_CODE: secret },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const [line] = await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw Error();
    }),
  ]);
  const port = String(line)
    .trim()
    .match(/^Local console ready (\d+)$/)[1];
  url = "http://127.0.0.1:" + port + "/";
  stage = "checking isolation";
  const { spaces } = await api("catalog", {});
  assert.equal(spaces[0].id, id);
  assert.equal(spaces[0].editable, true);
  assert.equal(spaces[0].canShare, false);
  assert.equal(spaces.find((s) => s.id === "supa").editable, false);
  await api("access", { id, allow: true }, 403);
  stage = "opening console";
  const page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 1360, height: 850 },
  });
  page.on("pageerror", () => errors.push("runtime"));
  await page.context().route("**/*", (route) => {
    if (route.request().url().startsWith(url)) return route.continue();
    errors.push("off-device request");
    return route.abort();
  });
  await page.context().routeWebSocket("**/*", (socket) => {
    errors.push("websocket");
    return socket.close();
  });
  await page.goto(url);
  await page.fill("[name=token]", secret);
  const ready = page.waitForResponse(
    (r) =>
      r.url() === url + "execute" &&
      r.request().postDataJSON().command.op === "list",
  );
  await page.click("button");
  await page.waitForSelector(".console");
  assert.equal((await ready).status(), 200);
  assert.equal(await page.locator("select").first().inputValue(), id);
  return page;
}
function operation(page, op) {
  return page.waitForResponse(
    (r) =>
      r.url() === url + "execute" &&
      r.request().postDataJSON().id === id &&
      r.request().postDataJSON().command.op === op,
  );
}
async function test() {
  const original = await checksum();
  stage = "starting Chromium";
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM,
  });
  const page = await open();
  stage = "opening New menu";
  await page.getByTestId("explorer-new").first().click();
  stage = "creating note";
  const [created] = await Promise.all([
    operation(page, "create"),
    page.getByTestId("explorer-new-note").first().click(),
  ]);
  assert.equal(created.status(), 200);
  const note = (await created.json()).result;
  stage = "editing note";
  const editor = page.locator(".cm-content[contenteditable=true]").first();
  await editor.click();
  stage = "saving note";
  const [saved] = await Promise.all([
    operation(page, "save"),
    page.keyboard.insertText(marker),
  ]);
  assert.equal(saved.status(), 200);
  assert.equal(saved.request().postDataJSON().command.id, note.id);
  await page.waitForFunction(() =>
    document.getElementById("note-status").innerText.includes("Saved"),
  );
  await page.close();
  await stop();
  const reopened = await open();
  stage = "checking stale write rejection";
  await api(
    "execute",
    {
      id,
      command: {
        op: "save",
        id: note.id,
        expected: note.version,
        markdown: "stale",
      },
    },
    409,
  );
  stage = "checking source isolation";
  const command = { op: "query", text: marker };
  assert.equal(
    (await api("execute", { id: "supa", command })).result.length,
    0,
  );
  stage = "opening search";
  await reopened
    .getByText("Search notes and names", { exact: true })
    .first()
    .click();
  stage = "finding saved text after restart";
  const [searched] = await Promise.all([
    operation(reopened, "query"),
    reopened.keyboard.insertText(marker),
  ]);
  assert.equal(searched.status(), 200);
  const results = (await searched.json()).result;
  assert.equal(results.length, 1);
  assert.equal(results[0].id, note.id);
  stage = "opening search result";
  await reopened.keyboard.press("Enter");
  await reopened
    .locator(".cm-content[contenteditable=true]")
    .filter({ hasText: marker })
    .first()
    .waitFor();
  await reopened.close();
  await stop();
  stage = "checking source checksum and network";
  assert.equal(await checksum(), original);
  assert.deepEqual(errors, []);
  console.log(
    "PASS local copy, UI create, save, restart, search, reopen, stale write rejection, unchanged source, zero external requests",
  );
}
test()
  .catch((e) => {
    // Playwright errors can contain private page contents and tokens.
    console.error("FAIL during", stage, e.name, errors.join(", "));
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    await stop();
    rmSync(home, { recursive: true, force: true });
  });
