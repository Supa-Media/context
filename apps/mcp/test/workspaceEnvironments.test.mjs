/**
 * ANOTHER MEMBER'S ENVIRONMENT, LOGINS INCLUDED (docs/decisions/app-and-console/workspace-environments.md): Nora's bot
 * runs in Ade's. The attacks: somebody who isn't a member, or left while the run goes on; a name nobody holds; a note the
 * bot's person can't read; a login Ade saved elsewhere, or Nora saved in one of the same name; and a login taken away.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import botEnvironment from "../../../packages/shared/src/botEnvironment.cjs";
import { environmentOf } from "../src/botRunner/environment.js";
import { openEnvironmentClaude, saveEnvironmentClaude } from "../src/botRunner/environmentSignIns.js";
import { openNetworkSecrets, saveNetworkSecret } from "../src/botRunner/networkSecrets.js";
import { vaultFor, withPayer } from "../src/botRunner/workspaceEnvironments.js";
import { workspaceMachines } from "../src/workspaceStore/machines.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { ADES, CARD, loginWorld, PROD, removeNetworkSecret, SITE } from "./loginOutWorld.mjs";

const ADES_PROD = "bots/ade/environments/prod.md";
const ADES_CLAUDE = `sk-ant-oat01-ade-${"c".repeat(40)}`;
const ASK = { address: "https://api.ades.example/v1/things", method: "GET" };

/** Nora's bot on her kept computer, its card naming Ade's `prod`; Ade is a member unless `members` says otherwise. */
async function shared({ members = ["user_nora", "user_ade"], approve = true, note = true, named = "ade/prod" } = {}) {
  const w = await loginWorld({ approved: false, members });
  assert.equal((await saveEnvironmentClaude(w.vault("ade"), "prod", ADES_CLAUDE)).ok, true);
  assert.equal((await saveNetworkSecret(w.vault("ade"), { environment: "other", host: "api.other.example", header: "Authorization", scheme: "Bearer", value: `other-${"q".repeat(30)}` })).ok, true);
  w.vault("nora");
  if (note) w.notes[ADES_PROD] = w.notes[PROD].replace("api.example.org", "api.ades.example");
  w.notes[CARD] = w.notes[CARD].replace("environment: prod", `environment: ${named}`);
  if (approve) assert.deepEqual(await w.approve(), [{ ok: true }, 200]);
  return w;
}

test("a card names one's own environment, or another person's by whose it is", () => {
  const { cardEnvironment, environmentOwnerOf, environmentPathOf, parseEnvironment } = botEnvironment;
  assert.equal(cardEnvironment({ environment: "prod" }), "prod");
  assert.equal(cardEnvironment({ environment: "@Ade/Prod" }), "ade/prod");
  assert.equal(environmentPathOf(CARD, "prod"), PROD);
  assert.equal(environmentPathOf(CARD, "ade/prod"), ADES_PROD);
  assert.equal(environmentPathOf("areas/bots/nora/ledger/about.md", "ade/prod"), "areas/bots/ade/environments/prod.md");
  assert.equal(environmentPathOf("nora/ledger/about.md", "ade/prod"), null);
  assert.equal(environmentOwnerOf(CARD, "ade/prod"), "ade");
  assert.equal(environmentOwnerOf(CARD, "nora/prod"), null);
  assert.equal(parseEnvironment("", "ade/prod").environment.name, "prod");
  for (const bad of ["ade/", "/prod", "ade/prod/x", "../prod", "a..b/prod", "ade/mail", "ade\\prod", "a/../prod"]) assert.deepEqual(cardEnvironment({ environment: bad }), { error: "invalid" }, bad);
});

test("a bot in another member's environment uses that member's logins, and not its own person's of the same name", async () => {
  const w = await shared();
  const [status] = await w.app({ op: "logins-status" });
  assert.deepEqual([status.environment, status.environmentOwner], ["prod", "@ade"]);
  const run = await w.start();
  assert.deepEqual([...run.logins.hosts].sort(), ["api.ades.example", "api.anthropic.com"]);
  assert.ok(!JSON.stringify(run).includes("user_ade"), "the computer isn't told whose account it is");
  const site = await w.out(run, ASK);
  assert.equal(site.tries[0].headers.authorization, `Bearer ${ADES}`);
  const claude = await w.out(run);
  assert.equal(claude.tries[0].headers.authorization, `Bearer ${ADES_CLAUDE}`);
  // Nora's own key for the same environment name, and what Ade saved for another one, are not in it.
  for (const address of ["https://api.example.org/v1/things", "https://api.other.example/x"]) assert.equal((await w.out(run, { address, method: "GET" })).code, "not_allowed", address);
});

test("one's own environment named in full is one's own", async () => {
  const w = await shared({ named: "nora/prod" });
  const run = await w.start();
  assert.ok(run.logins.hosts.includes("api.example.org"));
  assert.equal((await w.out(run, { address: "https://api.example.org/v1/things", method: "GET" })).tries[0].headers["x-site-key"], SITE);
});

test("nothing starts in the environment of somebody who isn't a member, whom nobody knows, or whose note can't be read", async () => {
  for (const over of [{ members: ["user_nora"] }, { named: "zed/prod" }, { note: false }]) {
    const w = await shared({ approve: false, ...over });
    if (over.named) w.notes["bots/zed/environments/prod.md"] = w.notes[PROD];
    assert.equal((await w.app({ op: "logins-status" }))[1], 409, JSON.stringify(over));
    assert.equal(await w.start(), null, JSON.stringify(over));
  }
});

test("somebody who leaves takes their logins along, from a run already going too", async () => {
  const w = await shared();
  const run = await w.start();
  assert.equal((await w.out(run, ASK)).status, 200);
  w.members.delete("user_ade");
  const after = await w.out(run, ASK);
  assert.deepEqual([after.code, after.tries.length], ["unknown_run", 0]);
});

test("a login its person removes is gone from the next request", async () => {
  const w = await shared();
  const run = await w.start();
  await removeNetworkSecret(w.vault("ade"), { environment: "prod", host: "api.ades.example" });
  const after = await w.out(run, ASK);
  assert.deepEqual([after.code, after.tries.length], ["no_login", 0]);
});

test("in the cloud the environment is opened by the same rule", async () => {
  const w = await shared({ approve: false });
  const card = { path: CARD, props: { environment: "ade/prod" } };
  const store = w.vault("nora");
  const open = (callWorkspace = w.callWorkspace) => environmentOf(card, { store, session: {}, env: w.env, callWorkspace, readNote: async (_s, _c, path) => (w.notes[path] === undefined ? { isError: true } : { content: [{ type: "text", text: `head\n\n${w.notes[path]}` }] }) });
  const { environment } = await open();
  assert.deepEqual([environment.name, environment.payer], ["prod", "user_ade"]);
  const vault = vaultFor(store, environment.payer);
  assert.equal((await openEnvironmentClaude(vault, "prod")).token, ADES_CLAUDE);
  assert.deepEqual((await openNetworkSecrets(vault, "prod")).map(({ host }) => host), ["api.ades.example"]);
  assert.equal(store.actor.userId, "user_nora", "the bot's own store stays its person's");
  // A workspace that can't answer is asked again, never taken for a yes or for "not there".
  assert.deepEqual(await open(async () => { throw new Error("busy"); }), { skip: "workspace busy" });
  w.members.delete("user_ade");
  assert.deepEqual(await open(), { skip: "no environment" });
});

test("a former username is still oneself, and where nobody can say who belongs here, nobody does", async () => {
  const store = { actor: { userId: "user_nora", workspaceId: "ws" } };
  const environment = { name: "prod" };
  const whose = (answer) => withPayer(environment, CARD, "norah/prod", { env: {}, store, callWorkspace: async () => answer });
  assert.equal(await whose({ ok: true, userId: "user_nora" }), environment);
  assert.equal(await whose({ ok: true, userId: null }), null);
  await assert.rejects(whose({ ok: false, code: "bad_call" }));
  assert.equal(workspaceMachines(durableSqlite().sql).logins.isMember("user_nora"), false);
});
