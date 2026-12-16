import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BOX_UI } from "../src/browser.js";
import { harnesses } from "../src/harnesses.js";
import { helperAgentsOf } from "../src/prompts.js";
import { runCommand } from "../src/scripts.js";

test("every managed harness and helper can find the browser and knows the evidence rule", () => {
  const prompts = [];
  for (const unified of [true, false]) {
    prompts.push(JSON.parse(helperAgentsOf("Tester", unified)).helper.prompt);
    for (const [name, adapter] of Object.entries(harnesses)) {
      if (name === "antigravity" && !unified) continue;
      prompts.push(adapter.prompt({ unified }));
    }
  }
  for (const prompt of prompts) {
    assert.match(prompt, /box-ui/);
    assert.match(prompt, /rendered evidence/);
    assert.match(prompt, /upload/);
  }
});

test("each active run installs a working CLI and handles a failed preflight", () => {
  assert.match(execFileSync(process.execPath, ["-", "--help"], { input: BOX_UI, encoding: "utf8" }), /--mobile/);
  for (const name of Object.keys(harnesses)) {
    const script = runCommand(name).join(" ");
    assert.ok(script.includes(BOX_UI));
    assert.match(script, /timeout 15 .*box-ui check.*\|\|.*prompt.txt/);
  }
});

// Run with BOX_UI_PLAYWRIGHT and BOX_UI_BROWSERS pointing to the image's pinned package
// and browser cache when testing outside the Box.
test("Chromium clicks, captures both viewports and fails on broken pages", {
  skip: !process.env.BOX_UI_PLAYWRIGHT || !process.env.BOX_UI_BROWSERS,
}, async t => {
  const { createServer } = await import("node:http");
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import("node:fs");
  const { promisify } = await import("node:util");
  const { execFile } = await import("node:child_process");
  const dir = mkdtempSync("/tmp/box-ui-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(dir + "/box-ui", BOX_UI
    .replace("/usr/local/lib/node_modules/playwright", process.env.BOX_UI_PLAYWRIGHT)
    .replace("/opt/pw-browsers", process.env.BOX_UI_BROWSERS), { mode: 0o755 });
  const run = (...args) => promisify(execFile)(dir + "/box-ui", args, { cwd: dir });
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/missing" ? 404 : 200, { "Content-Type": "text/html" });
    res.end('<meta name="viewport" content="width=device-width"><button onclick="this.textContent=123">Go</button>' +
      (req.url === "/broken" ? '<script>console.error("private");throw Error("private")</script>' : ""));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  await run("check");
  writeFileSync(dir + "/click.mjs", `export default async page => {
    await page.getByRole("button").click();
    await page.getByText("123").waitFor();
    if (!await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches && navigator.maxTouchPoints)) throw Error();
  }`);
  await run(url, "desktop.png");
  await run(url, "mobile.png", "--dark", "--mobile", "--steps", "click.mjs");
  for (const [file, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]]) {
    const png = readFileSync(dir + "/" + file + ".png");
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
  }
  await assert.rejects(run(url + "/broken", "error.png"), err =>
    err.code === 1 && JSON.parse(err.stdout).errors === 2 && !err.stderr.includes("private"));
  await assert.rejects(run(url + "/missing", "missing.png"), /HTTP 404/);
  await assert.rejects(run(url, "bad.png", "--steps", "missing.mjs"), /Browser check failed/);
});
