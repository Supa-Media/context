/**
 * The incident inbox's deploy steps (`.github/workflows/deploy-sentry-worker.yml`), run as the workflow runs them with
 * a stub `pnpm`: PostHog is optional there, so a missing token must not stop the deploy, and
 * `POSTHOG_ERRORS_ENABLED=false` must reach the Worker (SUPA-256). Every value is fake.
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
  assert.match(run("Deploy worker", { POSTHOG_PROJECT_TOKEN: "phc_fake", POSTHOG_ERRORS_ENABLED: "false" }), /POSTHOG_ERRORS_ENABLED:false\n$/);
});

