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
 * With `screenshots`, each new workspace's starter is also shot at phone and desktop width.
 *
 * Everything it makes is removed at the end. Logs carry check names and the starter note's own words, never an
 * address, id, token or code.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { starterFiles, STARTERS } from "../packages/shared/src/starterNotes.cjs";
import { stagingSignInCode } from "./staging-sign-in-code.mjs";
import { deleteRunAccounts } from "./staging-run-accounts.mjs";
import { STAGING_STAFF as STAFF } from "./staging-staff.mjs";
import { needsAdmission } from "./staging-signup-channels.mjs";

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

/** A brand-new account by mailed code, with the first touch its signed-in page would send, laid out like /welcome. */
async function freshWorkspace(role, touchPath) {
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
  const handle = `e2es${role[0]}${run}`;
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
  return { role, convex, workspaceId, tokens: signed.tokens };
}

async function read(convex, workspaceId, path) {
  try {
    return await convex.action(ref("functions/files:readNote"), { workspaceId, path });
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

async function screenshot(ws) {
  if (shots === null) return;
  try {
    const require = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
    const { chromium } = require("@playwright/test");
    mkdirSync(shots, { recursive: true });
    const namespace = CONVEX_URL.replace(/[^a-zA-Z0-9]/g, "");
    // Playwright's own Chromium, or the runner's Chrome when that did not install (as deploy-preview.yml does).
    const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
    for (const [size, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
      await context.addInitScript(([jwtKey, refreshKey, jwt, refresh]) => {
        if (!localStorage.getItem(jwtKey)) {
          localStorage.setItem(jwtKey, jwt);
          localStorage.setItem(refreshKey, refresh);
        }
      }, [`__convexAuthJWT_${namespace}`, `__convexAuthRefreshToken_${namespace}`, ws.tokens.token, ws.tokens.refreshToken]);
      const page = await context.newPage();
      // The console, not the home page: `/` is the public page even when signed in.
      await page.goto(`${APP}/console`, { waitUntil: "domcontentloaded" });
      await pause(12_000);
      console.log(`      ${size} opened ${new URL(page.url()).pathname.replace(/@[^/]+/, "@<handle>")}`);
      for (const starter of STARTERS.slice(0, 1)) {
        await page.evaluate((path) => {
          history.pushState(null, "", `?note=${encodeURIComponent(path)}`);
          dispatchEvent(new PopStateEvent("popstate"));
        }, starter.path);
        await pause(4000);
        await page.screenshot({ path: `${shots}/${ws.role}-${size}-${starter.id}.png` });
      }
      await context.close();
    }
    await browser.close();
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

  // Check 1: a web sign-up.
  const web = await freshWorkspace("web", "/");
  expectLaid("1 web sign-up", await starters(web), "web");
  await screenshot(web);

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
