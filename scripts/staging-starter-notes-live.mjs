/**
 * The starter note on a fresh workspace (SUPA-205), live against staging with real mail.
 *
 * Runs from `.github/workflows/starter-notes-staging.yml`. Staging lays the starter for every fresh sign-up
 * (`lib/workspaces/starters.ts`), so two new accounts made through real mailed codes, each laid out the way the
 * welcome screens do it (createWorkspace, startFreeManaged, applyStructure para), must hold:
 *  1. a web sign-up (first touch `/`): "Start here" at the root, marked `starter: web`, and none of the three notes
 *     new workspaces used to be given;
 *  2. a Tex sign-up (first touch `/texts`, channel `tex`): the same, marked `starter: tex`;
 *  3. an existing workspace gets nothing: a second layout is refused and the seeded staff persona's workspace,
 *     made before starters, has none.
 *  4. with `screenshots`, a third person who types their username on the real page and waits in the app sees the five
 *     folders and "Start here" arrive in the sidebar without reloading (Dev2, 2026-12-30: they did not);
 *  5. and "Start here" is open, with nothing pressed (Dev2, 2026-12-30);
 *  6. with `screenshots`, a folder unpacked from another app's export (notes, collection indexes and attachments, as Mem writes it) comes in
 *     through Settings, Storage, Import: every file lands, a note keeps its words, and a link in an index opens its
 *     note. /guides/moving-from-mem tells people to do exactly this.
 * With `screenshots`, each new workspace's starter is also shot at phone and desktop width.
 *
 * Everything it makes is removed at the end. Logs carry check names and the starter note's own words, never an
 * address, id, token or code.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { starterFiles, STARTERS } from "../packages/shared/src/starterNotes.cjs";
import { stagingSignInCode } from "./staging-sign-in-code.mjs";
import { deleteRunAccounts, reasonOf } from "./staging-run-accounts.mjs";
import { STAGING_STAFF as STAFF } from "./staging-staff.mjs";
import { needsAdmission } from "./staging-signup-channels.mjs";
import { gatewayLister, gatewayNoteReader } from "./gateway-read-note.mjs";

const staging = gatewayLister("https://mcp-staging.context.lc");
const readGatewayNote = gatewayNoteReader("https://mcp-staging.context.lc");

const AGENTMAIL = "https://api.agentmail.to/v0";
const APP = "https://staging.context.lc";
const MAIL_TIMEOUT_MS = 3 * 60 * 1000;

const deployment = process.env.STAGING_CONVEX_DEPLOYMENT;
const agentmailKey = process.env.AGENTMAIL_API_KEY;
const sharedInbox = (process.env.AGENTMAIL_INBOX ?? "").trim().toLowerCase();
const shots = process.env.SCREENSHOTS === "true" ? process.env.SCREENSHOT_DIR || "starter-shots" : null;
assert.equal(process.env.APP_ENV, "staging", "APP_ENV must be staging");
assert.ok(deployment && /^[a-z0-9-]+$/.test(deployment), "STAGING_CONVEX_DEPLOYMENT is required");
assert.ok(agentmailKey, "AGENTMAIL_API_KEY is required (GitHub staging environment)");
assert.ok(/^[^\s@+]+@[^\s@]+$/.test(sharedInbox), "AGENTMAIL_INBOX is required");

const CONVEX_URL = `https://${deployment}.convex.cloud`;
const ref = (name) => makeFunctionReference(name);
const client = () => new ConvexHttpClient(CONVEX_URL, { logger: false });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = randomBytes(4).toString("hex");
const failures = [];
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

async function agentmail(method, path) {
  const response = await fetch(`${AGENTMAIL}${path}`, { method, headers: { Authorization: `Bearer ${agentmailKey}` } });
  if (!response.ok) throw new Error(`AgentMail ${method}: ${response.status}`);
  return response.json();
}

async function waitForCode(email) {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  const box = encodeURIComponent(sharedInbox);
  while (Date.now() < deadline) {
    const list = await agentmail("GET", `/inboxes/${box}/messages?limit=50`);
    const hit = list.messages.find((m) => {
      const to = Array.isArray(m.to) ? m.to : [m.to];
      return to.some((entry) => String(entry ?? "").toLowerCase().includes(email)) && /is your Context code$/.test(m.subject ?? "");
    });
    const code = hit ? /^(\d{6}) /.exec(hit.subject)?.[1] : undefined;
    if (code) return code;
    await pause(4000);
  }
  throw new Error("no sign-in code mail arrived");
}

const signedIn = [];
let staff = null;

/** A brand-new account by mailed code, with the first touch its signed-in page would send, and no workspace yet. */
async function freshAccount(role, touchPath) {
  const [local, domain] = sharedInbox.split("@");
  const email = `${local}+ctx-e2e-${run}-${role}@${domain}`;
  const entered = await client().mutation(ref("functions/waitlist:enter"), { email, source: "homepage" });
  if (needsAdmission(entered)) {
    const rows = await staff.query(ref("functions/admin:listWaitlist"), { status: "waiting" });
    const row = rows.rows.find((r) => r.email === email);
    assert.ok(row, `the ${role}'s waitlist row is not in the staff Waitlist`);
    await staff.mutation(ref("functions/admin:admitWaitlist"), { ids: [row.id] });
  }
  const convex = client();
  await convex.action(ref("auth:signIn"), { provider: "email", params: { email } });
  const code = await waitForCode(email);
  const signed = await convex.action(ref("auth:signIn"), { provider: "email", params: { email, code } });
  assert.ok(signed.tokens?.token, `the ${role} could not sign in with the mailed code`);
  convex.setAuth(signed.tokens.token);
  signedIn.push({ convex, email });
  await convex.mutation(ref("functions/signupChannels:fromApp"), { touch: { path: touchPath } });
  return { convex, tokens: signed.tokens, handle: `e2es${role[0]}${run}` };
}

/** A fresh account laid out the way /welcome does it. */
async function freshWorkspace(role, touchPath) {
  const { convex, tokens, handle } = await freshAccount(role, touchPath);
  const { workspaceId } = await convex.mutation(ref("functions/workspaces:createWorkspace"), { slug: handle, displayName: `Sam ${role}`, kind: "personal" });
  // "Start fresh": our bucket. Staging may have provisioned it already (ALREADY_PREMIUM), which is the same start.
  // "Start fresh": our bucket. Staging makes a new workspace Premium, which refuses the free start
  // (ALREADY_PREMIUM); there the welcome card's press is choosing managed storage, as the seeded personas do.
  const premium = await convex.mutation(ref("functions/billing:startFreeManaged"), { workspaceId }).then(
    () => false,
    (error) => {
      if (error?.data?.code !== "ALREADY_PREMIUM") throw error;
      return true;
    },
  );
  if (premium) {
    await convex.mutation(ref("functions/billing:setEntitlements"), { workspaceId, managedStorage: true, fastSearch: false });
    await convex.mutation(ref("functions/billing:activateTestPremium"), { workspaceId }).catch((error) => {
      console.log(`      activateTestPremium: ${error?.data?.code ?? "error"}`);
    });
  }
  let ready = false;
  let binding = null;
  for (let i = 0; i < 90 && !ready; i++) {
    binding = await convex.query(ref("functions/storage:getStorageBinding"), { workspaceId });
    if (binding?.status === "error") throw new Error(`the ${role}'s storage failed: ${binding.errorCode ?? "unknown"}`);
    ready = binding?.status === "connected";
    if (!ready) await pause(2000);
  }
  assert.ok(ready, `the ${role}'s storage did not become ready (binding ${binding?.status ?? "none"}, premium ${premium})`);
  // As /welcome does: a bucket we made is laid out by provisioning itself (STRUCTURE_ALREADY_APPLIED), else asked here.
  await convex.mutation(ref("functions/workspaces:applyStructure"), { workspaceId, template: "para" }).then(
    () => console.log(`      the ${role}'s layout was asked for by applyStructure`),
    (error) => {
      if (error?.data?.code !== "STRUCTURE_ALREADY_APPLIED") throw error;
      console.log(`      the ${role}'s layout was written by managed provisioning (STRUCTURE_ALREADY_APPLIED)`);
    },
  );
  let index = null;
  for (let i = 0; i < 60 && index === null; i++) {
    index = await read(convex, workspaceId, "index.md");
    if (index === null) await pause(2000);
  }
  assert.ok(index, `the ${role}'s layout did not complete`);
  await pause(3000);
  return { role, convex, workspaceId, tokens, handle };
}

async function read(convex, workspaceId, path) {
  try {
    return await readGatewayNote(convex, { workspaceId, path });
  } catch (error) {
    if (error?.data?.code === "FILE_NOT_FOUND") return null;
    throw error;
  }
}

/** A note's body after its front matter, without line-end differences or trailing blanks. */
function body(text) {
  const normal = String(text ?? "").replace(/\r\n?/g, "\n");
  const cut = normal.startsWith("---\n") ? normal.indexOf("\n---", 4) : -1;
  const rest = cut === -1 ? normal : normal.slice(normal.indexOf("\n", cut + 4) + 1);
  return rest.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");
}

async function starters(ws) {
  const notes = {};
  for (const starter of STARTERS) notes[starter.id] = await read(ws.convex, ws.workspaceId, starter.path);
  return notes;
}

function expectLaid(label, notes, kind) {
  const laid = new Map(starterFiles(kind, { standardFolders: true }).map((file) => [file.key, file.body]));
  for (const starter of STARTERS) {
    const got = notes[starter.id];
    const want = laid.get(starter.path);
    if (want === undefined) {
      check(`${label}: no "${starter.title}"`, got === null);
      continue;
    }
    check(`${label}: "${starter.title}" laid as written`, got !== null && body(got.text) === body(want), got === null ? "missing" : "");
    if (got === null) continue;
    console.log(`      ${body(got.text).split("\n").join("\n      ")}`);
    check(`${label}: "${starter.title}" front matter says starter: ${kind}`, new RegExp(`^starter:\\s*${kind}\\s*$`, "m").test(got.text));
  }
}

/** A browser with this account signed in, as the app keeps a session. */
async function openSignedIn(tokens, viewport) {
  const require = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
  const { chromium } = require("@playwright/test");
  mkdirSync(shots, { recursive: true });
  const namespace = CONVEX_URL.replace(/[^a-zA-Z0-9]/g, "");
  // Playwright's own Chromium, or the runner's Chrome when that did not install (as deploy-preview.yml does).
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await context.addInitScript(([jwtKey, refreshKey, jwt, refresh]) => {
    if (!localStorage.getItem(jwtKey)) {
      localStorage.setItem(jwtKey, jwt);
      localStorage.setItem(refreshKey, refresh);
    }
  }, [`__convexAuthJWT_${namespace}`, `__convexAuthRefreshToken_${namespace}`, tokens.token, tokens.refreshToken]);
  return { browser, page: await context.newPage() };
}

const SIDEBAR = ["inbox", "projects", "areas", "resources", "archive", "Start here"];

/** Which of the new workspace's rows are drawn now. */
async function drawn(page) {
  const seen = [];
  for (const name of SIDEBAR) if (await page.getByTestId("explorer-tree").getByText(name, { exact: true }).first().isVisible().catch(() => false)) seen.push(name);
  return seen;
}

/** Type the username on the real page, wait in the app, and time each sidebar row; then reload and look again. */
async function walkFirstRun(role) {
  const { convex, tokens, handle } = await freshAccount(role, "/");
  const { browser, page } = await openSignedIn(tokens, { width: 1440, height: 900 });
  try {
    await page.goto(`${APP}/welcome`, { waitUntil: "domcontentloaded" });
    const name = page.getByTestId("welcome-name");
    const skip = page.getByText("Skip for now", { exact: true });
    let claimed = 0;
    let shown = "";
    for (const until = Date.now() + 150_000; Date.now() < until; ) {
      if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => {});
      else if (claimed === 0 && (await name.isVisible().catch(() => false))) {
        await name.fill(handle);
        const go = page.getByTestId("welcome-name-submit");
        await page.getByTestId("welcome-name-free").waitFor({ timeout: 10_000 }).catch(() => {});
        await page.screenshot({ path: `${shots}/${role}-username.png` });
        await go.click();
        claimed = Date.now();
      } else if (claimed > 0) {
        const rows = await drawn(page);
        if (rows.join() !== shown) console.log(`      ${((Date.now() - claimed) / 1000).toFixed(1)}s after Continue: ${rows.join(", ") || "none"}`);
        shown = rows.join();
        if (rows.length === SIDEBAR.length || Date.now() - claimed > 75_000) break;
      }
      await pause(400);
    }
    const live = await drawn(page);
    // The app opens on the note by itself (Dev2, 2026-12-30): its own words, in the page, with nothing pressed.
    const opened = await page.getByText("This is your space for notes", { exact: false }).first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
    console.log(`      ${((Date.now() - claimed) / 1000).toFixed(1)}s after Continue: "Start here" ${opened ? "is" : "is not"} open`);
    await page.screenshot({ path: `${shots}/${role}-sidebar.png` });
    const workspace = (await convex.query(ref("functions/workspaces:listMyWorkspaces"), {})).find((w) => w.kind === "personal");
    const binding = workspace ? await convex.query(ref("functions/storage:getStorageBinding"), { workspaceId: workspace.workspaceId }) : null;
    const held = workspace ? await staging.folder(convex, { workspaceId: workspace.workspaceId, path: "" }) : [];
    console.log(`      the server holds: ${held.map((entry) => entry.name).join(", ") || "nothing"} (missing ${JSON.stringify(binding?.scaffoldMissing ?? null)})`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await pause(12_000);
    console.log(`      after a reload: ${(await drawn(page)).join(", ") || "none"}`);
    await page.screenshot({ path: `${shots}/${role}-reloaded.png` });
    check("4 a new person sees the folders and the note arrive without reloading", live.length === SIDEBAR.length, `never drawn: ${SIDEBAR.filter((row) => !live.includes(row)).join(", ") || "none"}`);
    check("5 a new person's app opens on the note by itself", opened, "nothing opened it");
  } finally {
    await browser.close();
  }
}

const EXPORT = "mem-export";
const KITCHEN = "# Kitchen remodel\n\nPaint the cabinets green before the counters go in.\n\n![The plan](../attachments/plan.png)\n";

/** An unpacked export, laid out the way Mem's help page describes one (help.mem.ai/migration/save-a-copy). */
function memExport() {
  const root = join(mkdtempSync(join(tmpdir(), "import-")), EXPORT);
  for (const folder of ["notes", "collections", "attachments"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "notes", "Kitchen remodel.md"), KITCHEN);
  writeFileSync(join(root, "notes", "Paint colors.md"), "# Paint colors\n\nSage for the cabinets.\n");
  writeFileSync(join(root, "collections", "Home.md"), "# Home\n\n- [Kitchen remodel](<../notes/Kitchen remodel.md>)\n- [Paint colors](../notes/Paint%20colors.md)\n");
  copyFileSync(new URL("../infra/router/src/favicon-192.png", import.meta.url), join(root, "attachments", "plan.png"));
  return root;
}

/** Import that folder on the real Settings page, then follow a link from its index to a note. */
async function walkImport(ws) {
  const { browser, page } = await openSignedIn(ws.tokens, { width: 1440, height: 900 });
  const shoot = (name) => page.screenshot({ path: `${shots}/import-${name}.png` });
  const open = async (path) => {
    await page.goto(`${APP}/console/@${ws.handle}?note=${encodeURIComponent(path)}`, { waitUntil: "domcontentloaded" });
    await pause(8000);
  };
  try {
    await page.goto(`${APP}/console/@${ws.handle}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Skip for now", { exact: true }).click({ timeout: 15_000 }).catch(() => {});
    await page.goto(`${APP}/console/@${ws.handle}?settings=storage`, { waitUntil: "domcontentloaded" });
    const start = page.getByTestId("settings-vault-open");
    await start.waitFor({ timeout: 30_000 });
    await shoot("1-storage");
    await start.click();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("settings-vault-folder").click()]);
    await shoot("2-choices");
    await chooser.setFiles(memExport());
    await page.getByTestId("settings-vault-upload").waitFor({ timeout: 15_000 });
    await shoot("3-ready");
    await page.getByTestId("settings-vault-upload").click();
    const done = await page.getByText("Import complete", { exact: true }).waitFor({ timeout: 90_000 }).then(() => true, () => false);
    await shoot("4-done");
    check("6 an exported folder comes in through Settings", done, done ? "" : "the page never said Import complete");
    const all = await page.getByText("4 files uploaded", { exact: true }).isVisible().catch(() => false);
    check("6 every file in it lands", all, all ? "" : "some were skipped");
    const note = await read(ws.convex, ws.workspaceId, `Imports/${EXPORT}/notes/Kitchen remodel.md`);
    // Its picture is stored like a pasted one, so the embed names the stored copy. Nothing else may change.
    const kept = note !== null && body(note.text).replace(/\(paste-[0-9a-f]{16}\.[a-z]+\)/, "(../attachments/plan.png)") === body(KITCHEN);
    check("6 an imported note keeps its words", kept, note === null ? "missing" : kept ? "" : "changed");
    await open(`Imports/${EXPORT}/collections/Home.md`);
    await shoot("5-index");
    await page.getByText("Kitchen remodel", { exact: true }).last().click();
    const followed = await page.getByText("Paint the cabinets green", { exact: false }).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    await pause(4000);
    await shoot("6-note");
    check("6 a link in an imported index opens its note", followed, followed ? "" : "the note never opened");
    const drawn = await page.waitForFunction(() => [...document.querySelectorAll(".cm-lp-images img")].some((img) => img.naturalWidth > 0), null, { timeout: 20_000 }).then(() => true, () => false);
    await shoot("7-picture");
    check("6 an imported note's picture is drawn", drawn, drawn ? "" : "no picture on the page");
  } finally {
    await browser.close();
  }
}

async function screenshot(ws) {
  if (shots === null) return;
  try {
    for (const [size, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
      const { browser, page } = await openSignedIn(ws.tokens, viewport);
      try {
        // The console, not the home page: `/` is the public page even when signed in.
        await page.goto(`${APP}/console`, { waitUntil: "domcontentloaded" });
        await pause(8000);
        // The phone number's page comes first, and hid the note in every picture this took until 2026-12-30.
        await page.getByText("Skip for now", { exact: true }).click({ timeout: 4000 }).catch(() => {});
        await pause(6000);
        console.log(`      ${size} opened ${new URL(page.url()).pathname.replace(/@[^/]+/, "@<handle>")}`);
        for (const starter of STARTERS.slice(0, 1)) {
          await page.evaluate((path) => {
            history.pushState(null, "", `?note=${encodeURIComponent(path)}`);
            dispatchEvent(new PopStateEvent("popstate"));
          }, starter.path);
          await pause(4000);
          await page.screenshot({ path: `${shots}/${ws.role}-${size}-${starter.id}.png` });
        }
      } finally {
        await browser.close();
      }
    }
    console.log(`      screenshots of the ${ws.role}'s starter saved`);
  } catch (error) {
    console.log(`      screenshots of the ${ws.role} skipped: ${String(error?.message ?? error).slice(0, 200)}`);
  }
}

try {
  staff = client();
  const staffSigned = await staff.action(ref("auth:signIn"), { provider: "email", params: { email: STAFF, code: stagingSignInCode(STAFF) } });
  assert.ok(staffSigned.tokens?.token, "the staff persona could not sign in; run Seed Staging Personas");
  staff.setAuth(staffSigned.tokens.token);

  // Check 4 first: it is the one a person sees.
  if (shots !== null) await walkFirstRun("person").catch((error) => check("4 the real first run could be walked", false, reasonOf(error)));

  // Check 1: a web sign-up.
  const web = await freshWorkspace("web", "/");
  expectLaid("1 web sign-up", await starters(web), "web");
  await screenshot(web);
  if (shots !== null) await walkImport(web).catch((error) => check("6 the import could be walked", false, reasonOf(error)));

  // Check 2: a Tex sign-up.
  const tex = await freshWorkspace("tex", "/texts");
  expectLaid("2 Tex sign-up", await starters(tex), "tex");
  await screenshot(tex);

  // Check 3: an existing workspace gets nothing.
  let refused = false;
  try {
    await web.convex.mutation(ref("functions/workspaces:applyStructure"), { workspaceId: web.workspaceId, template: "para" });
  } catch (error) {
    refused = true;
    console.log(`      second layout refused: ${error?.data?.code ?? "error"}`);
  }
  check("3 a second layout of a laid-out workspace is refused", refused);
  const mine = await staff.query(ref("functions/workspaces:listMyWorkspaces"), {});
  const personal = mine.find((w) => w.kind === "personal" && w.role === "owner");
  if (personal) {
    const id = personal.workspaceId;
    const found = [];
    for (const starter of STARTERS) if ((await read(staff, id, starter.path)) !== null) found.push(starter.title);
    check("3 the staff persona's existing workspace has no starter notes", found.length === 0, found.join(", "));
  } else {
    console.log("      the staff persona has no personal workspace to read; skipped that half");
  }
} finally {
  const accountsGone = await deleteRunAccounts(signedIn, {
    run,
    staff,
    ref,
    listMail: async () => (await agentmail("GET", `/inboxes/${encodeURIComponent(sharedInbox)}/messages?limit=50`)).messages,
  });
  // A run that leaves accounts behind is a failed run, or nobody notices.
  if (!accountsGone) process.exitCode = 1;
  if (staff !== null) {
    const rows = await staff.query(ref("functions/admin:listWaitlist"), { status: "admitted" }).catch(() => ({ rows: [] }));
    const ours = rows.rows.filter((r) => r.email.includes(`+ctx-e2e-${run}-`)).map((r) => r.id);
    if (ours.length > 0) await staff.mutation(ref("functions/admin:removeFromWaitlist"), { ids: ours }).catch(() => {});
    await staff.action(ref("auth:signOut"), {}).catch(() => {});
  }
}

assert.deepEqual(failures, [], `failed: ${failures.join("; ")}`);
console.log("All starter-note checks passed.");
