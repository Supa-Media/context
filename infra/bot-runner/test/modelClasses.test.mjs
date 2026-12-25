// Model classes (Dev2, 2026-12-16): the orchestrator gives each group small, medium or large, and its helper starts on
// that class's model on the run's own harness. Ultra models (priced above the line) never run a helper.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import classes from "../../../packages/shared/src/modelClasses.cjs";
import { dispatchedGroups, helperModel, work } from "../src/work.mjs";
import { workList } from "../../../apps/mcp/src/orient/workList.js";
import { orient } from "../src/work.mjs";
import { promptOf } from "../src/prompts.js";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

const { modelOf, MODELS } = botRunner;
const { modelClassesOf, parseModelClasses, tierOf, modelClassOf } = classes;
const of = (props, harness = "claude-code", model = "claude-opus-5-5", provider = "anthropic") => modelClassesOf(props, { harness, model, provider, modelOf });

test("every listed model has a class by its price, and Fable and Astra are ultra", () => {
  for (const model of MODELS) assert.ok(["small", "medium", "large", "ultra"].includes(tierOf(model.id, modelOf)), model.id);
  assert.equal(tierOf("claude-haiku-5-5", modelOf), "small");
  assert.equal(tierOf("claude-sonnet-5-5", modelOf), "medium");
  assert.equal(tierOf("claude-opus-5-5", modelOf), "large");
  assert.equal(tierOf("claude-sonnet-5-6", modelOf), "medium");
  assert.equal(tierOf("claude-opus-5-6", modelOf), "large");
  assert.equal(tierOf("claude-fable-5-2", modelOf), "ultra");
  assert.equal(tierOf("gpt-6.3-astra", modelOf), "ultra");
  assert.equal(tierOf("not-listed", modelOf), null);
});

test("each harness gets its own small, medium and large, and no class is ever ultra", () => {
  assert.deepEqual(of({}), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  // Codex on a ChatGPT sign-in lists Luna, Terra and Astra, not the API's models: helpers run Luna unless the card names one.
  assert.deepEqual(of({}, "codex", "gpt-6.3-astra", "openai"), { small: "gpt-6-luna", medium: "gpt-6-luna", large: "gpt-6-luna" });
  assert.equal(of({ model_small: "gpt-5.4-mini" }, "codex", "gpt-6.1-terra", "openai").small, "gpt-5.4-mini");
  // Antigravity's models come from the person's account: the card names them, else the run's own model.
  assert.deepEqual(of({ model_small: "gemini-hydrogen" }, "antigravity", "gemini-neon", "anthropic"), { small: "gemini-hydrogen", medium: "gemini-neon", large: "gemini-neon" });
  // A card can't route a helper to an ultra model, to another provider's model, or to a shell string.
  assert.deepEqual(of({ model_large: "claude-fable-5-2", model_medium: "gpt-5.4", model_small: "x; rm -rf /" }), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.equal(of({ model_large: "gemini-ultra-1" }, "antigravity", "gemini-neon").large, "gemini-neon");
  // An ultra orchestrator with nothing else known never hands its own model to a helper.
  assert.deepEqual(of({ model_small: "gemini-hydrogen" }, "antigravity", "gemini-fable-9"), { small: "gemini-hydrogen", medium: "gemini-hydrogen", large: "gemini-hydrogen" });
  for (const value of Object.values(of({}, "claude-code", "claude-fable-5-2"))) assert.notEqual(tierOf(value, modelOf), "ultra");
});

test("a card on a larger model still starts unnamed helper sizes on the class defaults, capped at its own tier", () => {
  assert.deepEqual(of({}, "claude-code", "claude-opus-5-6"), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({}, "claude-code", "claude-sonnet-5-6"), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
  assert.deepEqual(of({}, "claude-code", "claude-haiku-5-5"), { small: "claude-haiku-5-5", medium: "claude-haiku-5-5", large: "claude-haiku-5-5" });
  assert.deepEqual(of({ model_small: "claude-haiku-5-5" }, "claude-code", "claude-opus-5-6"), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({}, "codex", "gpt-6.1-terra", "openai"), { small: "gpt-6-luna", medium: "gpt-6-luna", large: "gpt-6-luna" });
});

test("lite, medium and heavy name the same classes as small, medium and large", () => {
  assert.deepEqual([modelClassOf("lite"), modelClassOf("small"), modelClassOf("heavy"), modelClassOf("large")], ["small", "small", "large", "large"]);
  assert.deepEqual(of({ model_lite: "claude-haiku-5-5", model_heavy: "claude-opus-5-5" }), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.equal(helperModel("lite", JSON.stringify({ small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" }), "run"), "claude-haiku-5-5");
  assert.equal(helperModel("heavy", JSON.stringify({ small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" }), "run"), "claude-opus-5-5");
});

test("helper_models fixes, caps or raises every helper class", () => {
  const opus = "claude-opus-5-6";
  assert.deepEqual(of({ helper_models: "lite" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-haiku-5-5", large: "claude-haiku-5-5" });
  assert.deepEqual(of({ helper_models: "heavy" }, "claude-code", opus), { small: "claude-opus-5-5", medium: "claude-opus-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({ helper_models: "medium or less" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
  assert.deepEqual(of({ helper_models: "heavy or less" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({ helper_models: "sonnet or less" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
  assert.deepEqual(of({ helper_models: "opus or less" }, "claude-code", "claude-sonnet-5-5"), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({ helper_models: "<= medium" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
  assert.deepEqual(of({ helper_models: "up to medium" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-sonnet-5-5" });
  assert.deepEqual(of({ helper_models: "medium or more" }, "claude-code", opus), { small: "claude-sonnet-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({ helper_models: ">= medium" }, "claude-code", opus), { small: "claude-sonnet-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.deepEqual(of({ helper_models: "haiku or less" }, "claude-code", opus), { small: "claude-haiku-5-5", medium: "claude-haiku-5-5", large: "claude-haiku-5-5" });
  // A card that names a class still has that name clamped by the policy.
  assert.equal(of({ helper_models: "lite", model_large: "claude-opus-5-5" }, "claude-code", opus).large, "claude-haiku-5-5");
});

test("the container takes only well-formed classes", () => {
  assert.deepEqual(parseModelClasses('{"small":"a","medium":"b","large":"c"}'), { small: "a", medium: "b", large: "c" });
  assert.equal(parseModelClasses('{"small":"a","medium":"b"}'), null);
  assert.equal(parseModelClasses('{"small":"a b","medium":"b","large":"c"}'), null);
  assert.equal(parseModelClasses("nope"), null);
});

test("a helper starts on its group's class model, and falls back to the run's model", () => {
  const set = JSON.stringify({ small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" });
  assert.equal(helperModel("small", set, "claude-opus-5-5"), "claude-haiku-5-5");
  assert.equal(helperModel("large", set, "claude-haiku-5-5"), "claude-opus-5-5");
  assert.equal(helperModel(undefined, set, "run-model"), "run-model");
  assert.equal(helperModel("ultra", set, "run-model"), "run-model");
  assert.equal(helperModel("small", "{}", "run-model"), "run-model");
  assert.equal(helperModel("small", '{"small":"$(boom)"}', "run-model"), "run-model");
});

test("dispatch takes a class per group, defaults to medium, and the pool sees it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "runner-classes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const items = ["a", "b", "c"].map((thread, at) => ({ kind: "mail", note: "m.md", thread, at }));
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) =>
    Response.json({ result: await workList("worker", { items, cursor: 1 }, JSON.parse(init.body).params.arguments) }));
  const invoke = (...args) => work(dir, call, args);
  await invoke("start");
  const [a, b, c] = (await invoke("list")).map((row) => row.claim);
  await assert.rejects(invoke("dispatch", a, "large", b), /Size/);
  await assert.rejects(invoke("dispatch", "large", "small", a), /Size/);
  await invoke("dispatch", "large", a, "+", "small", b, "+", c);
  const sizes = [...dispatchedGroups(dir).values()].map(([task]) => task.size);
  assert.deepEqual(sizes, ["large", "small", "medium"]);
});

test("dispatch accepts lite and heavy as small and large", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "runner-classes-alias-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const items = ["a", "b"].map((thread, at) => ({ kind: "mail", note: "m.md", thread, at }));
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) =>
    Response.json({ result: await workList("worker", { items, cursor: 1 }, JSON.parse(init.body).params.arguments) }));
  const invoke = (...args) => work(dir, call, args);
  await invoke("start");
  const [a, b] = (await invoke("list")).map((row) => row.claim);
  await invoke("dispatch", "heavy", a, "+", "lite", b);
  assert.deepEqual([...dispatchedGroups(dir).values()].map(([task]) => task.size), ["large", "small"]);
});

test("a retried row carries the orchestrator's words to its next helper, and only that row", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "runner-remains-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const folder of ["inbox", "taken"]) mkdirSync(join(dir, folder));
  const items = ["a", "b"].map((thread, at) => ({ kind: "mail", note: "m.md", thread, at }));
  const call = (fields) => orient("https://test.invalid/mcp", "worker", fields, async (_, init) =>
    Response.json({ result: await workList("worker", { items, cursor: 1 }, JSON.parse(init.body).params.arguments) }));
  const invoke = (...args) => work(dir, call, args);
  await invoke("start");
  const [a, b] = (await invoke("list")).map((row) => row.claim);
  await invoke("dispatch", a);
  assert.equal([...dispatchedGroups(dir).values()][0][0].remains, undefined);
  writeFileSync(join(dir, "helper-1.json"), JSON.stringify({ status: "done", report: "handed back" }));
  await invoke("retry", a, "Send the stalled bots their asks yourself");
  await invoke("dispatch", a, "+", b);
  assert.deepEqual([...dispatchedGroups(dir).values()].map(([task]) => task.remains), ["Send the stalled bots their asks yourself", undefined]);
});

test("the orchestrator is told how to pick a class", () => {
  const prompt = promptOf({ botName: "Worker", bot: "worker", cardPath: "bots/worker/about.md", unified: true });
  assert.match(prompt, /dispatch CLASS KEY/);
  assert.match(prompt, /smallest class/);
  assert.match(prompt, /when your authority to act depends on who holds a position/);
  assert.doesNotMatch(prompt, /For mail with a position ID/);
});
