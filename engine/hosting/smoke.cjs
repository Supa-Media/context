// Only disposable notes. Run after building the engine and the hosting preview.
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { once } = require("node:events");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "device-host-"),
);
const owner = (command) =>
  JSON.parse(
    execFileSync(
      path.join(__dirname, "../target/debug/context"),
      [dir, "exec"],
      { input: JSON.stringify(command) },
    ),
  ).result;
let app, browser;
async function main() {
  const add = (name, secret, parent) =>
    owner({
      op: "create",
      kind: "note",
      name,
      private: secret,
      parent,
      markdown: "sample",
    });
  const note = add("Visible.md", false);
  const hidden = add("Private.md", true);
  const folder = owner({
    op: "create",
    kind: "folder",
    private: true,
    name: "Personal",
  });
  const nested = add("Nested.md", false, folder.id);
  app = spawn(
    path.join(__dirname, "target/debug/context-host-preview"),
    [dir],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = require("node:readline")
    .createInterface({ input: app.stdout })
    [Symbol.asyncIterator]();
  const base = (await lines.next()).value;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const toggle = async (command) => {
    app.stdin.write(command + "\n");
    return (await lines.next()).value;
  };
  const call = async (code, command) =>
    fetch(base + "v1/execute", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + code,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
    });
  const list = { op: "list" };
  assert.equal((await call("disabled", list)).status, 403);
  const code = (await toggle("on")).split(" ")[2];
  assert.equal((await call("wrong", list)).status, 403);
  for (const id of [hidden.id, nested.id])
    assert.equal((await call(code, { op: "read", id })).status, 404);
  assert.deepEqual(
    (
      await (await call(code, { op: "query", text: "sample" })).json()
    ).result.map((n) => n.name),
    ["Visible.md"],
  );
  const save = {
    op: "save",
    expected: note.version,
    id: note.id,
    markdown: "changed",
  };
  assert.equal((await call(code, save)).status, 403);
  assert.equal((await call(code, { op: "history", id: note.id })).status, 403);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(base);
  await page.fill("#token", code);
  await page.click("#unlock button");
  await page.click("#items button");
  await page.getByText("sample", { exact: true }).waitFor();
  owner(save);
  await page.click("#items button");
  await page.getByText("changed", { exact: true }).waitFor();
  assert.equal(await toggle("off"), "Off");
  assert.equal((await call(code, list)).status, 403);
  await page.click("#items button");
  await page.locator("#message").filter({ hasText: "Couldn’t" }).waitFor();
  const next = (await toggle("on")).split(" ")[2];
  assert.equal((await call(code, list)).status, 403);
  assert.equal((await call(next, list)).status, 200);
  const exit = once(app, "exit");
  app.stdin.end("quit\n");
  assert.equal((await exit)[0], 0);
  assert.equal(owner({ op: "read", id: note.id }).markdown, "changed");
  console.log(
    "Passed browser reads, privacy, live edits, disable, re-enable and local read after disconnect",
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    app?.kill();
    await browser?.close();
    fs.rmSync(dir, { recursive: true });
  });
