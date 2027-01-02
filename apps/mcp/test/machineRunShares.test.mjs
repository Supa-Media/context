/**
 * A job on a person's own computer never starts a routine, a sync or a dream, never becomes a bot and never lets more people see something
 * (`src/tools/machineRun.js` `machineRunHolds`), whatever words it passes, with the sharing judge on or off. Driven
 * through the MCP door on made-up workspaces (`agentEgressFixtures.mjs`), beside an ordinary AI client's same call.
 *
 * Sabotage record (applied, run, named test seen failing, reverted):
 *  1. `machineRunHolds` answering null. -> every "a job can't" test fails.
 *  2. The check left out of `move_note` between two workspaces. -> "a job can't move a note to another workspace" fails.
 *  3. The `data_sync` and `dream_now` rows, or `bind_bot` or `setup_bot`, taken out. -> that call's own test fails.
 *  4. `savedKey` or `elsewhereOnly` no longer let through. -> "what a job may still do" fails.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { call, createEgressWorld, textOf, TOKEN_MCP } from "./agentEgressFixtures.mjs";
import { MACHINE_RUN_CLIENT_ID, machineRunHolds } from "../src/tools/machineRun.js";

const TOKEN_JOB = `cat_egress_job_${"0".repeat(24)}`;
const TOKEN_BOT = `cat_egress_bot_${"0".repeat(24)}`;
/** A bot's own run, in the cloud or on a computer. */
const BOT_RUN = "context_bot_runner_anvil";
const YES = { toolCalls: [{ name: "verdict", args: { allow: true, reason: "They asked for it." } }] };
const SAID = "yes, share it, publish it and run it";
const HELD = { path: "1-projects/held.md", visibility: "team", confirm_team_publish: true };
let world;

before(async () => {
  world = await createEgressWorld();
  for (const [accessToken, clientId, clientName] of [[TOKEN_JOB, MACHINE_RUN_CLIENT_ID, "Tex"], [TOKEN_BOT, BOT_RUN, "Anvil"]]) {
    await world.controlPlane.addGrant({
      accessToken,
      workspaceId: "ws_egress",
      role: "owner",
      scopes: ["context:read", "context:write", "context:private"],
      clientId,
      clientName,
      userId: "user_egress",
      alsoMemberOf: [{ workspaceId: "ws_egress_team", role: "editor" }],
    });
  }
  world.bucket.set("1-projects/held.md", { body: "# Held\n", etag: "h1" });
  await call(world.env, TOKEN_MCP, "set_visibility", { path: "1-projects/held.md", visibility: "private" });
});
after(() => world.restore());

/** The job's call with a judge that would say yes, then with no judge at all: held both times, the judge never asked, and what was stopped is named. */
async function heldBothWays(name, args, would) {
  for (const judge of ["on", undefined]) {
    world.env.SHARING_JUDGE = judge;
    world.model.install([YES]);
    const asked = world.model.requests.length;
    const answer = await call(world.env, TOKEN_JOB, name, { ...args, person_said: SAID });
    assert.equal(answer.isError, true, `${name}, judge ${judge}`);
    assert.match(textOf(answer), would, `${name}, judge ${judge}`);
    assert.match(textOf(answer), /^Not done: .*work running on a person's computer can't .*\. Nothing changed\. /, `${name}, judge ${judge}`);
    assert.equal(world.model.requests.length, asked, `${name}: the judge is not asked`);
  }
}

/** A routine's refusal says where the person can start it, and never to ask Tex, who can't yet. */
const START = /can't start an area routine\. Nothing changed\. The person can start it with Run now on the area's page in the app/;
const RUN = { run_routine: "areas/finance/routines/weekly/close.md" };

test("a job can't start an area routine, by either name or beside another change", async () => {
  await heldBothWays("set_area", RUN, START);
  await heldBothWays("set_area", { ...RUN, area: "areas/finance", modes: ["improve"] }, START);
  await heldBothWays("manage", { action: "area", args: RUN }, START);
  // An ordinary AI client's reaches the routine code (this world keeps no routines).
  assert.match(textOf(await call(world.env, TOKEN_MCP, "set_area", RUN)), /no routine at .* that this connection can read/);
});

test("a job can't send a bot's mail to an outside address", async () => {
  await heldBothWays("set_area", { webhook: { bot: "Finance", address: "https://hooks.example.test/x" } }, /can't change a bot's webhook/);
  await heldBothWays("set_area", { test_webhook: "Finance" }, /can't test a bot's webhook/);
});

test("a job can't start a data source's sync, and can still read one", async () => {
  const about = "data/prices/about.md";
  await heldBothWays("data_sync", { op: "arm", about }, /can't start a data source's sync/);
  await heldBothWays("manage", { action: "data_sync", args: { op: "arm", about } }, /can't start a data source's sync/);
  assert.doesNotMatch(textOf(await call(world.env, TOKEN_JOB, "data_sync", { op: "status", about })), /work running on a person's computer/);
  assert.doesNotMatch(textOf(await call(world.env, TOKEN_MCP, "data_sync", { op: "arm", about })), /work running on a person's computer/);
});

test("a job can't become one of the person's bots, alone or beside another change", async () => {
  await heldBothWays("set_area", { bind_bot: "Finance" }, /can't become one of their bots/);
  await heldBothWays("set_area", { setup_bot: "Finance" }, /can't become one of their bots/);
  await heldBothWays("set_area", { bind_bot: "Finance", area: "areas/finance", modes: ["improve"] }, /can't become one of their bots/);
  await heldBothWays("manage", { action: "area", args: { bind_bot: "Finance" } }, /can't become one of their bots/);
  assert.doesNotMatch(textOf(await call(world.env, TOKEN_MCP, "set_area", { bind_bot: "Finance" })), /work running on a person's computer/);
});

test("a job can't start Tex's dream", async () => {
  await heldBothWays("dream_now", {}, /can't start Tex's dream/);
  await heldBothWays("manage", { action: "dream_now", args: {} }, /can't start Tex's dream/);
  assert.doesNotMatch(textOf(await call(world.env, TOKEN_MCP, "dream_now", {})), /work running on a person's computer/);
});

test("a job can't make a note or a folder visible to more people", async () => {
  await heldBothWays("set_visibility", { path: "2-areas/secret.md", visibility: "team", confirm_team_publish: true }, /would make 2-areas\/secret\.md visible to the team/);
  await heldBothWays("set_visibility", { path: "2-areas/secret.md", people: [{ who: "someone@example.test" }] }, /would let .*someone@example\.test.* open 2-areas\/secret\.md/);
  await heldBothWays("set_visibility", HELD, /would make 1-projects\/held\.md visible to the team/);
  await heldBothWays("set_folder_visibility", { path: "2-areas", visibility: "team", confirm_team_publish: true }, /would make the folder 2-areas visible to the team/);
  await heldBothWays("write_note", { path: "2-areas/new.md", content: "# New\n", visibility: "team", confirm_team_publish: true }, /would make 2-areas\/new\.md visible to the team/);
  assert.equal(world.teamVisible("2-areas/secret.md"), false);
  assert.equal(world.teamVisible("1-projects/held.md"), false);
});

test("a job can't share by link, publish the website or have an address fetched", async () => {
  await heldBothWays("write_note", { path: "1-projects/plan.md", content: "# Plan\n", share: "anyone" }, /would share 1-projects\/plan\.md with anyone who has the link/);
  await heldBothWays("write_note", { path: "website/index.md", site: { action: "publish" } }, /would publish the website/);
  await heldBothWays("write_note", { path: "website/index.md", site: { action: "on" } }, /would turn on the website/);
  await heldBothWays("write_note", { path: "1-projects/pic.md", content: "![[a]]\n", images: [{ name: "a", url: "https://images.example.test/a.png" }] }, /would fetch an image from images\.example\.test/);
});

test("a job can't move a note to another workspace", async () => {
  await heldBothWays("move_note", { source: "1-projects/plan.md", destination: "notes/plan.md", destination_context: "@egress-team" }, /would move 1-projects\/plan\.md into @egress-team/);
  assert.equal(world.team.get("notes/plan.md"), undefined);
});

test("what a job may still do: its own notes, narrowing, ordinary writes elsewhere, saved keys and other area changes", async () => {
  world.env.SHARING_JUDGE = "on";
  world.model.install([]);
  const runs = async (name, args) => {
    const answer = await call(world.env, TOKEN_JOB, name, args);
    assert.notEqual(answer.isError, true, `${name}: ${textOf(answer)}`);
  };
  await runs("write_note", { path: "1-projects/result.md", content: "# Result\n" });
  await runs("write_note", { path: "1-projects/result-team.md", content: "# Result\n", visibility: "team", confirm_team_publish: true });
  await runs("set_visibility", { path: "1-projects/result.md", visibility: "private" });
  await runs("write_note", { path: "notes/from-job.md", content: "# From a job\n", context: "@egress-team" });
  await runs("move_note", { source: "1-projects/result.md", destination: "1-projects/done/result.md" });
  // A saved key's request keeps its own check, the judge, and reaches it.
  world.model.install([{ toolCalls: [{ name: "verdict", args: { allow: false, reason: "They named another site." } }] }]);
  const keyed = await call(world.env, TOKEN_JOB, "vault_list", { fetch: { entry: "v_x", field: "API_KEY", url: "https://api.example.test/v1" }, person_said: "use my key on api.example.test" });
  assert.match(textOf(keyed), /They named another site/);
  assert.doesNotMatch(textOf(await call(world.env, TOKEN_JOB, "set_area", { area: "areas/finance", modes: ["improve"], create: true })), /work running on a person's computer/);
});

test("nobody else is held by this: another AI client, Tex, or a bot's own run, on a computer too", async () => {
  const widens = async () => ({ audience: "anyone", summary: "share it" });
  for (const actorClientId of ["some_ai_client", "context_texts", BOT_RUN]) {
    assert.equal(await machineRunHolds({ actorClientId }, "set_area", RUN, widens), null, actorClientId);
    assert.equal(await machineRunHolds({ actorClientId }, "create_form", {}, widens), null, actorClientId);
  }
  assert.match(await machineRunHolds({ actorClientId: MACHINE_RUN_CLIENT_ID }, "create_form", {}, widens), /this would share it/);
  // Their own chat's turn may run on the same computer, so no refusal sends them back to ask there.
  for (const args of [{}, { webhook: { bot: "Finance" } }, { test_webhook: "Finance" }, RUN]) {
    const said = await machineRunHolds({ actorClientId: MACHINE_RUN_CLIENT_ID }, "set_area", args, widens);
    assert.match(said, /in the app: tell them so/);
    assert.doesNotMatch(said, /ask Tex/);
  }
  world.env.SHARING_JUDGE = "on";
  for (const [token, path, words] of [[TOKEN_MCP, "2-areas/third.md", "make third visible to the team"], [TOKEN_BOT, "2-areas/fourth.md", "make fourth visible to the team"]]) {
    world.model.install([YES]);
    const shared = await call(world.env, token, "set_visibility", { path, visibility: "team", person_said: words });
    assert.notEqual(shared.isError, true, textOf(shared));
    assert.equal(world.teamVisible(path), true);
  }
  assert.match(textOf(await call(world.env, TOKEN_BOT, "set_area", RUN)), /no routine at .* that this connection can read/);
});

test("each held call writes one log line naming the tool and the rule, never its arguments", async () => {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    const widens = async () => ({ audience: "anyone", summary: "share it" });
    await machineRunHolds({ actorClientId: MACHINE_RUN_CLIENT_ID }, "set_area", { bind_bot: "Secret Person" }, widens);
    await machineRunHolds({ actorClientId: MACHINE_RUN_CLIENT_ID }, "dream_now", {}, widens);
    await machineRunHolds({ actorClientId: MACHINE_RUN_CLIENT_ID }, "create_form", {}, widens);
    await machineRunHolds({ actorClientId: "some_ai_client" }, "create_form", {}, widens);
  } finally {
    console.log = log;
  }
  const events = lines.map((line) => JSON.parse(line));
  assert.deepEqual(events.map((event) => [event.event, event.tool, event.why]), [
    ["machine_run_held", "set_area", "field:bind_bot"],
    ["machine_run_held", "dream_now", "start"],
    ["machine_run_held", "create_form", "widen"],
  ]);
  assert.doesNotMatch(lines.join("\n"), /Secret Person/);
});

test("a refused send from a job writes one log line naming the tool, and its words are unchanged", async () => {
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  let answer;
  try {
    answer = await call(world.env, TOKEN_JOB, "create_link", { path: "1-projects/held.md", person_said: SAID });
  } finally {
    console.log = log;
  }
  assert.equal(answer.isError, true);
  assert.match(textOf(answer), /^A job running on your computer can't send, post, share or open a vault page\./);
  const events = lines.map((line) => JSON.parse(line)).filter((event) => event.event === "machine_run_refused");
  assert.deepEqual(events, [{ event: "machine_run_refused", tool: "create_link", why: "refused" }]);
});
