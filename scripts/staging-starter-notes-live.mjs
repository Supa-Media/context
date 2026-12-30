/**
 * The starter notes on a fresh workspace (SUPA-205), live against staging with real mail.
 *
 * Runs from `.github/workflows/starter-notes-staging.yml`. Staging lays the starters for every fresh sign-up
 * (`lib/workspaces/starters.ts`), so two new accounts made through real mailed codes, each laid out the way the
 * welcome screens do it (createWorkspace, startFreeManaged, applyStructure para), must hold:
 *  1. a web sign-up (first touch `/`): "Start here", "What I'm working on", "People" and "Ask Tex" at the root, in the web words;
 *  2. a Tex sign-up (first touch `/texts`, channel `tex`): the same notes, the three in Tex's words; then, after an about-note
 *     save through the gateway's `write` tool (the path Tex saves it by), "What I'm working on" and "People" hold
 *     only the lines marked as the person's own words (you said so, from your texts), nothing Tex noticed and
 *     nothing somebody else said;
 *  3. once the person edits "People" in the app, a later about save leaves it alone (and leaves the filled
 *     "What I'm working on" alone too: it is no longer the starter that was laid);
 *  4. an existing workspace gets nothing: a second layout is refused and the seeded staff persona's workspace,
 *     made before starters, has none.
 * With `screenshots`, each new workspace's starters are also shot at phone and desktop width.
 *
 * Every fact is a stand-in. Everything it makes is removed at the end. Logs carry check names, the starter notes'
 * own words (the approved starter text and the stand-in lines), never an address, id, token or code.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { renderStarter, STARTERS } from "../packages/shared/src/starterNotes.cjs";
import { stagingSignInCode } from "./staging-sign-in-code.mjs";
import { STAGING_STAFF as STAFF } from "./staging-staff.mjs";
import { needsAdmission } from "./staging-signup-channels.mjs";

const AGENTMAIL = "https://api.agentmail.to/v0";
const MCP = "https://mcp-staging.context.lc/mcp";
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
  signedIn.push(convex);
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
  const grant = await convex.action(ref("functions/agentGrant:mintConsoleGrant"), { workspaceId });
  return { role, convex, workspaceId, handle, mcpToken: grant.accessToken, tokens: signed.tokens };
}

async function read(convex, workspaceId, path) {
  try {
    return await convex.action(ref("functions/files:readNote"), { workspaceId, path });
  } catch (error) {
    if (error?.data?.code === "FILE_NOT_FOUND") return null;
    throw error;
  }
}

/** A note's body after its front matter, line ends and trailing blanks as the starter fill reads them. */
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
  for (const starter of STARTERS) {
    const got = notes[starter.id];
    const want = body(renderStarter(starter.id, kind));
    check(`${label}: "${starter.title}" laid in the ${kind} words`, got !== null && body(got.text) === want, got === null ? "missing" : "");
    if (got !== null) console.log(`      ${body(got.text).split("\n").join("\n      ")}`);
    if (got !== null) check(`${label}: "${starter.title}" front matter says starter: ${kind}`, new RegExp(`^starter:\\s*${kind}\\s*$`, "m").test(got.text));
  }
}

/** One `write` of the about note through the gateway, saying why when it does not go (HTTP status or JSON-RPC error). */
async function saveAbout(ws, lines) {
  let why = "";
  let expectedEtag;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    try {
      const response = await fetch(MCP, {
        method: "POST",
        headers: { Authorization: `Bearer ${ws.mcpToken}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write", arguments: { path: "tex/about.md", content: lines.join("\n") + "\n", ...(expectedEtag ? { expected_etag: expectedEtag } : {}) } } }),
        signal: AbortSignal.timeout(120_000),
      });
      const text = await response.text();
      const body = (() => { try { return JSON.parse(text); } catch { return null; } })();
      const result = body?.result;
      const words = (result?.content ?? []).map((block) => block?.text ?? "").join("\n");
      if (response.ok && result && result.isError !== true) {
        await pause(3000);
        return;
      }
      why = `HTTP ${response.status} after ${Date.now() - started} ms: ${(body?.error?.message ?? words ?? text).slice(0, 300)}`;
      // A second save of an existing about note names the version it replaces, as Tex's does.
      expectedEtag = /current etag (\S+?)\)/.exec(words)?.[1] ?? expectedEtag;
    } catch (error) {
      why = `${error?.name ?? "error"} after ${Date.now() - started} ms`;
    }
    console.log(`      about save attempt ${attempt} did not go: ${why}`);
  }
  assert.fail(`the about-note save was refused: ${why}`);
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
      for (const starter of STARTERS) {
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
    console.log(`      screenshots of the ${ws.role}'s starters saved`);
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

  // Check 2: a Tex sign-up, laid in Tex's words and filled from the person's own lines only.
  const tex = await freshWorkspace("tex", "/texts");
  expectLaid("2 Tex sign-up", await starters(tex), "tex");
  const firstAbout = [
    "# About you",
    "",
    "## Working on",
    "- Bake sale at the school on Saturday (you said so)",
    "- Training for the 10k in March (from your texts)",
    "- Probably wants a new job (Tex noticed)",
    "- Planning Ada's birthday dinner (Ada said so)",
    "- An unmarked line",
    "",
    "## People",
    "- Ada, runs the bake sale with you (you said so)",
    "- Jon, your manager (from your texts)",
    "- Lin is probably your sister (Tex noticed)",
    "- Kim, Ada's cousin (Ada said so)",
    "",
    "## Food",
    "- Likes noodles (you said so)",
  ];
  await saveAbout(tex, firstAbout);
  const filled = await starters(tex);
  const workWant = ["What you have told Tex so far. Change anything that is wrong.", "", "- [ ] Bake sale at the school on Saturday", "- [ ] Training for the 10k in March"].join("\n");
  const peopleWant = ["The people you have mentioned to Tex.", "", "- Ada, runs the bake sale with you", "- Jon, your manager"].join("\n");
  check("2 about save: \"What I'm working on\" holds only the person's own lines", body(filled.work?.text) === workWant);
  console.log(`      ${body(filled.work?.text).split("\n").join("\n      ")}`);
  check("2 about save: \"People\" holds only the person's own lines", body(filled.people?.text) === peopleWant);
  console.log(`      ${body(filled.people?.text).split("\n").join("\n      ")}`);
  check("2 about save: \"Ask Tex\" unchanged", body(filled.ask?.text) === body(renderStarter("ask", "tex")));
  await screenshot(tex);

  // Check 3: the person edits People in the app; a later about save leaves both filled or edited starters alone.
  const edited = `${filled.people.text.replace(/\s+$/, "")}\n- Sol, my neighbour\n`;
  await tex.convex.action(ref("functions/files:writeNote"), { workspaceId: tex.workspaceId, path: "People.md", text: edited, expectedEtag: filled.people.etag });
  const beforeSecond = await starters(tex);
  // The whole note again with one new own-words line under each heading: the about note refuses a save that drops lines.
  const secondAbout = [...firstAbout];
  secondAbout.splice(secondAbout.indexOf("## People"), 0, "- Painting the kitchen (you said so)");
  secondAbout.splice(secondAbout.indexOf("## Food"), 0, "- Bo, the new coach (you said so)");
  await saveAbout(tex, secondAbout);
  const after = await starters(tex);
  check("3 later about save: the edited \"People\" is left alone", body(after.people?.text) === body(beforeSecond.people?.text) && body(after.people?.text).includes("Sol, my neighbour"));
  check("3 later about save: the filled \"What I'm working on\" is left alone", body(after.work?.text) === body(beforeSecond.work?.text));

  // Check 4: an existing workspace gets nothing.
  let refused = false;
  try {
    await web.convex.mutation(ref("functions/workspaces:applyStructure"), { workspaceId: web.workspaceId, template: "para" });
  } catch (error) {
    refused = true;
    console.log(`      second layout refused: ${error?.data?.code ?? "error"}`);
  }
  check("4 a second layout of a laid-out workspace is refused", refused);
  const mine = await staff.query(ref("functions/workspaces:listMyWorkspaces"), {});
  const personal = mine.find((w) => w.kind === "personal" && w.role === "owner");
  if (personal) {
    const id = personal.workspaceId;
    const found = [];
    for (const starter of STARTERS) if ((await read(staff, id, starter.path)) !== null) found.push(starter.title);
    check("4 the staff persona's existing workspace has no starter notes", found.length === 0, found.join(", "));
  } else {
    console.log("      the staff persona has no personal workspace to read; skipped that half");
  }
} finally {
  for (const convex of [...signedIn].reverse()) {
    await convex.mutation(ref("functions/account:deleteAccount"), {}).catch((error) => console.log(`  could not delete a run account: ${String(error.message).slice(0, 120)}`));
  }
  if (staff !== null) {
    const rows = await staff.query(ref("functions/admin:listWaitlist"), { status: "admitted" }).catch(() => ({ rows: [] }));
    const ours = rows.rows.filter((r) => r.email.includes(`+ctx-e2e-${run}-`)).map((r) => r.id);
    if (ours.length > 0) await staff.mutation(ref("functions/admin:removeFromWaitlist"), { ids: ours }).catch(() => {});
    await staff.action(ref("auth:signOut"), {}).catch(() => {});
  }
  console.log(`  cleaned up run ${run}`);
}

assert.deepEqual(failures, [], `failed: ${failures.join("; ")}`);
console.log("All starter-note checks passed.");
