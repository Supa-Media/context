/**
 * SUPA-391 screenshot rig, not for merging. Real ConsoleFrame, saving code and gateway; stand-in sign-in; made-up notes.
 * Build: `pnpm build:e2e-web` in apps/mobile; `wrangler deploy --dry-run --outdir /tmp/rig/worker --config wrangler.editor-verify.toml` in apps/mcp.
 * Run once per state from a folder holding playwright: STATE=reopened|saving THEME=light|dark WIDTH=1440|390 node shots391.mjs
 * REPO, MF and OUT below are paths from the box it was written on; change them.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readdirSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const REPO = "/home/bot/work/shots-2295";
const { startLocalControlPlane } = await import(REPO + "/apps/mcp/test/localControlPlane.mjs");
const OUT = "/tmp/rig/shots"; mkdirSync(OUT, { recursive: true });
const G = "http://127.0.0.1:8699";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cp = await startLocalControlPlane({ port: 8697, gatewaySecret: "local-verification-secret-not-real", bindingName: "LOCAL_BUCKET" });
const stat = spawn(process.execPath, [REPO + "/apps/mobile/e2e/webkit/static-server.mjs", REPO + "/apps/mobile/web-build", "8698"], { stdio: "ignore" });
process.on("exit", () => stat.kill());
const MF = "/home/bot/.local/lib/node_modules/wrangler/node_modules/miniflare";
const { Miniflare, convertV4MiniflareOptions } = createRequire(MF + "/package.json")(MF);
const W = "/tmp/rig/worker";
const opts = {
  host: "127.0.0.1", port: 8699,
  modules: [{ type: "ESModule", path: join(W, "editor-worker.js") }, ...readdirSync(W).filter((f) => f.endsWith(".wasm")).map((f) => ({ type: "CompiledWasm", path: join(W, f) }))],
  modulesRoot: W, compatibilityDate: "2026-08-01",
  durableObjects: { PRESENCE_ROOM: { className: "PresenceRoom", useSQLite: true }, LIVE_TICKET: { className: "LiveTicket", useSQLite: true } },
  r2Buckets: { LOCAL_BUCKET: "local-verification" },
  bindings: { PUBLIC_ORIGIN: G, ALLOWED_ORIGINS: "http://127.0.0.1:8698", CONTROL_PLANE_URL: "http://127.0.0.1:8697", GATEWAY_SECRET: "local-verification-secret-not-real", NATIVE_BINDINGS: "LOCAL_BUCKET" },
};
const worker = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(opts) : opts);
await worker.ready;
const bucket = await worker.getR2Bucket("LOCAL_BUCKET");
await bucket.put("privacy.md", "---\nrole: privacy-manifest\nversion: 1\n---\n\n# Privacy Map\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  harbor: team\n\nnote_overrides:\n  # none\n```\n\n<!-- END BRAIN PRIVACY RULES -->\n");
const act = async (name, args) => { const r = await fetch(G + "/__fixture/action", { method: "POST", headers: { "content-type": "application/json", "x-fixture-user": "ana" }, body: JSON.stringify({ name, args }) }); if (!r.ok) throw new Error(name + " " + await r.text()); return r.json(); };
for (const [n, t] of [["harbor-plan", "# Harbor plan\n\nMade-up note: paint the dock rails before spring.\n"], ["volunteer-rota", "# Volunteer rota\n\nMade-up names: Ada, Bo, Cleo.\n"], ["supply-list", "# Supply list\n\nRope, sandpaper, two ladders.\n"]]) await act("writeNote", { path: `harbor/${n}.md`, text: t });
const browser = await chromium.launch();
const url = (note) => `http://127.0.0.1:8698/e2e-fixture?screen=kept-2295&note=${encodeURIComponent(note)}`;
const HOME = "harbor/harbor-plan.md";
const WORDS = "Ask Bo about the dock keys before Friday.";
const make = async (theme, width) => {
  const phone = width < 600;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, colorScheme: theme, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
  await ctx.route((u) => u.hostname !== "127.0.0.1", (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (new URL(route.request().url()).pathname.includes("/files/")) return route.fulfill({ status: 409, headers, contentType: "application/json", body: '{"error":"not_object"}' });
    return route.abort();
  });
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => true }));
  const held = { n: 0 };
  await ctx.route((u) => u.port === "8699" && u.pathname === "/__fixture/action", async (route) => {
    let b; try { b = route.request().postDataJSON(); } catch { return route.continue(); }
    if (b?.name === "writeNote" && b.args.expectedEtag === undefined) { held.n++; return; } // never leaves the browser
    return route.continue().catch(() => {});
  });
  return { ctx, held };
};
const openPage = async (ctx, note, errors) => {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  await page.goto(url(note));
  await page.waitForFunction(() => window.fixture !== undefined, null, { timeout: 60000 });
  return page;
};
const newNote = async (page) => {
  await page.waitForFunction((h) => window.fixture.files.editor.path === h, HOME, { timeout: 30000 });
  await sleep(800);
  await page.evaluate(() => window.fixture.files.createUntitled("harbor", "note"));
  await page.waitForFunction((h) => window.fixture.files.editor.path && window.fixture.files.editor.path !== h, HOME, { timeout: 15000 });
  await sleep(500);
  await page.locator(".cm-content:visible").last().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(WORDS, { delay: 10 });
  return page.evaluate(() => window.fixture.files.editor.path);
};
const info = (page) => page.evaluate(() => ({ path: window.fixture.files.editor.path, status: window.fixture.files.editor.status, sel: window.fixture.files.selectedPath, marks: [...document.querySelectorAll('[data-testid^="sync-mark-"]')].map((e) => e.getAttribute("data-testid")) }));
const report = [];
for (const theme of [process.env.THEME]) for (const width of [Number(process.env.WIDTH)]) {
  const tag = `${width}-${theme}`, errors = [];
  const shot = async (page, name) => { await page.evaluate(() => document.activeElement?.blur()); await sleep(900); await page.screenshot({ path: `${OUT}/${name}-${tag}.png` }); report.push({ shot: `${name}-${tag}`, ...(await info(page)), text: (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 600) }); };
  try {
    if (process.env.STATE === "reopened") {
    // Reopened unsaved note: the tab closes before the first save leaves.
    let { ctx } = await make(theme, width);
    let page = await openPage(ctx, HOME, errors);
    const first = await newNote(page);
    await sleep(1500); await page.close(); await sleep(1500);
    page = await openPage(ctx, first, errors);
    await page.waitForFunction((n) => window.fixture.files.editor.path === n, first, { timeout: 30000 });
    await sleep(2000);
    await shot(page, "reopened");
    await page.evaluate(() => window.fixture.files.select("harbor"));
    await sleep(1500);
    await shot(page, "folder");
    await ctx.close();
    } else {
    // Saving: leave the new note and come back while its first save is on the way.
    const { ctx } = await make(theme, width);
    const page = await openPage(ctx, HOME, errors);
    const second = await newNote(page);
    await sleep(3000);
    await page.evaluate((h) => window.fixture.files.select(h), HOME); await sleep(1200);
    await page.evaluate((n) => window.fixture.files.select(n), second); await sleep(1500);
    await shot(page, "saving");
    await page.evaluate(() => window.fixture.files.select("harbor")); await sleep(1500);
    await shot(page, "folder-saving");
    await ctx.close();
    }
  } catch (e) { report.push({ tag, error: e.message.slice(0, 500) }); }
  if (errors.length) report.push({ tag, errors });
}
console.log(report.map((r) => JSON.stringify(r)).join("\n"));
await browser.close(); await worker.dispose(); await cp.close(); stat.kill(); process.exit(0);
