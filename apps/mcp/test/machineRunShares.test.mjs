/**
 * A job on a person's own computer never starts an area routine and never lets more people see something
 * (`src/tools/machineRun.js` `machineRunHolds`), whatever words it passes, with the sharing judge on or off. Driven
 * through the MCP door on made-up workspaces (`agentEgressFixtures.mjs`), beside an ordinary AI client's same call.
 *
 * Sabotage record (applied, run, named test seen failing, reverted):
 *  1. `machineRunHolds` answering false. -> every "a job can't" test fails.
 *  2. The check left out of `move_note` between two workspaces. -> "a job can't move a note to another workspace" fails.
 *  3. `savedKey` or `elsewhereOnly` no longer let through. -> "what a job may still do" fails.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { call, createEgressWorld, textOf, TOKEN_MCP } from "./agentEgressFixtures.mjs";
import { MACHINE_RUN_CLIENT_ID, MACHINE_RUN_HELD, machineRunHolds } from "../src/tools/machineRun.js";

const TOKEN_JOB = `cat_egress_job_${"0".repeat(24)}`;
const YES = { toolCalls: [{ name: "verdict", args: { allow: true, reason: "They asked for it." } }] };
const SAID = "yes, share it, publish it and run it";
const HELD = { path: "1-projects/held.md", visibility: "team", confirm_team_publish: true };
let world;

before(async () => {
  world = await createEgressWorld();
  await world.controlPlane.addGrant({
    accessToken: TOKEN_JOB,
    workspaceId: "ws_egress",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: MACHINE_RUN_CLIENT_ID,
    clientName: "Tex",
    userId: "user_egress",
    alsoMemberOf: [{ workspaceId: "ws_egress_team", role: "editor" }],
  });
  world.bucket.set("1-projects/held.md", { body: "# Held\n", etag: "h1" });
  await call(world.env, TOKEN_MCP, "set_visibility", { path: "1-projects/held.md", visibility: "private" });
});
after(() => world.restore());

/** The job's call with a judge that would say yes, then with no judge at all: held both times, and the judge never asked. */
async function heldBothWays(name, args) {
  for (const judge of ["on", undefined]) {
    world.env.SHARING_JUDGE = judge;
    world.model.install([YES]);
    const asked = world.model.requests.length;
    const answer = await call(world.env, TOKEN_JOB, name, { ...args, person_said: SAID });
    assert.equal(answer.isError, true, `${name}, judge ${judge}`);
    assert.equal(textOf(answer), MACHINE_RUN_HELD, `${name}, judge ${judge}`);
    assert.equal(world.model.requests.length, asked, `${name}: the judge is not asked`);
  }
}

const RUN = { run_routine: "areas/finance/routines/weekly/close.md" };

test("a job can't start an area routine, by either name or beside another change", async () => {
  await heldBothWays("set_area", RUN);
  await heldBothWays("set_area", { ...RUN, area: "areas/finance", modes: ["improve"] });
  await heldBothWays("manage", { action: "area", args: RUN });
  // An ordinary AI client's reaches the routine code (this world keeps no routines).
  assert.match(textOf(await call(world.env, TOKEN_MCP, "set_area", RUN)), /routines aren't in its own store/);
});

test("a job can't send a bot's mail to an outside address", async () => {
  await heldBothWays("set_area", { webhook: { bot: "Finance", address: "https://hooks.example.test/x" } });
  await heldBothWays("set_area", { test_webhook: "Finance" });
});

test("a job can't make a note or a folder visible to more people", async () => {
  await heldBothWays("set_visibility", { path: "2-areas/secret.md", visibility: "team", confirm_team_publish: true });
  await heldBothWays("set_visibility", { path: "2-areas/secret.md", people: [{ who: "someone@example.test" }] });
  await heldBothWays("set_visibility", HELD);
  await heldBothWays("set_folder_visibility", { path: "2-areas", visibility: "team", confirm_team_publish: true });
  await heldBothWays("write_note", { path: "2-areas/new.md", content: "# New\n", visibility: "team", confirm_team_publish: true });
  assert.equal(world.teamVisible("2-areas/secret.md"), false);
  assert.equal(world.teamVisible("1-projects/held.md"), false);
});

test("a job can't share by link, publish the website or have an address fetched", async () => {
  await heldBothWays("write_note", { path: "1-projects/plan.md", content: "# Plan\n", share: "anyone" });
  await heldBothWays("write_note", { path: "website/index.md", site: { action: "publish" } });
  await heldBothWays("write_note", { path: "website/index.md", site: { action: "on" } });
  await heldBothWays("write_note", { path: "1-projects/pic.md", content: "![[a]]\n", images: [{ name: "a", url: "https://images.example.test/a.png" }] });
});

test("a job can't move a note to another workspace", async () => {
  await heldBothWays("move_note", { source: "1-projects/plan.md", destination: "notes/plan.md", destination_context: "@egress-team" });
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
  assert.notEqual(textOf(await call(world.env, TOKEN_JOB, "set_area", { area: "areas/finance", modes: ["improve"], create: true })), MACHINE_RUN_HELD);
});

test("nobody but a job is held by this", async () => {
  const widens = async () => ({ audience: "anyone", summary: "share it" });
  assert.equal(await machineRunHolds({ actorClientId: "some_ai_client" }, "set_area", RUN, widens), false);
  assert.equal(await machineRunHolds({ actorClientId: "context_texts" }, "create_form", {}, widens), false);
  assert.equal(await machineRunHolds({ actorClientId: MACHINE_RUN_CLIENT_ID }, "create_form", {}, widens), true);
  world.env.SHARING_JUDGE = "on";
  world.model.install([YES]);
  const shared = await call(world.env, TOKEN_MCP, "set_visibility", { path: "2-areas/third.md", visibility: "team", person_said: "make third visible to the team" });
  assert.notEqual(shared.isError, true, textOf(shared));
});
