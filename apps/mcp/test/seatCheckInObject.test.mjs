/**
 * What recording a check's verdict costs in a workspace on its own object. The step's ceiling (`LIMITS` in
 * `src/approvals/recordAnswer.js`) is set by workspaces that aren't on one, where each save also writes `activity.md`,
 * so it says nothing of a rise here: these numbers do. The reads leave room for two that a busy machine can repeat.
 * They may go down. Before raising one, find what now writes more.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { inWorld } from "./planningCloseWorld.mjs";
import { plan, VERSION } from "./seatCheckWorld.mjs";

const D = "projects/gate";
const NOTES = {
  "projects/lifecycle.csv": "id:text,step:text,type:text,seat:text,owner:text,done when:text,check:text\ncode-check,Code approved,subagent approval,cto,project builder,no serious finding,Read the guide\n",
  [`${D}/about.md`]: "---\ntitle: Gate\nstatus: in progress\nid: ALICE-1\nassignee: Wren\n---\n# Gate\n",
  [`${D}/lifecycle.csv`]: plan,
  [`${D}/activity.csv`]: "event_id,timestamp,step_id,event,actor,attempt,duration_min,reason,evidence,run_id,caused_by\n",
  [`${D}/mail.md`]: "---\ntitle: Gate mail\nkind: mail\n---\n# Gate mail\n",
  "organization/positions/cto/about.md": "---\ntitle: CTO\n---\n# CTO\n",
};

/** One verdict's `answer_recorded` line, in a project with mail already or with none yet. */
async function recorded(mail) {
  let line;
  const notes = { ...NOTES };
  if (!mail) delete notes[`${D}/mail.md`];
  await inWorld({ notes }, async (w) => {
    await workspaceClient(w.env, "pAlice").rules.put({ etag: "m.2", accessVersion: 2, folders: ["areas", "projects", "organization"].map((prefix) => ({ prefix, visibility: "team" })), notes: [] }, "member");
    const check = (args) => w.tool("write", { action: "seat_check", args: { project: D, step: "code-check", ...args } });
    const start = await check({ op: "start", version: VERSION });
    const ticket = /"ticket":"([0-9a-f]+)"/.exec(start.text)?.[1];
    assert.ok(ticket, start.text);
    await w.settled();
    const real = console.log;
    console.log = (said) => { if (/"answer_recorded"/.test(said)) line = JSON.parse(said); };
    try {
      const said = await check({ op: "verdict", ticket, result: "fail", reasons: "no" });
      assert.equal(said.isError, false, said.text);
      assert.match(said.text, /You are done/);
    } finally {
      console.log = real;
    }
  });
  return line;
}

test("a verdict in a workspace on its object costs what it usually does", async () => {
  for (const [mail, most] of [[true, { reads: 22, writes: 6 }], [false, { reads: 25, writes: 8 }]]) {
    const { outcome, reads, writes } = await recorded(mail);
    assert.equal(outcome, "saved");
    assert.ok(reads <= most.reads && writes <= most.writes, `${mail ? "mail there" : "no mail yet"}: ${reads} reads and ${writes} writes`);
  }
});
