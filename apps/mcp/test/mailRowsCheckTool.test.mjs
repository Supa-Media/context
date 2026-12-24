// `manage mail_archive { rows }` (SUPA-292): an owner asks how far Agent Mail's rows are filled and whether they
// agree with the notes. It is the launch's one gate, so who may ask and what it passes on are held here.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The owner check dropped → "only an owner's own connection may ask" fails.
//  2. `...read.judged` dropped from the ask → "the object is asked as the judged reader, with the cursor" fails.
//  3. The switch check dropped → "off, the object is never asked" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rowsArgsProblem, toolMailRows } from "../src/tools/mailRowsCheck.js";

const owner = { env: { CONTEXT_MAIL_ROWS: "on" }, actor: { role: "owner" }, objectReading: {} };
const textOf = (result) => result.content[0].text;
function reader(answers, asked = []) {
  return () => ({
    judged: { scope: "private", groups: [] },
    settledBehind: (answer) => answer?.behind === true,
    client: { mailRows: { status: async (fields) => (asked.push(["status", fields]), answers.status), check: async (fields) => (asked.push(["check", fields]), answers.check) } },
  });
}

test("the arguments: rows is status or check, cursor only with check, nothing else", () => {
  assert.equal(rowsArgsProblem({ rows: "status" }), null);
  assert.equal(rowsArgsProblem({ rows: "check", cursor: "notes/a.md" }), null);
  for (const bad of [{ rows: "fill" }, { rows: true }, { rows: "status", cursor: "notes/a.md" }, { rows: "check", cursor: "" }, { rows: "check", cursor: 3 }, { rows: "check", dry_run: false }]) assert.equal(typeof rowsArgsProblem(bad), "string");
});

test("only an owner's own connection may ask", async () => {
  const asked = [];
  for (const [store, scope] of [[{ ...owner, actor: { role: "editor" } }, "private"], [owner, "team"], [{ ...owner, actor: { role: "owner", groupChat: true } }, "private"], [{ ...owner, actor: undefined }, "private"]]) {
    const result = await toolMailRows(store, scope, { rows: "status" }, { reader: reader({ status: { served: true, ok: true, filled: true } }, asked) });
    assert.equal(result.isError, true);
  }
  assert.deepEqual(asked, []);
  // And an object that says the asker is no owner is believed.
  assert.equal((await toolMailRows(owner, "private", { rows: "status" }, { reader: reader({ status: { served: true, ok: false, reason: "owner" } }) })).isError, true);
});

test("off, the object is never asked", async () => {
  const asked = [];
  const result = await toolMailRows({ ...owner, env: {} }, "private", { rows: "check" }, { reader: reader({}, asked) });
  assert.match(textOf(result), /are off here/);
  assert.deepEqual(asked, []);
});

test("the object is asked as the judged reader, with the cursor, and its counts come back", async () => {
  const asked = [];
  const answers = { status: { served: true, ok: true, filled: true, failed: 0, notes: 4, threads: 9, messages: 30 }, check: { served: true, ok: true, notes: 2, threads: 5, messages: 11, differ: 0, differences: [], next: "notes/b.md" } };
  const status = await toolMailRows(owner, "private", { rows: "status" }, { reader: reader(answers, asked) });
  assert.match(textOf(status), /^The fill is finished: 4 mail notes, 9 threads, 30 messages\./);
  const check = await toolMailRows(owner, "private", { rows: "check", cursor: "notes/a.md" }, { reader: reader(answers, asked) });
  assert.match(textOf(check), /^No difference in this page; pass next as cursor/);
  assert.equal(JSON.parse(textOf(check).split("\n\n")[1]).next, "notes/b.md");
  assert.deepEqual(asked, [["status", { scope: "private", groups: [] }], ["check", { cursor: "notes/a.md", scope: "private", groups: [] }]]);
  const off = await toolMailRows(owner, "private", { rows: "check" }, { reader: reader({ check: { ...answers.check, differ: 3, next: null } }) });
  assert.match(textOf(off), /^3 differ in this page; this was the last page/);
});

test("an object that cannot answer changes nothing and says so", async () => {
  for (const answer of [{ served: false }, { served: true, behind: true }]) assert.equal((await toolMailRows(owner, "private", { rows: "status" }, { reader: reader({ status: answer }) })).isError, true);
  assert.equal((await toolMailRows(owner, "private", { rows: "status" }, { reader: () => null })).isError, true);
  const throws = () => ({ judged: {}, settledBehind: () => false, client: { mailRows: { status: async () => { throw new Error("reset"); } } } });
  assert.equal((await toolMailRows(owner, "private", { rows: "status" }, { reader: throws })).isError, true);
});
