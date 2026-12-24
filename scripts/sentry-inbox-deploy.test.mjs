/**
 * The incident inbox's deploy steps (`.github/workflows/deploy-sentry-worker.yml`), run as the workflow runs them with
 * a stub `pnpm`: PostHog is optional there, so a missing token or signing secret must neither stop the deploy nor
 * write an empty secret, and `POSTHOG_ERRORS_ENABLED=false` must reach the Worker (SUPA-256). Every value is fake.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const workflow = readFileSync(new URL("../.github/workflows/deploy-sentry-worker.yml", import.meta.url), "utf8");

function shell(name) {
  const section = workflow.split(`      - name: ${name}\n`)[1]?.split("\n      - name: ")[0];
  const script = section?.split("        run: |\n")[1];
  assert.ok(script, `${name} must have a run block`);
  return script.split("\n").map((line) => line.slice(10)).join("\n");
}

/** The step's shell, answering what it asked `pnpm` for: one line a call, with whatever was piped in. */
function run(name, env) {
  const dir = mkdtempSync(join(tmpdir(), "inbox-deploy-"));
  writeFileSync(join(dir, "pnpm"), '#!/bin/bash\nif [[ "$*" == *"secret put"* ]]; then echo "$* <- $(cat)"; else echo "$*"; fi\n', { mode: 0o755 });
  return execFileSync("bash", ["-c", shell(name)], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, ...env } });
}

test("the deploy passes PostHog's token and switch only when there is a token", () => {
  assert.equal(run("Deploy worker", { POSTHOG_PROJECT_TOKEN: "", POSTHOG_ERRORS_ENABLED: "" }), "exec wrangler deploy\n");
  assert.equal(run("Deploy worker", { POSTHOG_PROJECT_TOKEN: "phc_fake", POSTHOG_ERRORS_ENABLED: "" }),
    "exec wrangler deploy --var POSTHOG_PROJECT_TOKEN:phc_fake --var POSTHOG_ERRORS_ENABLED:true\n");
  const frames = { POSTHOG_ERRORS_ENABLED: "", ERROR_SOURCE_MAP: "worker.js/fake/1-9,12-40" };
  assert.match(run("Deploy worker", { ...frames, POSTHOG_PROJECT_TOKEN: "phc_fake" }), / --var ERROR_SOURCE_MAP:worker\.js\/fake\/1-9,12-40\n$/);
  assert.equal(run("Deploy worker", { ...frames, POSTHOG_PROJECT_TOKEN: "" }), "exec wrangler deploy\n");
  assert.match(run("Deploy worker", { POSTHOG_PROJECT_TOKEN: "phc_fake", POSTHOG_ERRORS_ENABLED: "false" }), /POSTHOG_ERRORS_ENABLED:false\n$/);
});

test("PostHog's secrets are written when set, and left alone, not emptied, when not", () => {
  const sentry = Object.fromEntries(["SENTRY_WEBHOOK_CLIENT_SECRET", "CONTEXT_MCP_REFRESH_TOKEN", "CONTEXT_MCP_CLIENT_ID",
    "CONTEXT_MCP_ENDPOINT", "SENTRY_PROJECT_SLUG", "SENTRY_INCIDENT_PREFIX"].map((name) => [name, `fake-${name}`]));
  const without = run("Sync worker secrets", { ...sentry, POSTHOG_WEBHOOK_SECRET: "", POSTHOG_PROJECT_ID: "" });
  assert.equal(without.match(/secret put/g).length, 6);
  assert.doesNotMatch(without, /secret put POSTHOG/);
  const both = run("Sync worker secrets", { ...sentry, POSTHOG_WEBHOOK_SECRET: "fake-signing", POSTHOG_PROJECT_ID: "1" });
  assert.match(both, /secret put POSTHOG_WEBHOOK_SECRET <- fake-signing\n/);
  assert.match(both, /secret put POSTHOG_PROJECT_ID <- 1\n/);
});
