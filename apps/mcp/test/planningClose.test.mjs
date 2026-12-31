// The planning step closes itself once the project note has the facts (`packages/projects/planningClose.js`, run by `src/projects/planningClose.js`, SUPA-357, @supa
// projects/planning-step-closes-itself). Through the Worker and a real workspace object, fake values only.
//
// Sabotage record, each applied alone and confirmed to fail a case here (2026-12-24): the write without `expected_etag`;
// no `ownersProblem`; no check of the rows' `builder` cell; no `PLACEHOLDER`, and one that matches inside a word; the
// shared reader's state in place of the cell's; no current-step, approvers or waiting_on rule; no `stillCurrent`; the
// note read before the sheet; no `closesPlanning` guard; the switch ignored; the link overwritten; each of the four hooks
// (`tools/session.js`, `live/collaborationRoute.js`, and the update and the new note in `live/noteWriteRoute.js`)
// removed. From the two reviews: any change to the note counted as typing; no pause; no code row, or two, or two planning
// rows allowed; P5 to P9 accepted; an unreadable sheet let through; the self-review half of the approvers rule, either
// half of the Lab test chat guard, and the wait where the host can't defer, removed; no `summary`.
import test from "node:test";
import assert from "node:assert/strict";

import { LAB_SANDBOX_KEY } from "../src/labSandbox/policy.js";
import { closePlanningAfterTool } from "../src/projects/planningClose.js";
import { parseSheet } from "../src/sheets/csv.js";

let inWorld = null;
let skip = false;
try {
  await import("node:sqlite");
  ({ inWorld } = await import("./planningCloseWorld.mjs"));
} catch (error) {
  if (error?.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
  skip = "node:sqlite is not in this Node";
}
const ABOUT = "projects/orbit/about.md";
const SHEET = "projects/orbit/lifecycle.csv";

const FACTS = { status: "in progress", priority: "P2", estimate: "3 hours", builder: "Forge" };
const about = (over = {}, body = "Plan the orbit.") => {
  const lines = Object.entries({ ...FACTS, ...over }).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`);
  return `---\nid: ALICE-1\n${lines.join("\n")}\ncreated: 2026-12-01\nmodified: 2026-12-01\n---\n# Orbit\n\n${body}\n`;
};
const HEAD = ["id", "step", "type", "owner", "approvers", "done when", "waiting_on", "state", "by", "at", "link", "approved", "builder"];
const ROWS = {
  brief: { step: "Write the brief", type: "blocking", owner: "Forge", "done when": "the brief exists", state: "done", link: "projects/orbit/brief.md" },
  fields: { step: "Planning and assignment", type: "blocking", owner: "Forge", "done when": "Estimate, priority and builder are recorded in about.md.", state: "waiting" },
  code: { step: "Code complete", type: "blocking", owner: "Forge", "done when": "every PR is merged", state: "waiting" },
  ux: { step: "UX review", type: "verification", owner: "Forge", "done when": "builder's UX subagent result recorded in this row", state: "waiting", builder: "Forge" },
  qa: { step: "QA", type: "verification", owner: "Forge", "done when": "builder's QA subagent result recorded in this row", state: "waiting", builder: "Forge" },
  live: { step: "Live", type: "blocking", owner: "Bug Anvil", "done when": "deployed", state: "waiting" },
};
const quoted = (value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
/** A sheet as `ROWS`, with `over` (`{ fields: { state: "blocked" } }`) laid over it. */
const sheet = (over = {}) =>
  [HEAD, ...Object.entries(ROWS).map(([id, row]) => HEAD.map((name) => quoted(name === "id" ? id : String({ ...row, ...over[id] }[name] ?? ""))))].map((cells) => cells.join(",")).join("\n") + "\n";
const row = (text, id) => parseSheet(text).rows.find((each) => each.id === id);
const open = (over = {}) => ({ notes: { [ABOUT]: about(over) } });
const closes = (w) => w.lines.filter((line) => line.outcome === "closed").length;
const reasons = (w) => w.lines.filter((line) => line.outcome === "open").map((line) => line.reason);

/** The planning row closed by Context and every other cell of the sheet as it was in `before`. */
function assertClosed(w, before) {
  const after = w.sheet();
  const planning = row(after, "fields");
  assert.deepEqual([planning.state, planning.by, planning.link, planning.approved], ["done", "Context", ABOUT, ""]);
  assert.match(planning.at, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  for (const id of Object.keys(ROWS)) if (id !== "fields") assert.deepEqual(row(after, id), row(before, id), `${id} was changed`);
}

test("closes when a tool saves the last fact, and the code ask reaches the builder", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    assert.deepEqual(w.asks(), ["forge:fields"]);
    assert.deepEqual(reasons(w), ["estimate"]);
    const before = w.sheet();
    await w.write({ path: ABOUT, content: about(), expected_etag: (await w.tool("fetch", { id: ABOUT })).text.match(/^etag: (\S+)/m)[1] });
    assertClosed(w, before);
    assert.deepEqual(w.asks(), ["forge:code"]);
  }));

test("closes when one line of the note is edited, or a row is, by a tool", { skip }, () =>
  inWorld(open({ estimate: "TBD" }), async (w) => {
    await w.write({ path: SHEET, content: sheet({ brief: { state: "waiting", link: "" } }) });
    await w.write({ path: ABOUT, args: { edits: [{ old: "estimate: TBD", new: "estimate: 3 hours" }] } });
    assert.deepEqual(reasons(w), ["not_current", "not_current"], "the brief step is still open");
    const before = w.sheet();
    // The brief step finished last.
    await w.write({ action: "rows", args: { path: SHEET, update: { match: { id: "brief" }, set: { state: "done", link: "projects/orbit/brief.md" } } } });
    assertClosed(w, before.replace("the brief exists,,waiting,,,,", "the brief exists,,done,,,projects/orbit/brief.md,"));
    assert.deepEqual(w.asks(), ["forge:code"]);
  }));

test("closes when the last fact is saved in the app: a whole note, and a live edit, each once typing pauses", { skip }, async () => {
  for (const way of ["app", "typed"]) {
    await inWorld(open({ estimate: null }), async (w) => {
      await w.write({ path: SHEET, content: sheet() });
      const before = w.sheet();
      await w[way](ABOUT, about());
      assert.equal(row(w.sheet(), "fields").state, "waiting", "not before the pause");
      await w.settled();
      assertClosed(w, before);
      assert.deepEqual(w.lines.at(-1), { event: "planning_close", workspace: "pAlice", by: "app", outcome: "closed" });
      assert.deepEqual(w.asks(), ["forge:code"]);
    });
  }
});

test("a fact typed over in the pause: only the last save is judged, as the note then stands", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    const end = w.hold();
    await w.app(ABOUT, about({ estimate: "3" }));
    await w.app(ABOUT, about());
    end();
    await w.settled();
    assert.deepEqual(reasons(w), ["estimate", "typing"]);
    assert.equal(closes(w), 1);
  }));

test("nothing is written before the pause ends", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    const end = w.hold();
    await w.app(ABOUT, about());
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(w.saves().length, 1);
    end();
    await w.settled();
    assert.equal(closes(w), 1);
  }));

test("a comment in the pause is not typing: the save before it still closes planning", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    const end = w.hold();
    await w.app(ABOUT, about());
    // Its answer waits for a pause of its own, so the pauses end once the note holds it.
    const comment = w.tool("write", { action: "comment", path: ABOUT, args: { action: "add", quote: "Plan the orbit.", text: "By when?" } });
    const landed = () => w.files.puts.some((put) => put.text.includes("By when?") && put.text.includes("# Orbit"));
    for (let tries = 0; !landed() && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(landed(), true, "the comment changed the note");
    end();
    assert.equal((await comment).isError, false);
    await w.settled();
    assert.deepEqual(reasons(w), ["estimate"]);
    assert.equal(closes(w), 1);
  }));

test("a project's first save in the app, with no id and a blank owner: what Context fills in is not typing", { skip }, () =>
  inWorld({ notes: {} }, async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    assert.deepEqual(reasons(w), ["no_note"]);
    await w.app(ABOUT, about({ owner: "" }).replace("id: ALICE-1\n", ""));
    await w.settled();
    const note = (await w.tool("fetch", { id: ABOUT })).text;
    assert.match(note, /^id: ALICE-\d+$/m, "Context gave it an id");
    assert.match(note, /^owner: \S/m, "and an owner");
    assert.equal(closes(w), 1);
    assert.deepEqual(reasons(w), ["no_note"]);
  }));

test("a fact typed and taken out again in the app closes nothing", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    await w.app(ABOUT, about());
    await w.app(ABOUT, about({ estimate: null }));
    await w.settled();
    assert.equal(closes(w), 0);
    assert.equal(w.saves().length, 1);
  }));

test("a builder named last: nothing while the old owners stand, then it closes and the code ask reaches the builder", { skip }, () =>
  inWorld(open({ builder: null }), async (w) => {
    const old = { owner: "Bug Anvil", builder: "" };
    await w.write({ path: SHEET, content: sheet({ fields: { owner: "Bug Anvil" }, code: old, ux: old, qa: old }) });
    await w.write({ path: ABOUT, args: { edits: [{ old: "estimate: 3 hours", new: "estimate: 3 hours\nbuilder: Forge" }] } });
    assert.deepEqual(reasons(w), ["builder", "code_owner"]);
    assert.equal(w.saves().length, 1);
    assert.deepEqual(w.asks(), ["bug-anvil:fields"], "asked as today");
    for (const id of ["code", "ux", "qa"]) {
      assert.equal(closes(w), 0, `closed before ${id} was updated`);
      await w.write({ action: "rows", args: { path: SHEET, update: { match: { id }, set: { owner: "Forge" } } } });
    }
    assert.deepEqual(reasons(w).slice(2), ["check_owner", "check_owner"]);
    assert.equal(closes(w), 1);
    assert.deepEqual(w.asks(), ["forge:code"]);
  }));

/** One sheet save over a note; answers the reason the row stayed open, having checked that nothing was written. */
async function leftOpen(facts, rows, env = {}) {
  let reason;
  await inWorld({ ...open(facts), env }, async (w) => {
    await w.write({ path: SHEET, content: sheet(rows) });
    assert.equal(w.saves().length, 1, `written over: ${JSON.stringify([facts, rows])}`);
    reason = reasons(w)[0] ?? null;
  });
  return reason;
}
async function closesWith(facts, rows) {
  await inWorld(open(facts), async (w) => {
    await w.write({ path: SHEET, content: sheet(rows) });
    assert.equal(closes(w), 1, `left open (${reasons(w)}): ${JSON.stringify([facts, rows])}`);
  });
}

test("a placeholder is no builder and no estimate, with or without words after it, even on the code row", { skip }, async () => {
  for (const word of ["unassigned", "none", "TBD", "unassigned (queued)", "Nobody yet", "to be decided", "n/a", '"-"', '"?"', "pending sign-off", "TBC"]) {
    const plain = word.replaceAll('"', "");
    // Forge owns the rows beside it, since a save is refused when an owner reaches no inbox.
    const rows = { code: { owner: `${plain}; Forge` } };
    assert.equal(await leftOpen({ builder: word }, rows), "builder", word);
    assert.equal(await leftOpen({ estimate: word }, {}), "estimate", word);
  }
});

test("placeholders are whole words: a real value that starts like one counts", { skip }, async () => {
  for (const estimate of ["Nonesuch review, 2 hours", "No spend now; 3 hours", "$0.00 spend", "Size L. Nothing left to do", "2"]) await closesWith({ estimate }, {});
  const nonesuch = { owner: "Nonesuch; Forge", builder: "" };
  await closesWith({ builder: "Nonesuch" }, { code: nonesuch, ux: nonesuch, qa: nonesuch });
});

test("names match past capitals, hyphens and a note in brackets, and by nothing less", { skip }, async () => {
  const anvil = { owner: "bug-anvil", builder: "Bug Anvil (nights)" };
  await closesWith({ builder: "Bug Anvil (until January)" }, { code: { owner: "BUG ANVIL" }, ux: anvil, qa: anvil });
  assert.equal(await leftOpen({ builder: "Anvil" }, { code: { owner: "Bug Anvil" } }), "code_owner");
});

test("writes nothing, and says why, for every other row it must leave alone", { skip }, async () => {
  const cases = [
    ["priority", { priority: null }, {}],
    ["priority", { priority: "high" }, {}],
    ["priority", { priority: "P5" }, {}],
    ["priority", { priority: "P9" }, {}],
    ["estimate", { estimate: null }, {}],
    ["builder", { builder: null }, {}],
    ["state", {}, { fields: { state: "blocked" } }],
    ["state", {}, { fields: { state: "parked" } }],
    ["state", {}, { fields: { state: "failed" } }],
    ["state", {}, { fields: { state: "blocked (waiting on Ada)" } }],
    ["state", {}, { fields: { state: "" } }],
    [null, {}, { fields: { state: "skipped", link: "no planning" } }],
    [null, {}, { fields: { state: "done", link: ABOUT } }],
    ["waiting_on", {}, { fields: { waiting_on: "Bug Anvil" } }],
    ["approvers", {}, { fields: { approvers: "Bug Anvil" } }],
    ["approvers", {}, { fields: { approvers: "Builder's QA subagent" } }],
    ["not_current", {}, { brief: { state: "waiting" } }],
    ["rule", {}, { fields: { "done when": "the builder says so" } }],
    ["check_owner", {}, { qa: { owner: "Bug Anvil" } }],
    ["check_owner", {}, { ux: { builder: "Bug Anvil" } }],
  ];
  for (const [reason, facts, rows] of cases) assert.equal(await leftOpen(facts, rows), reason, JSON.stringify([facts, rows]));
  // Another reviewer's row is not the builder's to own.
  await closesWith({}, { qa: { owner: "Bug Anvil", "done when": "Bug Anvil signs off", builder: "" } });
});

test("a sheet with no code row, two, or two planning rows is left alone, and so is one that does not read back", { skip }, async () => {
  const lineOf = (id) => sheet().split("\n").find((line) => line.startsWith(`${id},`)) + "\n";
  const cases = [
    ["code_row", sheet().replace(lineOf("code"), "")],
    ["code_row", sheet() + lineOf("code")],
    ["sheet", sheet() + lineOf("fields")],
    ["sheet", sheet() + 'late,"never closed'],
  ];
  for (const [reason, text] of cases) {
    await inWorld(open({ estimate: null }), async (w) => {
      await w.write({ path: SHEET, content: sheet() });
      // Put in the bucket as it is: a tool's save may refuse such a sheet, and one can still arrive another way.
      const key = [...w.files.kept.keys()].find((each) => each.endsWith(".csv"));
      w.files.kept.set(key, { body: new TextEncoder().encode(text), etag: w.files.kept.get(key).etag });
      await w.write({ path: ABOUT, args: { edits: [{ old: "priority: P2", new: "priority: P2\nestimate: 3 hours" }] } });
      assert.equal(w.saves().length, 1, `written over: ${text}`);
      assert.equal(reasons(w).at(-1), reason, text);
    });
  }
});

test("the sheet's history says Context closed the step", { skip }, () =>
  inWorld(open(), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    assert.equal(closes(w), 1);
    const recorded = w.files.puts.filter((put) => put.key.includes("/.context/audit/")).map((put) => JSON.parse(put.text));
    const close = recorded.filter((entry) => entry.details.summary === "Context closed the planning step");
    assert.deepEqual(close.map((entry) => [entry.paths, entry.actor_user_id]), [[[SHEET], "uAlice"]]);
  }));

test("the switch: off, or left out, writes nothing and logs nothing", { skip }, async () => {
  for (const value of ["off", undefined]) assert.equal(await leftOpen({}, {}, { CONTEXT_PLANNING_CLOSES: value }), null);
});

test("a close that cannot be stored fails nothing: the tool's own save stands, and the log says so", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    w.files.beforePut = (key) => {
      if (key.endsWith(".csv")) throw new Error("the bucket is away");
    };
    await w.write({ path: ABOUT, args: { edits: [{ old: "priority: P2", new: "priority: P2\nestimate: 3 hours" }] } });
    assert.match((await w.tool("fetch", { id: ABOUT })).text, /estimate: 3 hours/);
    assert.equal(w.saves().length, 1);
    assert.equal(closes(w), 0);
    assert.ok(["error", "refused"].includes(reasons(w).at(-1)), String(reasons(w)));
  }));

test("a saver who can't see the sheet changes nothing, and nothing is said of it", { skip }, async () => {
  await inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    await w.holdSheetBack();
    assert.equal((await w.tool("fetch", { id: SHEET })).isError, true, "the sheet is held back");
    w.lines.length = 0;
    await w.write({ path: ABOUT, args: { edits: [{ old: "priority: P2", new: "priority: P2\nestimate: 3 hours" }] } });
    assert.equal(w.saves().length, 1);
    assert.deepEqual(w.lines, []);
  });
});

test("the sheet changed after it was read: nothing is written over it, and that save has its own turn", { skip }, () =>
  inWorld(open(), async (w) => {
    // The first read of the sheet is planning's own; the save that follows reads it again and must notice.
    const moved = sheet({ fields: { state: "blocked" } });
    let reads = 0;
    let saved = false;
    w.files.beforePut = () => { saved = true; };
    w.files.beforeGet = (key) => {
      if (!saved || !key.endsWith(".csv")) return;
      reads += 1;
      if (reads === 2) w.files.kept.set(key, { body: new TextEncoder().encode(moved), etag: '"moved"' });
    };
    await w.write({ path: SHEET, content: sheet() });
    assert.ok(reads >= 2, "the save read the sheet again");
    assert.equal(w.saves().length, 1);
    assert.deepEqual(reasons(w), ["changed"]);
  }));

test("a sheet saved by somebody else at the last moment wins", { skip }, () =>
  inWorld(open(), async (w) => {
    w.files.beforePut = (key, text) => {
      if (key.endsWith(".csv") && text.includes("Context")) w.files.kept.set(key, { body: new TextEncoder().encode(sheet()), etag: '"theirs"' });
    };
    await w.write({ path: SHEET, content: sheet() });
    assert.equal(w.saves().length, 1);
    assert.deepEqual(reasons(w), ["changed"]);
  }));

test("a fact taken out before the note's second read closes nothing", { skip }, () =>
  inWorld(open({ estimate: null }), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    w.lines.length = 0;
    let taken = false;
    w.files.beforeGet = async (key) => {
      if (taken || !key.endsWith(".csv")) return;
      taken = true;
      await w.tool("write", { path: ABOUT, args: { edits: [{ old: "estimate: 3 hours\n", new: "" }] } });
    };
    await w.write({ path: ABOUT, args: { edits: [{ old: "priority: P2", new: "priority: P2\nestimate: 3 hours" }] } });
    assert.equal(taken, true);
    assert.equal(w.saves().length, 1);
    assert.equal(closes(w), 0);
    assert.ok(reasons(w).includes("estimate"));
  }));

test("its own save: written once, sets nothing off again, and opens the next ask exactly once", { skip }, () =>
  inWorld(open(), async (w) => {
    await w.write({ path: SHEET, content: sheet() });
    assert.equal(w.saves().length, 2, "the tool's save and the one close");
    assert.equal(w.lines.length, 1, "one run: the close's own save set off none");
    const added = () => w.store.areaRoutines.inbox.events.of("forge").filter((each) => each.event === "asked").length;
    const asked = added();
    assert.deepEqual(w.asks(), ["forge:code"]);
    assert.equal(w.store.areaRoutines.inbox.check("Forge").filter((item) => item.thread === "lifecycle:code").length, 1);
    // A later save of the note finds planning closed: no write, no log line, no second ask.
    await w.write({ path: ABOUT, args: { edits: [{ old: "Plan the orbit.", new: "Plan the orbit again." }] } });
    assert.equal(w.saves().length, 2);
    assert.equal(w.lines.length, 1);
    assert.equal(added(), asked);
  }));

test("what the row's link already held is kept, and the log carries no word of either file", { skip }, () =>
  inWorld(open(), async (w) => {
    await w.write({ path: SHEET, content: sheet({ fields: { link: "https://example.test/plan" } }) });
    assert.equal(row(w.sheet(), "fields").link, `https://example.test/plan\n${ABOUT}`);
    assert.deepEqual(w.lines, [{ event: "planning_close", workspace: "pAlice", by: "tool", outcome: "closed" }]);
  }));

test("only a save of a project's own note or sheet sets it off", async () => {
  let ran = 0;
  const behind = [];
  const store = { env: { CONTEXT_PLANNING_CLOSES: "on" }, defer: (work) => { ran += 1; behind.push(work); } };
  const ok = { content: [{ type: "text", text: "ok" }] };
  const run = (call, over = {}, session = {}) => closePlanningAfterTool({ ...store, ...over }, { scope: "private", ...session }, { name: "write_note", result: ok, ...call }, () => assert.fail("saved"));
  await run({ name: "read_note", args: { path: ABOUT } });
  await run({ args: { path: "projects/orbit/brief.md" } });
  await run({ args: { path: ABOUT, comment: { text: "hello" } } });
  await run({ args: { path: ABOUT, mail: { text: "hello" } } });
  await run({ args: { path: ABOUT }, result: { ...ok, isError: true } });
  await run({ args: { path: SHEET }, options: { closesPlanning: true } });
  await run({ args: { path: ABOUT } }, { env: {} });
  // A Lab test chat, told by its session or by its turn's gate.
  await run({ args: { path: ABOUT } }, {}, { labSandbox: {} });
  await run({ args: { path: ABOUT } }, { env: { ...store.env, [LAB_SANDBOX_KEY]: { record: () => {} } } });
  assert.equal(ran, 0);
  await run({ args: { path: ABOUT } });
  await run({ args: { path: SHEET, rows: {} } });
  assert.equal(ran, 2, "the same calls without what ruled them out");
  // Neither may still be running, and logging, in the next test.
  assert.deepEqual(await Promise.all(behind), ["error", "error"]);
});

test("where the host can't run work behind the answer, the close is waited for", async () => {
  const said = [];
  const log = console.log;
  console.log = (line) => said.push(line);
  try {
    const store = { env: { CONTEXT_PLANNING_CLOSES: "on" }, list: () => new Promise((_, refuse) => setTimeout(refuse, 20, new Error("away"))) };
    store.get = store.list;
    await closePlanningAfterTool(store, { scope: "private" }, { name: "write_note", args: { path: ABOUT }, result: { content: [] } }, () => assert.fail("saved"));
  } finally {
    console.log = log;
  }
  assert.equal(said.filter((line) => String(line).includes("planning_close")).length, 1);
});
