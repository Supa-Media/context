// Only uses the disposable workspaces it creates. No existing export or account.
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");
const dir = mkdtempSync(join(require("node:os").tmpdir(), "context-test-"));
const secret = randomBytes(20).toString("hex");
const bin = join(__dirname, "../../target/release/context");
const seed = join(dir, "seed");
const home = join(dir, "home");
let server, browser, url;
const errors = [];
async function start() {
  server = spawn(
    "python3",
    ["-B", join(__dirname, "host.py"), seed, home, "--port", "0"],
    {
      env: { ...process.env, LOCAL_CONSOLE_CODE: secret },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const line = await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw Error("Startup failed");
    }),
  ]);
  url = "http://127.0.0.1:" + String(line[0]).trim().split(" ").pop() + "/";
}
async function stop() {
  if (server?.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
}
async function login(token, phone = false) {
  const page = await browser.newPage({
    viewport: phone
      ? { width: 390, height: 840 }
      : { width: 1360, height: 850 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.name));
  await page.route("**/*", (r) => {
    if (r.request().url().startsWith(url)) return r.continue();
    errors.push("off-device request");
    return r.abort();
  });
  await page.goto(url);
  await page.fill("[name=token]", token);
  await page.click("button");
  await page.waitForSelector(".console");
  return page;
}
async function api(token, op, data) {
  const r = await fetch(url + op, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  return [r.status, await r.json()];
}
async function test() {
  execFileSync(bin, [
    seed,
    "exec",
    JSON.stringify({
      op: "create",
      name: "Example.md",
      kind: "note",
      markdown: "---\ntype: meeting\n---\nMeeting check",
    }),
  ]);
  await start();
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM,
  });
  const page = await login(secret);
  assert.equal(
    (await api(secret, "access", { allow: true, id: "supa" }))[0],
    403,
  );
  assert.equal(
    (
      await api(secret, "execute", {
        id: "supa",
        command: { op: "create", kind: "note", name: "wrong.md" },
      })
    )[0],
    403,
  );
  const menu = async (tab, item) => {
    await tab.getByTestId("account-switcher").first().click();
    await tab.getByTestId("switcher-" + item).click();
  };
  assert.equal(await page.locator(".bar").count(), 0);
  await page.getByTestId("aside-strip-search").waitFor();
  await page.getByTestId("aside-strip-meetings").click();
  await page
    .getByTestId("local-meetings")
    .getByText("Example", { exact: true })
    .click();
  await page.getByText("Meeting check", { exact: false }).first().waitFor();
  await page.getByTestId("aside-fold").click();
  await menu(page, "settings");
  await page.getByText("Read-only", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await menu(page, "new");
  await page.fill('[aria-label="Workspace name"]', "Studio");
  await page.getByText("Create on this device").click();
  const welcome = page.getByText("Welcome", { exact: true }).first();
  await welcome.click();
  const id = await page.locator(".console").getAttribute("data-workspace");
  const editor = page.locator(".cm-content[contenteditable=true]").first();
  async function write(word) {
    await editor.click();
    await page.keyboard.press("Control+End");
    const saved = page.waitForResponse(
      (r) =>
        r.url() === url + "execute" &&
        r.request().postDataJSON().command.op === "save",
    );
    await page.keyboard.type(" " + word);
    // Native close requests this before the autosave debounce elapses.
    assert.equal(await page.evaluate(() => window.flushLocalNote()), true);
    assert.equal((await saved).status(), 200);
    await page.waitForFunction(() =>
      document.getElementById("note-status").innerText.includes("Saved"),
    );
  }
  await write("orchardcheck");
  await menu(page, "settings");
  await page.getByText("Enable test reader").click();
  const code = await page.getByLabel("Reader code").inputValue();
  assert.equal(
    (await api(code, "execute", { id: "supa", command: { op: "list" } }))[0],
    403,
  );
  assert.equal(
    (await api(code, "execute", { id, command: { op: "save" } }))[0],
    403,
  );
  const peer = await login(code, true);
  await peer.getByText("Welcome", { exact: true }).first().click();
  await peer.waitForFunction(() =>
    document.body.innerText.includes("orchardcheck"),
  );
  await page.getByText("Turn off access").click();
  await peer.waitForSelector("[name=token]");
  assert.equal((await api(code, "catalog", {}))[0], 401);
  await page.keyboard.press("Escape");
  await write("offlineagain");
  await peer.close();
  await page.close();
  await stop();
  await start();
  const reopened = await login(secret);
  await menu(reopened, "context-studio");
  await reopened.getByText("Welcome", { exact: true }).first().click();
  await reopened.waitForFunction(() =>
    document.body.innerText.includes("offlineagain"),
  );
  const [status, data] = await api(secret, "execute", {
    id,
    command: { op: "query", text: "offlineagain" },
  });
  assert.equal(status, 200);
  assert.equal(data.result.length, 1);
  const note = data.result[0];
  assert.equal(
    (
      await api(secret, "execute", {
        id,
        command: { op: "save", id: note.id, expected: 1, markdown: "stale" },
      })
    )[0],
    409,
  );
  const draft = reopened.locator(".cm-content[contenteditable=true]").first();
  await draft.click();
  await reopened.route("**/execute", (r) =>
    r.fulfill({ status: 409, body: "{}" }),
  );
  await reopened.keyboard.insertText("recoverable");
  assert.equal(await reopened.evaluate(() => window.flushLocalNote()), false);
  assert.ok((await draft.innerText()).includes("recoverable"));
  assert.deepEqual(errors, []);
  console.log(
    "PASS local create, save, mobile-width reader, isolation, revocation, continued edits, host restart, search and stale write rejection",
  );
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close();
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
