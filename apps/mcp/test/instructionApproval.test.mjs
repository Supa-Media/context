import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD, PROD, loginWorld, noteIdOf } from "./loginOutWorld.mjs";
import { validLoginsAsk } from "../src/botRunner/loginApproval.js";
import { SETTLE_MS } from "../src/workspaceStore/noteSavers.js";

async function setup() {
  const w = await loginWorld({ approved: false, facts: { sizedRuns: true, environments: true, memoryMb: 128 * 1024 } });
  w.machines.set("mch_nora", { bots: "workspace", dedicated: true });
  w.notes[CARD] = w.notes[CARD].replace("billing: subscription", "billing: openrouter-key\nmodel: deepseek/deepseek-v4.1-flash-1214\ncomputer: mch_nora");
  const view = async () => (await w.app({ op: "logins-status" }))[0];
  const permit = async (opts = {}) => w.app({ op: "logins-approve", version: (await view()).version, keepInstructions: true }, opts);
  const edit = (saver = "user_nora") => {
    w.notes[CARD] += "\nFinish the active project first.\n";
    w.savers.noted("notes/" + noteIdOf(CARD) + ".md", { changed: true, saver, own: true });
  };
  return { w, view, permit, edit };
}

test("only an explicit one-card owner approval can follow instruction edits", async () => {
  const { w, view, permit, edit } = await setup();
  await w.approve();
  edit();
  assert.equal((await view()).approved, false);
  const original = (await view()).version;
  assert.equal((await permit({ person: false, mcpOwner: true, mcpPerson: false }))[1], 409);
  assert.equal((await permit({ person: false, mcpOwner: true, mcpPerson: true }))[1], 200);
  edit();
  const current = await view();
  assert.notEqual(current.version, original);
  assert.equal(current.approved, true);
  assert.equal(current.keepInstructions, true);
  assert.equal((await w.app({ op: "logins-approve", version: original, keepInstructions: true }))[1], 409);
  assert.equal((await w.app({ op: "logins-withdraw" }))[1], 200);
  assert.equal((await view()).approved, false);
});

test("settings, environment, other editors and server eligibility remain binding", async () => {
  const { w, view, permit, edit } = await setup();
  await permit();
  edit();
  assert.equal((await view()).approved, true);
  const old = w.notes[CARD];
  w.notes[CARD] = old.replace("runs_on:", "daily_limit: 25\nruns_on:");
  assert.equal((await view()).approved, false);
  w.notes[CARD] = old;
  const env = w.notes[PROD];
  w.notes[PROD] += "\nNew setup\n";
  assert.equal((await view()).approved, false);
  w.notes[PROD] = env;
  edit("user_ade");
  edit();
  assert.equal((await view()).approved, false);
  await permit();
  w.clock.at += SETTLE_MS + 1;
  edit();
  assert.equal((await view()).approved, true);
  w.machines.set("mch_nora", { bots: "mine", dedicated: true });
  assert.equal((await view()).approved, true);
  w.machines.set("mch_nora", { bots: "mine", dedicated: false });
  assert.equal((await view()).approved, false);
  assert.equal((await permit())[1], 409);
});

test("instruction consent cannot be combined with broad approval or withdrawal", () => {
  const ask = { op: "logins-approve", bot: "ledger", version: "a".repeat(64), keepInstructions: true };
  assert.ok(validLoginsAsk(ask));
  assert.ok(!validLoginsAsk({ ...ask, all: true }));
  assert.ok(!validLoginsAsk({ ...ask, keepInstructions: false }));
  assert.ok(!validLoginsAsk({ op: "logins-withdraw", bot: "ledger", keepInstructions: true }));
});

test("edited instructions start a paid run and exact reapproval clears the retained grant", async () => {
  const { w, view, permit, edit } = await setup();
  const { saveCredential } = await import("../src/botRunner/credential.js");
  await saveCredential(w.vault("nora"), { bot: "ledger", billing: "openrouter-key", secret: ["sk", "or", "synthetic-fixture-only"].join("-") });
  const initial = w.notes[CARD];
  await permit();
  edit();
  assert.ok((await view()).approved);
  const assignment = await w.start();
  assert.ok(assignment?.logins);
  const logins = w.machines.logins;
  const machine = w.machines.get("mch_nora");
  const grant = logins.given("user_nora", "ledger");
  assert.notEqual(grant.version, grant.instructionScope);
  assert.equal(logins.retained(machine, "user_nora", "ledger", grant.instructionScope), true);
  w.notes[CARD] = initial;
  await w.approve();
  assert.equal(logins.retained(machine, "user_nora", "ledger", grant.instructionScope), false);
  assert.equal((await view()).keepInstructions, false);
});

test("the automatic modified date can advance with trusted instructions, while settings stay bound", async () => {
  const { w, view, permit, edit } = await setup();
  w.notes[CARD] = w.notes[CARD].replace("---\n", "---\nmodified: 2026-12-28\n");
  await permit();
  edit();
  w.notes[CARD] = w.notes[CARD].replace("modified: 2026-12-28", "modified: 2026-12-29");
  assert.equal((await view()).approved, true);
  assert.equal((await view()).keepInstructions, true);
  w.notes[CARD] = w.notes[CARD].replace("modified: 2026-12-29", "modified: 2026-12-29\ndaily_limit: 45");
  assert.equal((await view()).approved, false);
});
