import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allowlistProblems,
  isNotFound,
  loadAllowlist,
  secretAllowlistFor,
  syncVariables,
  variablesFor,
} from "./secrets-sync-plan.mjs";

const cfg = {
  required: ["DEPLOY_KEY"],
  optional: ["STAGING_ONLY_KEY", "OTHER_KEY"],
  variables: { required: ["APP_ORIGIN"], optional: ["FLAG", "PROD_FLAG"] },
  onlyIn: { STAGING_ONLY_KEY: ["staging"], PROD_FLAG: ["production"] },
};

test("the real allowlist is well formed", () => {
  assert.deepEqual(allowlistProblems(loadAllowlist()), []);
});

test("AgentMail goes to staging and never to production", () => {
  const real = loadAllowlist();
  for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX"]) {
    assert.ok(secretAllowlistFor(real, "staging").optional.includes(name), `${name} in staging`);
    const production = secretAllowlistFor(real, "production");
    assert.ok(!production.optional.includes(name) && !production.required.includes(name), `${name} not in production`);
  }
});

test("no variable is written as a secret, in either environment", () => {
  const real = loadAllowlist();
  for (const env of ["staging", "production"]) {
    const secrets = secretAllowlistFor(real, env);
    for (const { name } of variablesFor(real, env)) {
      assert.ok(![...secrets.required, ...secrets.optional].includes(name), `${name} in ${env} secrets`);
    }
  }
});

test("nothing that grants access is a variable", () => {
  const real = loadAllowlist();
  const names = [...real.variables.required, ...real.variables.optional];
  for (const name of names) {
    assert.doesNotMatch(name, /SECRET|TOKEN|PASSWORD|PRIVATE|_DSN$|_P8$|CSC_|_API_KEY$|JWT|JWKS|DEPLOY_KEY/, name);
  }
});

test("secretAllowlistFor drops variables and other environments' names", () => {
  assert.deepEqual(secretAllowlistFor(cfg, "production"), { required: ["DEPLOY_KEY"], optional: ["OTHER_KEY"] });
  assert.deepEqual(secretAllowlistFor(cfg, "staging"), {
    required: ["DEPLOY_KEY"],
    optional: ["STAGING_ONLY_KEY", "OTHER_KEY"],
  });
  assert.throws(() => secretAllowlistFor(cfg, "both"), /unknown environment/);
});

test("variablesFor honours onlyIn and keeps required-ness", () => {
  assert.deepEqual(variablesFor(cfg, "staging"), [
    { name: "APP_ORIGIN", required: true },
    { name: "FLAG", required: false },
  ]);
  assert.deepEqual(
    variablesFor(cfg, "production").map((v) => v.name),
    ["APP_ORIGIN", "FLAG", "PROD_FLAG"],
  );
});

test("allowlistProblems catches a name in both lists and a bad onlyIn", () => {
  const problems = allowlistProblems({
    required: ["A"],
    variables: { optional: ["A"] },
    onlyIn: { B: ["staging"], A: ["prod"] },
  });
  assert.ok(problems.some((p) => p.includes("A is listed twice")));
  assert.ok(problems.some((p) => p.includes("onlyIn names B")));
  assert.ok(problems.some((p) => p.includes("unknown environment prod")));
});

test("only 1Password's not-found wording counts as absent", () => {
  assert.ok(isNotFound('"X" isn\'t an item in the "Context" vault'));
  assert.ok(isNotFound("item 'X' does not have a field 'production'"));
  assert.ok(!isNotFound("[ERROR] rate limit exceeded"));
});

function fakeIo({ vault = {}, github = [], live = {}, failing = new Set() } = {}) {
  const calls = { set: [], delete: [], logs: [], reads: [] };
  return {
    calls,
    io: {
      read: async (ref) => {
        calls.reads.push(ref);
        const name = ref.split("/")[3];
        if (failing.has(name)) throw Object.assign(new Error("x"), { stderr: "[ERROR] network" });
        if (!(name in vault)) throw Object.assign(new Error("x"), { stderr: `"${name}" isn't an item in the "Context" vault` });
        return vault[name];
      },
      listVariables: async () => github,
      getVariable: async (env, name) => (name in live ? live[name] : null),
      setVariable: async (env, name, value) => calls.set.push([env, name, value]),
      deleteVariable: async (env, name) => calls.delete.push([env, name]),
      log: (line) => calls.logs.push(line),
      sleep: async () => {},
    },
  };
}

test("writes every found variable for the environment, reading that environment's field", async () => {
  const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "https://example.test", FLAG: "on", PROD_FLAG: "x" } });
  const result = await syncVariables({ cfg, env: "staging", vault: "Context", io });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.set, [
    ["staging", "APP_ORIGIN", "https://example.test"],
    ["staging", "FLAG", "on"],
  ]);
  assert.deepEqual(calls.reads, ["op://Context/APP_ORIGIN/staging", "op://Context/FLAG/staging"]);
});

test("never prints a value", async () => {
  const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "VALUE-MARKER-1", FLAG: "VALUE-MARKER-2" } });
  await syncVariables({ cfg, env: "production", vault: "Context", io });
  assert.ok(!calls.logs.join("\n").includes("VALUE-MARKER"));
});

test("a missing required variable writes nothing at all", async () => {
  const { io, calls } = fakeIo({ vault: { FLAG: "on" } });
  const result = await syncVariables({ cfg, env: "staging", vault: "Context", io });
  assert.equal(result.ok, false);
  assert.deepEqual(result.missingRequired, ["APP_ORIGIN"]);
  assert.deepEqual(calls.set, []);
});

test("a read error is never an absence: retries, then writes nothing and prunes nothing", async () => {
  const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "o" }, github: ["FLAG"], failing: new Set(["FLAG"]) });
  const result = await syncVariables({ cfg, env: "staging", vault: "Context", prune: true, io });
  assert.equal(result.ok, false);
  assert.deepEqual(result.readErrors, ["FLAG"]);
  assert.equal(calls.reads.filter((r) => r.includes("/FLAG/")).length, 3);
  assert.deepEqual(calls.set, []);
  assert.deepEqual(calls.delete, []);
});

test("an absent optional variable is kept unless prune", async () => {
  const kept = fakeIo({ vault: { APP_ORIGIN: "o" }, github: ["FLAG"] });
  await syncVariables({ cfg, env: "staging", vault: "Context", io: kept.io });
  assert.deepEqual(kept.calls.delete, []);

  const pruned = fakeIo({ vault: { APP_ORIGIN: "o" }, github: ["FLAG"] });
  await syncVariables({ cfg, env: "staging", vault: "Context", prune: true, io: pruned.io });
  assert.deepEqual(pruned.calls.delete, [["staging", "FLAG"]]);
});

test("an empty vault field is an absence, not an empty variable", async () => {
  const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "o", FLAG: "" } });
  await syncVariables({ cfg, env: "staging", vault: "Context", io });
  assert.deepEqual(calls.set.map(([, name]) => name), ["APP_ORIGIN"]);
});

test("dry run writes and deletes nothing", async () => {
  const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "o" }, github: ["FLAG"] });
  const result = await syncVariables({ cfg, env: "staging", vault: "Context", dryRun: true, prune: true, io });
  assert.equal(result.ok, true);
  assert.equal(result.plan.length, 2);
  assert.deepEqual(calls.set, []);
  assert.deepEqual(calls.delete, []);
});

/*
 * 2026-12-01: a staging sync copied the vault's stale "false" over a working MAIL_CONNECT_ENABLED and
 * CALENDAR_CONNECT_ENABLED, and staging's Gmail and Calendar connects stopped. Turning a live switch off now
 * takes the run's override. Sabotage: `isSwitchOff` always false fails the first two tests here.
 */
const flagCfg = { secrets: {}, variables: { required: ["APP_ORIGIN"], optional: ["MAIL_CONNECT_ENABLED"] } };

test("a sync that would turn a live *_CONNECT_ENABLED switch off writes nothing, dry run or not", async () => {
  for (const dryRun of [false, true]) {
    const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "o", MAIL_CONNECT_ENABLED: "false" }, github: ["APP_ORIGIN", "MAIL_CONNECT_ENABLED"], live: { APP_ORIGIN: "o", MAIL_CONNECT_ENABLED: "true" } });
    const result = await syncVariables({ cfg: flagCfg, env: "staging", vault: "Context", dryRun, io });
    assert.equal(result.ok, false);
    assert.deepEqual(result.flagsOff, ["MAIL_CONNECT_ENABLED"]);
    assert.deepEqual(calls.set, []);
    assert.match(calls.logs.join("\n"), /Would turn off MAIL_CONNECT_ENABLED/);
  }
});

test("pruning a live switch is turning it off too", async () => {
  const { io, calls } = fakeIo({ vault: { APP_ORIGIN: "o" }, github: ["MAIL_CONNECT_ENABLED"], live: { MAIL_CONNECT_ENABLED: "true" } });
  const result = await syncVariables({ cfg: flagCfg, env: "staging", vault: "Context", prune: true, io });
  assert.equal(result.ok, false);
  assert.deepEqual(calls.delete, []);
});

test("the override writes it; a switch already off, or turned on, needs none; changes are named, values never", async () => {
  const off = fakeIo({ vault: { APP_ORIGIN: "o", MAIL_CONNECT_ENABLED: "false" }, github: ["MAIL_CONNECT_ENABLED"], live: { MAIL_CONNECT_ENABLED: "true" } });
  assert.equal((await syncVariables({ cfg: flagCfg, env: "staging", vault: "Context", allowFlagOff: true, io: off.io })).ok, true);
  assert.deepEqual(off.calls.set.at(-1), ["staging", "MAIL_CONNECT_ENABLED", "false"]);
  const on = fakeIo({ vault: { APP_ORIGIN: "o", MAIL_CONNECT_ENABLED: "true" }, github: ["APP_ORIGIN", "MAIL_CONNECT_ENABLED"], live: { APP_ORIGIN: "o", MAIL_CONNECT_ENABLED: "false" } });
  assert.equal((await syncVariables({ cfg: flagCfg, env: "staging", vault: "Context", io: on.io })).ok, true);
  assert.ok(on.calls.logs.includes("  SET     APP_ORIGIN (same)"));
  assert.ok(on.calls.logs.includes("  SET     MAIL_CONNECT_ENABLED (changes)"));
  const stays = fakeIo({ vault: { APP_ORIGIN: "o", MAIL_CONNECT_ENABLED: "false" }, github: ["MAIL_CONNECT_ENABLED"], live: { MAIL_CONNECT_ENABLED: "false" } });
  assert.equal((await syncVariables({ cfg: flagCfg, env: "staging", vault: "Context", io: stays.io })).ok, true);
});

// The preview environment takes only what a preview-bound job reads (2026-12-05). A required name
// nothing there reads made every preview sync stop on a vault field nobody had a preview value for.
test("every required secret the preview environment takes is read by a job bound to it", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const dir = new URL("../.github/workflows/", import.meta.url);
  const previewJobs = readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => readFileSync(new URL(name, dir), "utf8"))
    .filter((text) => /^\s+environment: preview\s*$/m.test(text))
    .join("\n");
  const unread = secretAllowlistFor(loadAllowlist(), "preview").required.filter(
    (name) => !new RegExp(`secrets\\.${name}\\b`).test(previewJobs),
  );
  assert.deepEqual(unread, [], "add these to onlyIn without preview");
});

// The same for variables (2026-12-07): a required variable the preview takes must be read by a
// preview-bound job and not be one convex-env.mjs sets on a preview itself. Seven that were neither
// kept the scheduled Secret names check red every day.
test("every required variable the preview environment takes is read by a job bound to it", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { EMULATED_GOOGLE } = await import("../packages/sandbox/src/convex-env.mjs");
  const dir = new URL("../.github/workflows/", import.meta.url);
  const previewJobs = readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => readFileSync(new URL(name, dir), "utf8"))
    .filter((text) => /^\s+environment: preview\s*$/m.test(text))
    .join("\n");
  const unneeded = variablesFor(loadAllowlist(), "preview")
    .filter(({ required }) => required)
    .map(({ name }) => name)
    .filter((name) => name in EMULATED_GOOGLE || !new RegExp(`vars\\.${name}\\b`).test(previewJobs));
  assert.deepEqual(unneeded, [], "add these to onlyIn without preview");
});

// A preview's Google is its emulators: convex-env.mjs sets the OAuth client itself and never copies one.
test("the preview environment never takes the real Google OAuth client secret", async () => {
  const { EMULATED_GOOGLE } = await import("../packages/sandbox/src/convex-env.mjs");
  assert.ok("GOOGLE_OAUTH_CLIENT_SECRET" in EMULATED_GOOGLE);
  const preview = secretAllowlistFor(loadAllowlist(), "preview");
  assert.ok(![...preview.required, ...preview.optional].includes("GOOGLE_OAUTH_CLIENT_SECRET"));
});

// Hand-set preview copies (2026-12-09): the eight keys a preview takes from staging have GitHub
// preview values from Nov 30 and no vault field. The sync must leave them out of the preview
// allowlist (the framework then never writes or prunes them), while the Secret names check still
// requires the preview environment to hold them.
test("handSetIn leaves a name out of that environment's sync but not out of what it must hold", () => {
  const cfg = { required: ["KEY_A", "KEY_B"], handSetIn: { KEY_A: ["preview"] } };
  assert.deepEqual(allowlistProblems(cfg), []);
  assert.deepEqual(secretAllowlistFor(cfg, "preview").required, ["KEY_B"]);
  assert.deepEqual(secretAllowlistFor(cfg, "preview", { handSet: true }).required, ["KEY_A", "KEY_B"]);
  assert.deepEqual(secretAllowlistFor(cfg, "staging").required, ["KEY_A", "KEY_B"]);
});

test("allowlistProblems refuses a handSetIn on a non-required name or an excluded environment", () => {
  const problems = allowlistProblems({
    required: ["KEY_A"],
    optional: ["KEY_B"],
    handSetIn: { KEY_A: ["preview"], KEY_B: ["preview"] },
    onlyIn: { KEY_A: ["staging"] },
  });
  assert.ok(problems.some((p) => p.includes("KEY_B, which is not a required secret")));
  assert.ok(problems.some((p) => p.includes("handSetIn.KEY_A names preview, which onlyIn keeps it out of")));
});

test("the preview sync asks the vault for no field it has no preview value for", () => {
  const preview = secretAllowlistFor(loadAllowlist(), "preview");
  for (const name of ["STORAGE_SECRET_ENCRYPTION_KEY", "GATEWAY_SECRET", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID",
    "TRANSCRIBE_WORKER_SECRET", "TRANSCRIBE_WORKER_URL", "PLUGIN_EGRESS_SECRET", "PLUGIN_EGRESS_URL"]) {
    assert.ok(!preview.required.includes(name) && !preview.optional.includes(name), name);
    assert.ok(secretAllowlistFor(loadAllowlist(), "preview", { handSet: true }).required.includes(name), name);
  }
});
