/**
 * An approval over a session's stand-in notes. The gateway's own tests hold it over a real store.
 *
 * Sabotage, confirmed: the read's or the write's person check, the workspace check, "exactly one sheet", another approval
 * still owed, or a refused save dropped, each fails the test that names it.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { readDecisionStep, requireDecisionAccess, writeDecision } from "../decisions.js";

const SHEET = (approvers = "launch") => `id,step,state,owner,waiting_on,approvers,approved,link\ncheck,Review,active,Ops,launch,${approvers},,\n`;
const evidence = "decision-1a2b3c4d-1a2b-4c4d-8e8f-1a2b3c4d5e6f";
const proposal = { project: "orbit", workspace: "ws", step: "check", decision: "launch", revision: "v1" };
const id = "d-" + "b".repeat(64);

function world({ files = { "projects/orbit/lifecycle.csv": SHEET() }, may = () => true, answer = { saved: true } } = {}) {
  const saves = [];
  const notes = {
    workspace: "ws",
    inPerson: (change = false) => may(change),
    read: async (path) => (files[path] === undefined ? null : { path, text: files[path], etag: "v1" }),
    save: async (asked) => (saves.push(asked), { saved: false, conflict: false, refused: false, ...answer }),
  };
  return { saves, of: { notes, roots: async () => ["projects", "work"] } };
}
const write = (made, more) => writeDecision({ ...made.of, proposal, evidence, id, ...more });

test("a session that is no person's own reads nothing, by either way of sharing a read", async () => {
  const { of } = world({ may: () => false });
  for (const sheets of [null, new Map()]) {
    await assert.rejects(requireDecisionAccess({ ...of, project: "orbit", sheets }), /access refused/);
    await assert.rejects(readDecisionStep({ ...of, project: "orbit", step: "check", decision: "launch", sheets }), /access refused/);
  }
});

test("a pass that shares reads still refuses a session that may not read them", async () => {
  const sheets = new Map();
  await requireDecisionAccess({ ...world().of, project: "orbit", sheets });
  await assert.rejects(requireDecisionAccess({ ...world({ may: () => false }).of, project: "orbit", sheets }), /access refused/);
});

test("who may only read writes nothing, and neither does an approval meant for another workspace", async () => {
  const reader = world({ may: (change) => !change });
  await assert.rejects(write(reader), /access refused/);
  const other = world();
  await assert.rejects(write(other, { proposal: { ...proposal, workspace: "other" } }), /Invalid lifecycle decision receipt/);
  assert.deepEqual([...reader.saves, ...other.saves], []);
});

test("two sheets for one name are refused, as neither can be told to be the project's", async () => {
  const made = world({ files: { "projects/orbit/lifecycle.csv": SHEET(), "work/orbit/lifecycle.csv": SHEET() } });
  await assert.rejects(write(made), /sheet unavailable/);
  assert.deepEqual(made.saves, []);
});

test("the owner is woken only once no other approval is owed", async () => {
  assert.deepEqual((await write(world())).resume, { owner: "Ops", key: evidence });
  const owed = world({ files: { "projects/orbit/lifecycle.csv": SHEET("launch;legal") } });
  assert.equal((await write(owed)).resume, null);
  assert.equal(owed.saves.length, 1);
});

test("a save that was refused, or came second, is never told as an approval written", async () => {
  await assert.rejects(write(world({ answer: { saved: false, refused: true } })), /write refused/);
  await assert.rejects(write(world({ answer: { saved: false, conflict: true } })), /write conflict/);
});
