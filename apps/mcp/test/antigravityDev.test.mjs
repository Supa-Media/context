import { egressPlan } from "../../../infra/bot-runner/src/egressPlan.js";
import test from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { matchesRepositories } from "../src/botRunner/github.js";

async function gate(change = {}) {
  const scoped = [];
  let ended = 0;
  const props = { runs_on: "cloudflare", harness: "antigravity", model: "fixture", billing: "subscription",
    antigravity_account: "a".repeat(36), environment: "bot-dev", ...change.props };
  const body = { workspaceId: "ws", owner: "@nora", bot: "ledger", inject: true, antigravity: true, ...change.body };
  const response = await serveRunnerGate(new Request("https://fixture.invalid/runner/start", {
    method: "POST", body: JSON.stringify(body),
  }), { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "team" }, {
    controlPlane: {
      botRunGrant: async () => ({ grant: { accessToken: "fixture" } }),
      botRunEnd: async () => { ended++; },
    },
    resolve: async () => ({ workspaceId: "ws", workspaceSlug: "team", flags: [], ...change.session }),
    openStore: async () => ({}), attach() {},
    findCard: async () => ({ props, path: "bots/nora/ledger/about.md", owner: "@nora", name: "Ledger", mine: change.mine ?? true }),
    openChatGPT: async () => change.noChatGPT ? null : ({
      billing: "subscription", token: "synthetic-codex", codexAccount: "synthetic-account", route: "NO_CONSTRAINT",
    }),
    openKey: async () => ({ billing: "subscription", token: "synthetic" }),
    bind: async () => ({ ok: true }), openGoogle: async () => change.noProfile ? null : {},
    readNote: async (_store, _scope, path) => path === "bots/nora/environments/bot-dev.md" && !change.missing ?
      { content: [{ type: "text", text: [
        "header\n", "---", `network: ${change.network ?? "allowlist"}`, "hosts: [example.invalid]",
        change.repo === null ? "" : "repos: [" + (change.repo ?? "org/site") + "]", "---",
        "## Setup", "~~~bash", "echo fixture", "~~~", "## Variables", "~~~", "FOO=example", "~~~",
      ].join("\n") }] } : { isError: true },
    openSecrets: async () => [{ host: "service.invalid", header: "Authorization", value: "synthetic" }],
    extraSecrets: async (_store, _card, settings) => {
      scoped.push(settings.repos);
      return change.denied || settings.repos?.length === 0 ? [] : ["github.com", "api.github.com"].map(host => ({ host, header: "Authorization", value: "synthetic" }));
    },
  });
  return { ...await response.json(), scoped, ended };
}

test("Google requests just the selected repositories and never an installation-wide fallback", async () => {
  const granted = await gate();
  assert.equal(granted.run?.dev, undefined, granted.skip);
  assert.deepEqual(granted.scoped, [["org/site"]]);
  assert.deepEqual(granted.run.environment.repos, ["org/site"]);
  assert.equal(granted.run.environment.setup, "echo fixture");
  assert.deepEqual(granted.run.environment.variables, { FOO: "example" });
  assert.equal(granted.ended, 0);
  for (const change of [{ repo: null }, { repo: "" }]) {
    const ordinary = await gate(change);
    assert.deepEqual(ordinary.scoped, []);
    assert.equal(ordinary.run.dev, undefined);
    assert.deepEqual(ordinary.run.environment, {
      network: "allowlist", hosts: ["example.invalid"], repos: [], setup: "echo fixture", variables: { FOO: "example" },
    });
    assert.deepEqual(ordinary.run.secrets.map(s => s.host).sort(), ["mcp.context.lc", "service.invalid"]);
    assert.deepEqual(Object.keys(ordinary.run.env), ["CONTEXT_TOKEN"]);
  }
});

test("Google refuses ineligible sessions, invalid environments and missing repo grants", async () => {
  for (const change of [{ mine: false }, { session: { workspaceId: "other" } }, { session: { workspaceSlug: "other" } },
    { body: { antigravity: false } }, { body: { inject: false } }, { noProfile: true }, { missing: true },
    { repo: "../bad/path" }, { denied: true }]) {
    const answer = await gate(change);
    assert.equal(answer.run, undefined);
    assert.equal(answer.ended, 1);
    if (!change.denied) assert.deepEqual(answer.scoped, []);
  }
});

test("GitHub scope requires an exact owner and repository match", () => {
  const repo = { full_name: "Org/site" };
  assert.ok(matchesRepositories(["org/site"], [repo]));
  for (const rows of [undefined, [], [{ full_name: "other/site" }], [repo, repo]])
    assert.equal(matchesRepositories(["org/site"], rows), false);
});

test("Claude Code, Codex and Google gateway results produce the same project network policy", async () => {
  for (const network of ["none", "allowlist", "full"]) {
    for (const repo of [null, "org/site"]) {
      const google = await gate({ repo, network });
      const claude = await gate({ repo, network, props: { harness: "claude-code", model: "claude-sonnet-5-5" } });
      const codex = await gate({ repo, network, props: { harness: "codex", model: "gpt-5.4" }, body: { codex: true } });
      assert.ok(codex.run, codex.skip);
      assert.deepEqual(codex.run.environment, google.run.environment);
      assert.equal(codex.run.profile, undefined);
      assert.doesNotMatch(JSON.stringify(codex.run.env), /synthetic/);
      const codexPlan = egressPlan(codex.run);
      assert.ok(codexPlan.intercepts.some(i => i.host === "chatgpt.com" && i.props.codexAccount === "synthetic-account"));
      codexPlan.intercepts = codexPlan.intercepts.filter(i => i.host !== "chatgpt.com");
      assert.deepEqual(codexPlan, egressPlan(google.run));
      assert.ok(google.run, google.skip);
      assert.ok(claude.run, claude.skip);
      assert.deepEqual(google.run.environment, claude.run.environment);
      const expected = egressPlan(claude.run);
      assert.ok(expected.intercepts.some(i => i.host === "api.anthropic.com"));
      expected.intercepts = expected.intercepts.filter(i => i.host !== "api.anthropic.com");
      assert.deepEqual(egressPlan(google.run), expected);
    }
  }
  const unconfigured = await gate({ props: { environment: "" } });
  assert.equal(unconfigured.run.environment, null);
  assert.deepEqual(unconfigured.scoped, []);
});

test("Codex rejects a missing connection or incompatible runner before repository grants", async () => {
  for (const body of [{ codex: false }, { codex: true }]) {
    const result = await gate({ props: { harness: "codex", model: "gpt-5.4" }, body, noChatGPT: body.codex });
    assert.equal(result.skip, "codex unavailable");
    assert.equal(result.ended, 1);
    assert.deepEqual(result.scoped, []);
  }
});

test("gateway reports credential failures using only fixed stage fields", async t => {
  const events = [];
  t.mock.method(console, "log", line => {
    const event = JSON.parse(line);
    if (event.event === "run_stage") events.push(event);
  });
  for (const harness of ["antigravity", "codex"]) {
    const result = await gate(harness === "codex"
      ? { props: { harness, model: "gpt-5.4" }, body: { codex: true }, noChatGPT: true }
      : { noProfile: true });
    assert.equal(result.ended, 1);
    const auth = { worker: "gateway", event: "run_stage", harness, stage: "authenticate" };
    assert.deepEqual(events.splice(0), [
      { ...auth, outcome: "started", reason: "opening_credential" },
      { ...auth, outcome: "failed", reason: "credential_unavailable" },
    ]);
  }
});

test("switching a fleet bot never changes the repository grant", async () => {
  for (const [harness, model] of [["claude-code", "claude-sonnet-5-5"], ["codex", "gpt-5.4"], ["antigravity", "fixture"]]) {
    const config = { props: { harness, model }, body: { codex: true } };
    const missing = await gate({ ...config, props: { ...config.props, environment: "" } });
    assert.deepEqual(missing.scoped, [], harness);
    assert.ok(missing.run, harness);
    assert.equal(missing.run.secrets.some(s => s.host.endsWith("github.com")), false);
    const denied = await gate({ ...config, denied: true });
    assert.equal(denied.skip, "repository unavailable", harness);
    assert.equal(denied.ended, 1);
    assert.deepEqual(denied.scoped, [["org/site"]]);
  }
});

test("Antigravity falls back to Codex on GPT-6.1 Terra when it can't run, and only with a ChatGPT sign-in", async () => {
  const codex = { body: { codex: true } };
  // Ready: the card's own harness runs, and the runner learns it has a fallback.
  const own = await gate(codex);
  assert.equal(own.run.harness, "antigravity");
  assert.equal(own.run.backup, true);
  assert.equal(own.run.fallback, undefined);
  for (const change of [{ noProfile: true }, { body: { antigravity: false } }, { session: { workspaceSlug: "other" } }, { body: { fallback: true } }]) {
    const answer = await gate({ ...change, body: { codex: true, ...change.body } });
    assert.equal(answer.run?.harness, "codex", answer.skip);
    assert.equal(answer.run.model, "gpt-6.1-terra");
    assert.equal(answer.run.fallback, true);
    assert.equal(answer.run.profile, undefined);
    assert.ok(answer.run.secrets.some((s) => s.value.includes("synthetic-codex")));
    assert.equal(answer.ended, 0);
  }
  // The card names the model, or turns the fallback off.
  assert.equal((await gate({ ...codex, noProfile: true, props: { fallback_model: "gpt-5.5" } })).run.model, "gpt-5.5");
  for (const change of [{ props: { fallback: "none" } }, { noChatGPT: true }, { body: {} }, { session: { workspaceSlug: "other" }, noChatGPT: true }]) {
    const answer = await gate({ noProfile: true, ...change, body: { ...codex.body, ...change.body, ...(change.body ? { codex: undefined } : {}) } });
    assert.equal(answer.run, undefined);
    assert.equal(answer.skip, "antigravity unavailable");
    assert.equal(answer.ended, 1);
  }
  // Resting, but the fallback can't open: the card's own harness still runs.
  assert.equal((await gate({ body: { codex: true, fallback: true }, noChatGPT: true })).run.harness, "antigravity");
});
