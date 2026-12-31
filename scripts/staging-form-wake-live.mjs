/**
 * Forms A3 against the live staging stack, end to end: an answer submitted to a form through the gateway wakes the
 * owner's Tex (docs/decisions/forms/form-wakes.md).
 *
 * Runs from `.github/workflows/form-wake-live-staging.yml`, in two steps so each secret is on one step only:
 *
 *   node scripts/staging-form-wake-live.mjs run    (CONVEX_DEPLOY_KEY: issues the persona's sign-in code)
 *     Signs in as the seeded alpha persona (docs/staging.md) on its personal workspace, the way
 *     scripts/staging-cli-live.mjs does, and drives tools through the CLI's own MCP client: `create_form` writes a
 *     form note named for this run, `<name>.md`, whose answers are `forms/<name>/<name>.csv` (the only path a wake
 *     goes for), `write_note` writes its playbook `forms/<name>/<name>.playbook.md` with `mode: none` so Tex, if it
 *     runs, texts nothing, and a `.csv` no form names at a path of its own. Then `submit_form` once, with fake values,
 *     waits out the 2-minute window and a grace, and archives everything the run made, revokes its grant and signs
 *     out, whatever happened. It writes only the run's timings to `FORM_WAKE_STATE`.
 *
 *   node scripts/staging-form-wake-live.mjs logs   (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: read-only here)
 *     Reads Workers Observability for context-mcp-staging and context-agent-staging over the run's window, keeping
 *     only event, outcome, rows, batched, reason and why (scripts/staging-form-wake-logs.mjs), and judges: the
 *     gateway logged one `form_rows_wake outcome=sent rows=1`, Tex logged `form_rows_in outcome=queued`, and the
 *     sheet no form names woke nothing.
 *
 * Staging only: it refuses any APP_ENV but staging and any endpoint but staging's. It prints step names, timings and
 * pass or fail; never a path, id, row value, code or token.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gatewayMover } from "./gateway-read-note.mjs";
import { describe, judge, readService } from "./staging-form-wake-logs.mjs";

const ENDPOINT = "https://mcp-staging.context.lc/mcp";
/** Staging's seeded alpha persona (docs/staging.md). */
const PERSONA = `${"alpha"}@supa.media`;
/** The flush window (`FORM_WINDOW_MS`), plus a grace for the alarm and the TEXTING call. */
const WINDOW_MS = 120_000;
const GRACE_MS = 45_000;
/** How long the log step keeps asking Observability, which lags behind the Worker by a minute or so. */
const LOG_WAIT_MS = 5 * 60_000;
const LOG_POLL_MS = 20_000;

const mode = process.argv[2];
assert.ok(mode === "run" || mode === "logs", "usage: staging-form-wake-live.mjs run|logs");
assert.equal(process.env.APP_ENV, "staging", "APP_ENV must be staging");
assert.equal(process.env.CONTEXT_ENDPOINT ?? ENDPOINT, ENDPOINT, "this run only talks to staging's gateway");
const statePath = process.env.FORM_WAKE_STATE || join(process.env.RUNNER_TEMP || tmpdir(), "form-wake-live.json");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pass = (label, started) => console.log(`PASS  ${label}${started ? ` (${Math.round((Date.now() - started) / 1000)} s)` : ""}`);

if (mode === "run") await run();
else await logs();

async function run() {
  const deployment = process.env.STAGING_CONVEX_DEPLOYMENT;
  assert.ok(deployment && /^[a-z0-9-]+$/.test(deployment), "STAGING_CONVEX_DEPLOYMENT is required");
  const home = await mkdtemp(join(tmpdir(), "context-form-wake-"));
  process.env.HOME = home;
  process.env.CONTEXT_CONFIG = join(home, ".context", "config.json");
  process.env.CONTEXT_HOOK_CONFIG = join(home, ".context", "credentials.json");
  delete process.env.CONTEXT_ENDPOINT;

  const { ConvexHttpClient } = await import("convex/browser");
  const { makeFunctionReference } = await import("convex/server");
  const { stagingSignInCode } = await import("./staging-sign-in-code.mjs");
  const commands = await import("../plugins/context/src/commands.js");
  const { callTool } = await import("../plugins/context/src/mcp.js");
  const ref = (name) => makeFunctionReference(name);
  const convex = new ConvexHttpClient(`https://${deployment}.convex.cloud`, { logger: false });
  const quiet = () => {};

  // Unique per run, never inside forms/ itself: the form is `<name>.md`, its answers `forms/<name>/<name>.csv`.
  const name = `form-wake-${process.env.GITHUB_RUN_ID || "local"}-${randomBytes(3).toString("hex")}`;
  const form = `${name}.md`;
  const csv = `forms/${name}/${name}.csv`;
  const playbook = `forms/${name}/${name}.playbook.md`;
  const strayName = `${name}-unnamed`;
  const stray = `forms/${strayName}/${strayName}.csv`;
  const made = [];
  const state = { startedAt: Date.now() };
  let grantClientId = null;
  let personalWorkspaceId = null;
  let token = null;
  const tool = async (tool, args) => {
    const answer = await callTool({ url: ENDPOINT, token, name: tool, args: { ...args }, timeoutMs: 30_000 });
    assert.ok(answer, `${tool}: no answer from the gateway`);
    assert.equal(answer.isError, false, `${tool} was refused`);
    return answer.text;
  };

  try {
    let started = Date.now();
    const signed = await convex.action(ref("auth:signIn"), { provider: "email", params: { email: PERSONA, code: stagingSignInCode(PERSONA) } });
    assert.ok(signed.tokens?.token, "persona sign-in failed");
    convex.setAuth(signed.tokens.token);
    const mine = await convex.query(ref("functions/workspaces:listMyWorkspaces"), {});
    const personal = mine.find((entry) => entry.kind === "personal");
    assert.ok(personal, "the persona has no personal workspace; run Seed Staging Personas");
    personalWorkspaceId = personal.workspaceId;
    await commands.login({
      endpoint: ENDPOINT,
      log: quiet,
      openBrowser: async (href) => {
        const begun = await fetch(href, { redirect: "manual" });
        const requestId = new URL(begun.headers.get("location") || "", ENDPOINT).searchParams.get("request_id");
        assert.ok(requestId, `the gateway did not redirect to a consent screen (${begun.status})`);
        const { redirectTo } = await convex.action(ref("functions/authorizations:approveAuthorization"), { requestId, workspaceId: personal.workspaceId });
        await fetch(redirectTo);
      },
    });
    const record = JSON.parse(await readFile(process.env.CONTEXT_HOOK_CONFIG, "utf8")).endpoints?.[ENDPOINT];
    assert.ok(record?.refreshToken, "login stored no credential");
    grantClientId = record.clientId;
    token = await commands.accessTokenFor({ endpoint: ENDPOINT });
    assert.ok(token, "no access token after login");
    pass("signed in as the persona on its personal workspace, through the CLI's OAuth login", started);

    started = Date.now();
    made.push(form, csv);
    await tool("create_form", {
      path: form,
      title: "Form wake check",
      intro: "A staging check of form wakes. Fake answers only.",
      responses: csv,
      fields: [{ name: "answer", type: "line", max: 80, required: true }],
      summary: "Staging form-wake check",
    });
    made.push(playbook);
    await tool("write_note", {
      path: playbook,
      content: ["# Playbook", "", "mode: none", "", "A staging check. Do nothing: text nobody, change nothing, and answer SKIP.", ""].join("\n"),
      summary: "Staging form-wake check playbook",
    });
    pass("create_form wrote the form and its answers sheet; write_note wrote its playbook (mode: none)", started);

    // A sheet at an A3-shaped path that no form names, with two rows, so a wake from it would also count 2.
    started = Date.now();
    made.push(stray);
    await tool("write_note", {
      path: stray,
      content: "Id,By,At:date,answer\nr-0000a001,@fake,2026-12-04T15:00Z,fake one\nr-0000a002,@fake,2026-12-04T15:00Z,fake two\n",
      summary: "Staging form-wake check: a sheet no form names",
    });
    state.strayAt = Date.now();
    pass("write_note saved a .csv no form names", started);

    started = Date.now();
    const submitted = await tool("submit_form", { path: form, values: [{ field: "answer", value: "fake answer" }] });
    // assert.ok, not assert.match: a failed match would print the gateway's answer, paths and all.
    assert.ok(/submitted: r-[0-9a-f]{8}/.test(submitted), "submit_form did not say which row it wrote");
    state.submittedAt = Date.now();
    pass("submit_form recorded one fake answer through the gateway", started);

    // The form note must still name the sheet when the alarm runs, so nothing is archived before the window closes.
    started = Date.now();
    await sleep(WINDOW_MS + GRACE_MS);
    state.waitedUntil = Date.now();
    pass("waited out the 2-minute window and a grace", started);
    state.ran = true;
  } finally {
    // Archive what this run made, whatever happened, then revoke the grant and sign out.
    let archived = 0;
    for (const path of made) {
      const viaGateway = token ? await callTool({ url: ENDPOINT, token, name: "archive_note", args: { path }, timeoutMs: 30_000 }).catch(() => null) : null;
      if (viaGateway && !viaGateway.isError) {
        archived += 1;
        continue;
      }
      if (personalWorkspaceId) {
        const ok = await gatewayMover(new URL(ENDPOINT).origin)
          .archive(convex, { workspaceId: personalWorkspaceId, path })
          .then(() => true)
          .catch(() => false);
        if (ok) archived += 1;
      }
    }
    console.log(`  archived ${archived} of ${made.length} things this run made`);
    await commands.logout({ endpoint: ENDPOINT, log: quiet }).catch(() => {});
    if (grantClientId) {
      let revoked = 0;
      for (const workspace of await convex.query(ref("functions/workspaces:listMyWorkspaces"), {}).catch(() => [])) {
        const grants = await convex.query(ref("functions/grants:listGrants"), { workspaceId: workspace.workspaceId }).catch(() => []);
        for (const grant of grants.filter((entry) => entry.clientId === grantClientId && entry.status !== "revoked")) {
          await convex
            .mutation(ref("functions/grants:revokeGrant"), { grantId: grant.grantId })
            .then(() => (revoked += 1))
            .catch(() => {});
        }
      }
      console.log(`  revoked ${revoked} grant(s) this run made`);
    }
    await convex.action(ref("auth:signOut"), {}).catch(() => {});
    // Timings only: no path, name or id.
    await writeFile(statePath, JSON.stringify(state));
  }
  console.log("\nRUN DONE: the log step judges the wake");
}

async function logs() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  assert.ok(accountId && token, "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for the log step");
  const state = JSON.parse(await readFile(statePath, "utf8").catch(() => "{}"));
  assert.ok(state.ran === true && Number.isFinite(state.submittedAt), "the run step did not finish, so there is no wake to judge");
  const from = state.startedAt - 30_000;
  const deadline = Date.now() + LOG_WAIT_MS;
  let verdict = null;
  let gateway = null;
  let agent = null;
  for (;;) {
    const to = Date.now();
    gateway = await readService({ service: "context-mcp-staging", from, to, accountId, token });
    agent = await readService({ service: "context-agent-staging", from, to, accountId, token });
    verdict = judge({ gateway, agent, submittedAt: state.submittedAt, windowMs: WINDOW_MS });
    // Both lines in: wait one more poll so a late second wake (the unnamed sheet's) is seen too.
    if (verdict.wake && verdict.received) {
      await sleep(LOG_POLL_MS);
      gateway = await readService({ service: "context-mcp-staging", from, to: Date.now(), accountId, token });
      agent = await readService({ service: "context-agent-staging", from, to: Date.now(), accountId, token });
      verdict = judge({ gateway, agent, submittedAt: state.submittedAt, windowMs: WINDOW_MS });
      break;
    }
    if (Date.now() > deadline) break;
    await sleep(LOG_POLL_MS);
  }
  console.log(`  context-mcp-staging: ${gateway.total} events in the window`);
  for (const line of gateway.lines.filter((entry) => entry.picked.event.startsWith("form_"))) console.log(`    ${new Date(line.at).toISOString()} ${describe(line.picked)}`);
  console.log(`  context-agent-staging: ${agent.total} events in the window`);
  for (const line of agent.lines.filter((entry) => entry.picked.event.startsWith("form_"))) console.log(`    ${new Date(line.at).toISOString()} ${describe(line.picked)}`);
  if (verdict.wake) pass(`(a) the gateway sent one wake, ${describe(verdict.wake.picked)}, ${Math.round((verdict.wake.at - state.submittedAt) / 1000)} s after the submit`);
  if (verdict.received) pass(`(b) staging's Tex queued it, ${describe(verdict.received.picked)}`);
  if (!verdict.ok) {
    for (const failure of verdict.failures) console.log(`FAIL  ${failure}`);
    process.exit(1);
  }
  pass("(c) the sheet no form names woke nothing");
  console.log("\nALL PASS");
}
