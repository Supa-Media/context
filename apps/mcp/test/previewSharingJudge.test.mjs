/**
 * A PREVIEW'S SHARING JUDGE IS ON (SUPA-453). The gateway is driven through its
 * MCP door with `[env.preview.vars]` as `wrangler.toml` has them and only what a
 * preview holds: no AI gateway secret (context#808), and the Workers AI binding.
 *
 * Sabotage, each applied, observed failing, reverted: `SHARING_JUDGE = "off"` in
 * the preview's vars; `SHARING_JUDGE_BINDING_MODEL` removed from them.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { call, textOf, createEgressWorld, TOKEN_MCP } from "./agentEgressFixtures.mjs";
import { AI_GATEWAY_ENV } from "./agentModelFixture.mjs";
import { DEFAULT_MODEL } from "../src/models/client.js";

const TOML = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

/** The string vars of `[env.preview.vars]`, as the file has them. */
function previewVars() {
  const table = TOML.split("\n[env.preview.vars]\n")[1].split(/\n\[/)[0];
  return Object.fromEntries([...table.matchAll(/^([A-Z0-9_]+) = "([^"]*)"$/gm)].map(([, name, value]) => [name, value]));
}

/** The binding, answering the judge with `answer()`; no other model is served. */
function judgeBinding(answer) {
  const asked = [];
  return {
    asked,
    async run(model, input, options) {
      if (!model.startsWith("anthropic/")) throw new Error("only the judge's model here");
      asked.push({ model, input, options });
      return answer();
    },
  };
}

const verdict = (allow, reason) => () => ({
  content: [{ type: "tool_use", id: "toolu_0", name: "verdict", input: { allow, reason } }],
  stop_reason: "tool_use",
});

async function onPreview(answer, run) {
  const world = await createEgressWorld();
  try {
    const ai = judgeBinding(answer);
    const { SHARING_JUDGE, SHARING_JUDGE_BINDING_MODEL } = previewVars();
    const env = { ...world.env, SHARING_JUDGE, SHARING_JUDGE_BINDING_MODEL, AI: ai };
    for (const name of Object.keys(AI_GATEWAY_ENV)) delete env[name];
    const share = () =>
      call(env, TOKEN_MCP, "set_visibility", {
        path: "2-areas/secret.md",
        visibility: "team",
        person_said: "make my secret note visible to the team",
      });
    await run({ world, ai, share });
  } finally {
    world.restore();
  }
}

test("a preview has the judge on and the binding it asks through, the judge's own model", () => {
  const vars = previewVars();
  assert.equal(vars.SHARING_JUDGE, "on");
  assert.equal(vars.SHARING_JUDGE_BINDING_MODEL, DEFAULT_MODEL.replace(/(\d)-(\d)$/, "$1.$2"));
  assert.match(TOML, /\n\[env\.preview\.ai\]\nbinding = "AI"\n/);
});

test("on a preview, the judge's no stops a sharing call", async () => {
  await onPreview(verdict(false, "They did not ask for that."), async ({ world, ai, share }) => {
    const result = await share();
    assert.equal(ai.asked.length, 1);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /They did not ask for that/);
    assert.equal(world.teamVisible("2-areas/secret.md"), false);
  });
});

test("on a preview, the judge's yes runs it, asked with no key and no log", async () => {
  await onPreview(verdict(true, "Asked for."), async ({ world, ai, share }) => {
    const result = await share();
    assert.notEqual(result.isError, true, textOf(result));
    assert.equal(world.teamVisible("2-areas/secret.md"), true);
    const [{ model, input, options }] = ai.asked;
    assert.equal(model, "anthropic/claude-haiku-5.5");
    assert.equal(input.model, undefined);
    assert.equal(input.tool_choice.name, "verdict");
    assert.deepEqual(options, { gateway: { id: "default", collectLog: false } });
  });
});

test("on a preview, a judge that cannot be asked holds sharing", async () => {
  const failing = () => {
    throw new Error("7003: User Input Error");
  };
  await onPreview(failing, async ({ world, share }) => {
    const result = await share();
    assert.equal(result.isError, true);
    assert.match(textOf(result), /could not be made just now/);
    assert.equal(world.teamVisible("2-areas/secret.md"), false);
  });
});
