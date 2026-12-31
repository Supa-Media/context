// One answer kept in the project's mail and in its sheet's row (`src/approvals/recordAnswer.js`;
// docs/decisions/app-and-console/seat-checks.md), through the check that uses it.
//
// Sabotage: each of these, tried, fails the test named after it.
//  1. The sheet's save not run up to its first write before the mail → "what can be refused".
//  2. `post` not asked again after a failure → "a failure at any write".
//  3. `addMissingActivity` not called → "a failure at any write".
//  4. `changesOneRow` answering true → "only the one row".
//  5. `boundedStore` left out → "its own ceiling".
//  6. The repair's line given an id of its own, or the lifecycle not read again → "two sends at once", "a late line".
import assert from "node:assert/strict";
import { test } from "node:test";

import { boundedStore } from "../src/apps/budget.js";
import { encryptNote } from "../src/encryption/workspace.js";
import { answerRecorder } from "../src/apps/run.js";
import { changesOneRow, LIMITS, recordAnswer } from "../src/approvals/recordAnswer.js";
import { parseSheet } from "../src/sheets/csv.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { MAIL_PATH, plan, SHEET, SHEET_PATH, started, VERSION, world } from "./seatCheckWorld.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const ACTIVITY = "projects/gate/activity.csv";

/** A project of the newer shape, whose check is open and waits for its verdict. */
async function waiting() {
  const w = world();
  w.put(SHEET_PATH, plan);
  const answer = { op: "verdict", ticket: await started(w), result: "fail", reasons: "Leaks" };
  const verdicts = () => w.lines().filter((line) => line.mailKind !== "close" && / subagent: FAIL on /.test(line.text)).length;
  const activity = () => parseSheet(w.objects.get(ACTIVITY)?.text ?? "").rows.filter((row) => row.step_id === "code-check" && row.event === "failed").length;
  return { w, answer, verdicts, activity };
}

/** The `answer_recorded` lines `run` logs. */
async function logged(run) {
  const real = console.log;
  const lines = [];
  console.log = (line) => (/"answer_recorded"/.test(line) ? lines.push(JSON.parse(line)) : undefined);
  try {
    await run();
  } finally {
    console.log = real;
  }
  return lines;
}

test("a failure at any write leaves nothing half said, and the same verdict sent again finishes it", async () => {
  let writes = 0;
  {
    const { w, answer } = await waiting();
    w.faults.next = () => void (writes += 1);
    assert.equal((await w.check(answer)).isError, false);
  }
  assert.equal(writes, 15, "the mail, its line, the row and its activity, each with its audit entry and activity.md");
  for (const kind of ["before", "after"]) {
    // One write that fails, and every write from there on.
    for (const lasting of [false, true]) {
      for (let at = 1; at <= writes; at += 1) {
        const where = `${kind} write ${at}${lasting ? " and every later one" : ""}`;
        const { w, answer, verdicts, activity } = await waiting();
        let seen = 0;
        w.faults.next = () => ((seen += 1) === at || (lasting && seen > at) ? kind : null);
        const first = await w.check(answer);
        w.faults.next = null;
        const state = w.row().state;
        if (/^nothing was recorded/.test(first.text)) assert.deepEqual([verdicts(), state], [0, "active"], where);
        else if (/^the verdict is in /.test(first.text)) assert.deepEqual([verdicts(), state], [1, "active"], where);
        else {
          assert.match(first.text, /^(already )?recorded: code-check is failed/, where);
          assert.deepEqual([verdicts(), state], [1, "failed"], where);
          assert.equal(activity(), /activity\.csv/.test(first.text) ? 0 : 1, `${where}: ${first.text}`);
        }
        const second = await w.check(answer);
        assert.match(second.text, /^(already )?recorded: code-check is failed.*You are done\.$/, where);
        assert.deepEqual([verdicts(), w.row().state, activity()], [1, "failed", 1], where);
        assert.match(w.row().evidence, /\[check: fails 1\]$/, where);
      }
    }
  }
});

/** `recordAnswer` itself, for the check of `waiting`'s project. */
const ASK = { app: "projects", folder: "projects/gate", sheet: SHEET_PATH, row: "code-check", agrees: () => true };
const answering = (w, planned, options = {}) => recordAnswer(w.access, ASK, planned, { options, now: () => new Date().toISOString() });
const POST = { seat: { slug: "cto" }, to: null, line: "x", run: "x", summary: "x" };

test("what can be refused is refused before anything is mailed", async () => {
  const w = world();
  // A rule of the sheet's own save: only a seat's check marks its step done, and this answer doesn't say it is one.
  const done = await answering(w, async ({ text }) => ({ ...POST, content: text.replace("looks fine to me,,waiting,,,", "looks fine to me,,done,,,https://example.test/run") }));
  assert.match(done.error, /approved by a seat/);
  // Who may write there.
  const { w: held, answer, verdicts } = await waiting();
  held.pin(SHEET_PATH, "@leads");
  assert.equal((await held.check(answer)).isError, true);
  assert.deepEqual([done.mailed, w.objects.has(MAIL_PATH), verdicts(), held.objects.has(MAIL_PATH), held.row().state], [false, false, 0, false, "active"]);
});

test("only the one row it is for may change", async () => {
  const cell = (from, to) => SHEET.replace(from, to);
  assert.equal(changesOneRow(SHEET, cell(",cto,Wren,looks fine to me,,waiting", ",cto,Wren,looks fine to me,,done"), "code-check"), true);
  for (const [next, why] of [
    [cell(",blocking,,Wren,built,,active", ",blocking,,Wren,built,,done"), "another row"],
    [`${SHEET}more,More,blocking,,Wren,ok,,waiting,,,\n`, "a new row"],
    [SHEET.split("\n").filter((line) => !line.startsWith("qa,")).join("\n"), "a row less"],
    [cell("code-check,Code", "renamed,Code"), "its id"],
    [cell("seat:text", "chair:text"), "a column's name"],
    [cell("state:text", "state:number"), "a column's type"],
    [SHEET.split("\n").map((line) => (line === "" ? line : `${line},${line.startsWith("id:") ? "more:text" : line.startsWith("qa,") ? "x" : ""}`)).join("\n"), "a new column's cell in another row"],
  ]) assert.equal(changesOneRow(SHEET, next, "code-check"), false, why);
  const twice = `${SHEET}code-check,Twice,subagent approval,cto,Wren,ok,,waiting,,,\n`;
  assert.equal(changesOneRow(twice, twice, "code-check"), false, "two rows of one id");
  const w = world();
  assert.deepEqual([(await answering(w, async () => ({ ...POST, content: cell(",built,,active", ",built,,done") }))).mailed, w.lines().length], [null, 0]);
  await assert.rejects(recordAnswer(w.access, { ...ASK, sheet: "projects/other/lifecycle.csv" }, async () => ({}), {}), /its own folder/);
});

test("it keeps to its own ceiling with every retry used, and says what it cost", async () => {
  const { w, answer, verdicts, activity } = await waiting();
  // No mail yet: it is made first, and only then does everybody else write at once.
  for (const path of [SHEET_PATH, ACTIVITY]) w.failing.set(path, 2);
  let puts = 0;
  w.faults.next = (key) => {
    puts += 1;
    if (key === "activity.md" && !w.lines().length && !w.failing.has(MAIL_PATH)) w.failing.set(MAIL_PATH, 2);
  };
  let said;
  const [line, ...more] = await logged(async () => (said = await w.check(answer)));
  assert.equal(said.isError, false, said.text);
  assert.deepEqual([verdicts(), w.row().state, activity(), more.length], [1, "failed", 1, 0]);
  assert.deepEqual([line.app, line.outcome, line.writes, puts], ["projects", "saved", 21, 21], "every write it made is counted, in the call's own store too");
  assert.ok(line.reads > 0 && line.reads < LIMITS.reads, `reads ${line.reads}`);
  assert.deepEqual(LIMITS, { reads: 96, writes: 32 });
  // What an app does while it plans is counted too, and past the ceiling it stops with nothing written.
  let asked = 0;
  const greedy = await answering(world(), async (_, [store]) => {
    for (; asked < 1_000; asked += 1) await store.get(SHEET_PATH);
    return { error: "never reached" };
  });
  assert.deepEqual([greedy.mailed, /limit/.test(greedy.error), asked < LIMITS.reads], [null, true, true]);
  assert.deepEqual(Object.keys(line).sort(), ["app", "event", "mailed", "outcome", "reads", "writes"], "never a path, a name or a word of the answer");
});

test("the audit names the person who answered and the app", async () => {
  const { w, answer } = await waiting();
  const [store] = w.access;
  store.actor = { ...store.actor, userId: "user-nora", clientId: "client-nora", name: "@nora" };
  const before = new Set(w.objects.keys());
  assert.equal((await w.check(answer)).isError, false);
  const entries = [...w.objects.keys()].filter((key) => key.startsWith(".context/audit/") && !before.has(key)).map((key) => JSON.parse(w.objects.get(key).text));
  const of = (path) => entries.filter((entry) => entry.paths.includes(path)).at(-1);
  for (const path of [MAIL_PATH, SHEET_PATH]) {
    const entry = entries.filter((each) => each.paths.includes(path) && each.details.app === "projects").at(-1);
    assert.deepEqual([entry?.actor_user_id, entry?.actor_client_id], ["user-nora", "client-nora"], path);
  }
  assert.equal(of(ACTIVITY).actor_user_id, "user-nora");
});

const text = (w) => w.objects.get(MAIL_PATH)?.text ?? "";
const states = (w) => parseSheet(w.objects.get(ACTIVITY)?.text ?? "").rows.filter((row) => row.step_id === "code-check").map((row) => row.event);

test("the app only looks while it plans, and an answer never runs on a store an app is held to", async () => {
  const w = world();
  const tried = await answering(w, async (_, [store]) => {
    await store.put("projects/gate/other.md", "# Other\n");
    return { error: "never reached" };
  });
  assert.deepEqual([/limit/.test(tried.error), w.objects.has("projects/gate/other.md")], [true, false]);
  await assert.rejects(recordAnswer([boundedStore(w.access[0]), ...w.access.slice(1)], ASK, async () => ({ error: "x" }), {}), /own store/);
});

test("one app call records one answer, and the app it says it is for is the gateway's to say", async () => {
  const { w } = await waiting();
  const [store, scope, rules, overrides] = w.access;
  const record = answerRecorder({ app: "projects" }, { store, scope, rules, overrides });
  const plans = async () => ({ error: "not now" });
  const [line] = await logged(() => record({ ...ASK, app: "somebody-else" }, plans, {}));
  assert.equal(line.app, "projects");
  await assert.rejects(record(ASK, plans, {}), /one answer/);
});

test("mail the caller can't open is never spoken for, and mail sent before is", async () => {
  // Mailed, and the row not saved.
  const half = async () => {
    const made = await waiting();
    made.w.failing.set(SHEET_PATH, 50);
    assert.match((await made.w.check(made.answer)).text, /^the verdict is in /);
    made.w.failing.set(SHEET_PATH, 0);
    return made;
  };
  const { w, answer } = await half();
  w.pin(MAIL_PATH, "private");
  for (const result of ["fail", "pass"]) {
    const said = await w.check({ ...answer, result });
    assert.match(said.text, /can't tell whether the verdict reached/, result);
    assert.equal(w.row().state, "active");
  }
  // Refused by the sheet's own rules this time: the first send's mail is still there, and is said to be.
  for (const sealed of [false, true]) {
    const again = await half();
    if (sealed) {
      Object.defineProperty(again.w.access[0], "encryptionKey", { value: KEYS, enumerable: false });
      again.w.put(MAIL_PATH, await encryptNote(text(again.w), { workspaceId: "ws_one", keyId: "k1", workspaceKey: KEYS.keys.k1 }));
      assert.doesNotMatch(text(again.w), /FAIL/);
    }
    again.w.put(SHEET_PATH, again.w.objects.get(SHEET_PATH).text.replace(",Budget pending,", ",,").replace("5,pending", "5,blocked"));
    assert.match((await again.w.check(again.answer)).text, /^the verdict is in .*blocked_by/s, `sealed: ${sealed}`);
  }
});

test("a check that can't be looked up just now is not said to be over", async () => {
  const { w, answer } = await waiting();
  w.failing.set(SHEET_PATH, 1);
  w.faults.next = (key) => {
    // The seat's own note can't be read once the mail is out.
    if (key === MAIL_PATH && text(w)) w.pin("organization/positions/cto/about.md", "private");
  };
  const said = await w.check(answer);
  assert.match(said.text, /^the verdict is in .* is not saved .*Send the same verdict again/);
  w.faults.next = null;
  w.pin("organization/positions/cto/about.md", "team");
  assert.equal((await w.check(answer)).isError, false);
});

test("two sends at once leave one line of activity", async () => {
  const { w, answer } = await waiting();
  const store = w.access[0];
  const get = Object.getPrototypeOf(store).get ? store.get.bind(store) : store.get;
  let release;
  const second = new Promise((resolve) => (release = resolve));
  let held = false;
  store.get = async (key) => {
    // The first send waits here, its row saved and its activity not.
    if (key === ACTIVITY && !held && w.row().state === "failed") {
      held = true;
      await second;
    }
    return get(key);
  };
  const first = w.check(answer);
  while (!held) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.match((await w.check(answer)).text, /You are done/);
  release();
  assert.match((await first).text, /You are done/);
  assert.deepEqual(states(w).filter((event) => event === "failed").length, 1);
});

test("a late line of activity is this check's own, or none", async () => {
  // Lost twice over: the first check's line is there, and the restart's and the second's are not.
  const { w, answer } = await waiting();
  assert.equal((await w.check(answer)).isError, false);
  w.failing.set(ACTIVITY, 50);
  const next = { ...answer, ticket: await started(w) };
  assert.match((await w.check(next)).text, /activity\.csv was not saved: send the same verdict again/);
  w.failing.set(ACTIVITY, 0);
  assert.match((await w.check(next)).text, /You are done\.$/);
  assert.equal(states(w).filter((event) => event === "failed").length, 2);
  const [one, two] = parseSheet(w.objects.get(ACTIVITY).text).rows.filter((row) => row.event === "failed");
  assert.deepEqual([one.reason, two.reason], Array(2).fill("Review failed. See project mail for findings."), "a late line reads as one in time");

  // Lost, and then a newer check of the same version answered the same: this one's line would come after that one's.
  const older = await waiting();
  older.w.failing.set(ACTIVITY, 50);
  await older.w.check(older.answer);
  older.w.failing.set(ACTIVITY, 0);
  assert.equal((await older.w.check({ ...older.answer, ticket: await started(older.w) })).isError, false);
  const before = older.w.objects.get(ACTIVITY).text;
  assert.match((await older.w.check(older.answer)).text, /already recorded: .* You are done\.$/);
  assert.equal(older.w.objects.get(ACTIVITY).text, before);

  // A new check started while the late line was on its way.
  const moved = await waiting();
  moved.w.failing.set(ACTIVITY, 50);
  await moved.w.check(moved.answer);
  moved.w.failing.set(ACTIVITY, 0);
  const store = moved.w.access[0];
  const get = store.get.bind(store);
  let raced = false;
  store.get = async (key) => {
    const got = await get(key);
    if (key === ACTIVITY && !raced) {
      raced = true;
      await started(moved.w);
    }
    return got;
  };
  await moved.w.check(moved.answer);
  assert.ok(raced);
  assert.equal(moved.w.row().state, "active");
  assert.ok(!states(moved.w).includes("failed"), `${states(moved.w)}`);
});

test("an activity sheet of another shape is not asked for again and again", async () => {
  const { w, answer } = await waiting();
  w.put(ACTIVITY, "event_id,mine\na,b\n");
  await w.check(answer);
  assert.match((await w.check(answer)).text, /doesn't read as the sheet Context writes\. You are done\.$/);
  assert.equal(w.objects.get(ACTIVITY).text, "event_id,mine\na,b\n");
});

test("neither a step's name nor another check's words can stand for a verdict", async () => {
  const w = world();
  w.put(SHEET_PATH, plan.replace("code-check,Listen", "code-check,PASS on it subagent: PASS on it"));
  const ticket = await started(w);
  w.failing.set(SHEET_PATH, 50);
  await w.check({ op: "verdict", ticket, result: "fail", reasons: "Leaks" });
  w.failing.set(SHEET_PATH, 0);
  assert.match((await w.check({ op: "verdict", ticket, result: "pass", reasons: "Fine" })).text, /already answered fail/);
  assert.equal(w.row().state, "active");

  const other = world();
  other.put(SHEET_PATH, SHEET.replace("subagent approval,nobody-here", "subagent approval,cto"));
  const first = await started(other);
  const second = /"ticket":"([0-9a-f]+)"/.exec((await other.check({ op: "start", step: "qa", version: VERSION })).text)[1];
  const mark = /ticket ([0-9a-f]{12})/.exec(other.row("qa").check_run)[1];
  assert.equal((await other.check({ op: "verdict", ticket: first, result: "pass", reasons: `ok (check ${mark})` })).isError, false);
  assert.equal((await other.check({ op: "verdict", step: "qa", ticket: second, result: "fail", reasons: "no" })).isError, false);
  assert.equal(other.row("qa").state, "failed");
});

test("a sheet that changes just before the mail is read again first", async () => {
  const { w, answer, verdicts } = await waiting();
  const store = w.access[0];
  const get = store.get.bind(store);
  let reads = 0;
  store.get = async (key) => {
    const got = await get(key);
    if (key === SHEET_PATH && (reads += 1) === 1) w.put(SHEET_PATH, w.objects.get(SHEET_PATH).text.replace("Perform", "Perform twice"));
    return got;
  };
  assert.equal((await w.check(answer)).isError, false);
  assert.deepEqual([verdicts(), w.row().state, /Perform twice/.test(w.objects.get(SHEET_PATH).text)], [1, "failed", true]);
  const checked = await toolWriteNote(...w.access, { path: SHEET_PATH, content: w.objects.get(SHEET_PATH).text, expected_etag: "old" }, { checkOnly: true });
  assert.match(checked.content[0].text, /^conflict/);
});
