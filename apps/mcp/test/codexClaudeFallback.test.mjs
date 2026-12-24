/**
 * A Codex bot whose card says "fallback: claude" runs on Claude Code (its `claude_model:` or Sonnet, unless
 * `fallback_model:` names another) when Codex can't start, or while Codex rests after a failed or limited run. Fake values only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";

async function gate(change = {}) {
  let ended = 0;
  const opened = [];
  const props = { runs_on: "cloudflare", harness: "codex", model: "gpt-6-luna", billing: "subscription", ...change.props };
  const body = { workspaceId: "ws", owner: "@nora", bot: "forge", inject: true, codex: true, ...change.body };
  const response = await serveRunnerGate(new Request("https://fixture.invalid/runner/start", {
    method: "POST", body: JSON.stringify(body),
  }), { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "team" }, {
    controlPlane: {
      botRunGrant: async () => ({ grant: { accessToken: "fixture" } }),
      botRunEnd: async () => { ended++; },
    },
    resolve: async () => ({ workspaceId: "ws", workspaceSlug: "team", flags: [] }),
    openStore: async () => ({}), attach() {},
    findCard: async () => ({ props, path: "bots/nora/forge/about.md", owner: "@nora", name: "Forge", mine: true }),
    openChatGPT: async () => { opened.push("codex"); return change.noChatGPT ? null : ({
      billing: "subscription", token: "synthetic-codex", codexAccount: "synthetic-account", route: "NO_CONSTRAINT",
    }); },
    openKey: async () => { opened.push("claude"); return change.noClaude ? null : { billing: change.claudeBilling ?? "subscription", token: "synthetic-claude" }; },
    bind: async () => ({ ok: true }),
    readNote: async () => ({ isError: true }),
    openSecrets: async () => [],
    extraSecrets: async () => [],
  });
  return { ...await response.json(), ended, opened };
}

test("a Codex card with fallback: claude runs Codex first and tells the runner it has a backup", async () => {
  const own = await gate({ props: { fallback: "claude" } });
  assert.equal(own.run?.harness, "codex", own.skip);
  assert.equal(own.run.model, "gpt-6-luna");
  assert.equal(own.run.backup, true);
  assert.equal(own.run.fallback, undefined);
  assert.ok(own.run.secrets.some((s) => s.value.includes("synthetic-codex")));
});

test("while Codex rests, the run starts Claude Code with the bot's Claude sign-in", async () => {
  for (const fallback of ["claude", "claude-code", "claude-haiku"]) {
    const answer = await gate({ props: { fallback }, body: { fallback: true } });
    assert.equal(answer.run?.harness, "claude-code", answer.skip);
    assert.equal(answer.run.model, fallback === "claude-haiku" ? "claude-haiku-5-5" : "claude-sonnet-5-5");
    assert.equal(answer.run.fallback, true);
    assert.equal(answer.run.backup, undefined);
    assert.ok(answer.run.secrets.some((s) => s.value.includes("synthetic-claude")));
    assert.ok(!answer.run.secrets.some((s) => s.value.includes("synthetic-codex")));
    assert.equal(answer.run.env?.CLAUDE_CODE_OAUTH_TOKEN !== undefined, true);
    assert.equal(answer.ended, 0);
  }
  // The card may name another Claude model; a model Claude can't run does not count.
  assert.equal((await gate({ props: { fallback: "claude", fallback_model: "claude-sonnet-5-5" }, body: { fallback: true } })).run.model, "claude-sonnet-5-5");
  assert.equal((await gate({ props: { fallback: "claude", fallback_model: "gpt-5.5" }, body: { fallback: true } })).run.model, "claude-sonnet-5-5");
});

test("when Codex can't start (runner without Codex, or no ChatGPT sign-in), the Claude fallback starts", async () => {
  const noCodex = await gate({ props: { fallback: "claude" }, body: { codex: undefined } });
  assert.equal(noCodex.run?.harness, "claude-code", noCodex.skip);
  assert.equal(noCodex.run.fallback, true);
  const noSignIn = await gate({ props: { fallback: "claude" }, noChatGPT: true });
  assert.equal(noSignIn.run?.harness, "claude-code", noSignIn.skip);
  assert.equal(noSignIn.run.model, "claude-sonnet-5-5");
});

test("resting, but no Claude sign-in: Codex still runs; Codex can't start either: the Codex reason is shown", async () => {
  const still = await gate({ props: { fallback: "claude" }, body: { fallback: true }, noClaude: true });
  assert.equal(still.run?.harness, "codex", still.skip);
  assert.equal(still.run.fallback, undefined);
  // A credential that is not the bot's Claude plan sign-in is not used for the fallback.
  assert.equal((await gate({ props: { fallback: "claude" }, body: { fallback: true }, claudeBilling: "deepseek-key" })).run.harness, "codex");
  const none = await gate({ props: { fallback: "claude" }, noChatGPT: true, noClaude: true });
  assert.equal(none.run, undefined);
  assert.equal(none.skip, "codex unavailable");
  assert.equal(none.ended, 1);
});

test("Codex cards without fallback: claude are unchanged: no backup, no Claude, same refusals", async () => {
  for (const props of [{}, { fallback: "none" }, { fallback: "codex" }, { fallback: "gemini" }]) {
    const own = await gate({ props });
    assert.equal(own.run?.harness, "codex", own.skip);
    assert.equal(own.run.backup, undefined);
    const rested = await gate({ props, body: { fallback: true } });
    assert.equal(rested.run?.harness, "codex", rested.skip);
    assert.deepEqual(rested.opened, ["codex"]);
    const refused = await gate({ props, noChatGPT: true });
    assert.equal(refused.skip, "codex unavailable");
  }
});

test("a self-hosted Codex card never falls back to Claude", async () => {
  const answer = await gate({ props: { runs_on: "self-hosted", fallback: "claude" }, body: { fallback: true } });
  assert.equal(answer.run, undefined);
  assert.equal(answer.skip, "self-hosted");
});
