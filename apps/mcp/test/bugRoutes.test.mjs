// Bug report routing, the workspace object's half (`src/workspaceStore/bugRoutes.js`, spec `projects/bug-report-routing`):
// one ask per report to the bot that holds its area, one nudge at 36 hours, escalation and a named miss at 48, moves
// when the holder changes, answers read from the thread, and nothing but ids, paths and times in any line.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { bugRoutes, BUG_NUDGE_MS, BUG_DUE_MS } from "../src/workspaceStore/bugRoutes.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

/** The object's SQL over node:sqlite; `writes` counts every statement that is not a read. */
function durableSql() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    writes: 0,
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      sql.writes += 1;
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  return sql;
}

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse("2026-12-04T09:00:00.000Z");
const ROOT = "areas";
const PARENT = "areas/product";
const AREA = "areas/product/feedback";
const SHEET = "data/usage/bug-reports.csv";
const REF = "0123456789abcdef0123456789abcdef";
const REF_B = "fedcba9876543210fedcba9876543210";
const SENTINEL = "SENTINEL-report-words-4471";

/** Bots by holder name: their card folders. Mail names are the lower-case, dashed holder names. */
const CARDS = {
  "Steve Jobs": { folder: "bots/desk/steve-jobs" },
  Hermes: { folder: "bots/desk/hermes" },
  "Area Bot": { folder: "bots/desk/area-bot" },
  "Parent Bot": { folder: "bots/desk/parent-bot" },
  "Tex Worker": { folder: "bots/desk/tex-worker" },
};
const mailName = (holder) => holder.toLowerCase().replace(/\s+/g, "-");
const iso = (ms) => new Date(ms).toISOString();
const MAIL_HEAD = "# Mail from bug routing\n";

/**
 * A workspace object's bug routing with a clock, notes, bots and captured logs. Notes are `files` (path → {id, text});
 * `props` is each path's front matter. `deliver` writes routed lines into the mailbox notes, as the gateway does.
 */
function world({ flag = "on", sheetOpen = () => true } = {}) {
  let clock = T0;
  const sql = durableSql();
  const props = new Map();
  const files = new Map();
  const logs = [];
  const createFile = (path) => {
    const file = { id: `m${files.size}`, text: MAIL_HEAD };
    files.set(path, file);
    return file;
  };
  const facts = {
    props: ({ paths }) => ({
      props: paths
        .filter((path) => props.has(path))
        .map((path) => ({ path, props: JSON.stringify({ properties: props.get(path) }), sealed: false })),
    }),
  };
  const rows = {
    byPath: (path) => (files.has(path) ? { noteId: files.get(path).id, path } : null),
    filesUnder: (prefix) => [...files.keys()].filter((path) => path.startsWith(prefix)).map((path) => ({ path })),
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      const file = [...files.values()].find((each) => each.id === id);
      return file ? { body: new TextEncoder().encode(file.text) } : null;
    },
  };
  const bots = {
    cardOf: (holder) => CARDS[holder] ?? null,
    mailOf: (holder) => mailName(holder),
  };
  const route = bugRoutes(sql, {
    env: { CONTEXT_BUG_ROUTING: flag },
    facts,
    bots,
    rows,
    objects,
    areasRoot: () => ROOT,
    sheetOpen,
    now: () => clock,
    log: (line) => logs.push(line),
  });
  const deliver = (lines) => {
    for (const line of lines) {
      const file = files.get(line.path) ?? createFile(line.path);
      const change = mail.appendMail(file.text, {
        at: line.at,
        from: "bug-routing",
        app: "Context",
        to: line.to,
        mailKind: line.mailKind,
        text: line.text,
        replyTo: line.replyTo ?? undefined,
      });
      assert.equal(change.error, undefined);
      const [edit] = change.changes;
      file.text = file.text.slice(0, edit.from) + edit.insert + file.text.slice(edit.to);
    }
  };
  const setAbout = (area, fields) => props.set(`${area}/about.md`, fields);
  /** A tex-bugs note: its front matter in `props`, its body (never read here) in `files`. */
  const bugNote = (name, fields, body) => {
    const path = `${ROOT}/tex-bugs/${name}.md`;
    props.set(path, fields);
    files.set(path, { id: `b-${name}`, text: body });
    return path;
  };
  return {
    sql,
    route,
    logs,
    deliver,
    setAbout,
    bugNote,
    files,
    setNow: (ms) => {
      clock = ms;
    },
    /** A plan at `ms` for `reports` on the sheet and the area. */
    planAt: (ms, reports = [], area = AREA, extra = {}) => {
      clock = ms;
      return route.plan({ sheet: SHEET, area, reports, ...extra });
    },
  };
}

const report = (ref, filed = T0, answered = false, channel = "") => ({ ref, filed, answered, channel });
const CHANNELS = { tex: "Tex Worker", "tex-group": "Tex Worker" };

test("holder is read from about.md at send time", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  // Filed under Area Bot; the holder changes before the first plan, and the ask goes to whoever holds it at send time.
  w.setAbout(AREA, { owner: "Hermes" });
  const out = w.planAt(T0 + HOUR, [report(REF)]);
  const asks = out.lines.filter((line) => line.stage === "ask");
  assert.equal(asks.length, 1);
  assert.equal(asks[0].to, "hermes");
  assert.equal(asks[0].path, "bots/desk/hermes/mail/bug-routing.md");
});

test("a stuck sync's holder is the bug area's, or the nearest above it; nothing with the flag off", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Hermes" });
  assert.deepEqual(w.route.holder({ area: AREA }), { served: true, holder: { holder: "Hermes", path: "bots/desk/hermes/mail/bug-routing.md", to: "hermes" } });
  w.setAbout(AREA, { owner: "" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  assert.equal(w.route.holder({ area: AREA }).holder.to, "parent-bot");
  assert.deepEqual(world({ flag: "off" }).route.holder({ area: AREA }), { served: false });
});

test("a blank holder falls back to the parent area's holder", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  const out = w.planAt(T0, [report(REF)]);
  assert.deepEqual(
    out.lines.map((line) => [line.stage, line.to]),
    [["ask", "parent-bot"]]
  );
});

test("no holder up to the root sends to Steve Jobs and flags Hermes", { skip }, () => {
  const w = world();
  w.setAbout(AREA, {});
  w.setAbout(PARENT, { owner: "@someone" });
  w.setAbout(ROOT, {});
  const out = w.planAt(T0, [report(REF)]);
  assert.deepEqual(
    out.lines.map((line) => [line.stage, line.to, line.mailKind]),
    [
      ["ask", "steve-jobs", "ask"],
      ["flag", "hermes", "note"],
    ]
  );
  assert.equal(out.lines[1].path, "bots/desk/hermes/mail/bug-routing.md");
  assert.match(out.lines[1].text, /Steve Jobs/);
  assert.deepEqual(w.logs, []);
});

test("the ask lands in the holder's own mailbox, not the area's mail note", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const [ask] = w.planAt(T0, [report(REF)]).lines;
  assert.equal(ask.path, `${CARDS["Area Bot"].folder}/mail/bug-routing.md`);
  assert.equal(ask.path === `${AREA}/mail/bug-routing.md`, false);
  assert.equal(ask.path.startsWith(AREA), false);
});

test("the ask carries only the report path and reference", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot", title: SENTINEL });
  w.files.set(`${AREA}/about.md`, { id: "a1", text: `# ${SENTINEL}\n\n${SENTINEL}\n` });
  const notePath = w.bugNote(
    "report-one",
    { reference: REF, filed: iso(T0), title: SENTINEL, summary: SENTINEL },
    `---\nreference: ${REF}\n---\n# ${SENTINEL}\n\n${SENTINEL}\n`
  );
  const out = w.planAt(T0, []);
  assert.equal(out.lines.length, 1);
  assert.equal(out.lines[0].ref, REF);
  assert.match(out.lines[0].text, new RegExp(notePath.replace(/[.]/g, "\\.")));
  assert.equal(JSON.stringify(out).includes(SENTINEL), false);
  for (const table of query(w.sql, "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ws_bug_%'")) {
    assert.equal(JSON.stringify(query(w.sql, `SELECT * FROM ${table.name}`)).includes(SENTINEL), false, table.name);
  }
  assert.equal(w.logs.some((line) => line.includes(SENTINEL)), false);
});

test("one nudge at 36 hours", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  const [ask] = w.planAt(T0, [report(REF)]).lines;
  w.deliver([ask]);
  assert.deepEqual(w.planAt(T0 + 35 * HOUR, [report(REF)]).lines, []);
  const nudges = w.planAt(T0 + BUG_NUDGE_MS, [report(REF)]).lines;
  assert.equal(nudges.length, 1);
  assert.equal(nudges[0].stage, "nudge");
  assert.equal(nudges[0].to, "area-bot");
  assert.equal(nudges[0].replyTo, ask.at);
  w.deliver(nudges);
  assert.deepEqual(w.planAt(T0 + 40 * HOUR, [report(REF)]).lines, []);
});

test("at 48 hours it escalates to the parent holder and logs a named miss", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  const [ask] = w.planAt(T0, [report(REF)]).lines;
  w.deliver([ask]);
  const out = w.planAt(T0 + BUG_DUE_MS, [report(REF)]);
  // The nudge is due too, but a late run sends the escalation alone.
  assert.equal(out.lines.length, 1);
  assert.equal(out.lines[0].stage, "escalate");
  assert.equal(out.lines[0].to, "parent-bot");
  assert.equal(out.lines[0].mailKind, "ask");
  assert.equal(out.lines[0].replyTo, null);
  assert.deepEqual(w.route.misses(), [{ ref: REF, holder: "Area Bot", at: T0 + BUG_DUE_MS }]);
  const missed = w.logs.map((line) => JSON.parse(line)).find((line) => line.event === "bug_route_missed");
  assert.equal(missed.holder, "Area Bot");
  w.deliver(out.lines);
  assert.deepEqual(w.planAt(T0 + 60 * HOUR, [report(REF)]).lines, []);
});

test("open asks move when the area's holder changes", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const [ask] = w.planAt(T0, [report(REF)]).lines;
  w.deliver([ask]);
  w.setAbout(AREA, { owner: "Hermes" });
  const out = w.planAt(T0 + HOUR, [report(REF)]);
  assert.deepEqual(
    out.lines.map((line) => [line.stage, line.path, line.to, line.mailKind, line.replyTo]),
    [
      ["close", "bots/desk/area-bot/mail/bug-routing.md", "area-bot", "close", ask.at],
      ["move", "bots/desk/hermes/mail/bug-routing.md", "hermes", "ask", null],
    ]
  );
  assert.match(out.lines[1].text, /moved to you from Area Bot/);
  w.deliver(out.lines);
  // The clock stays where the report was filed: the moved ask is nudged on time, not a day late.
  const nudged = w.planAt(T0 + BUG_NUDGE_MS, [report(REF)]).lines;
  assert.deepEqual(
    nudged.map((line) => [line.stage, line.to]),
    [["nudge", "hermes"]]
  );
});

test("an answer in the thread marks the report answered", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const asks = w.planAt(T0, [report(REF), report(REF_B)]).lines;
  w.deliver(asks);
  const openerOf = (ref) => asks.find((line) => line.ref === ref && line.stage === "ask").at;
  // The holder answers REF in its thread, in its own mailbox note.
  const replyAt = iso(T0 + 2 * HOUR);
  const note = `bots/desk/area-bot/mail/bug-routing.md`;
  const file = w.files.get(note);
  const change = mail.appendMail(file.text, {
    at: replyAt,
    from: "area-bot",
    app: "Claude",
    to: "bug-routing",
    text: "Done.",
    replyTo: openerOf(REF),
  });
  file.text = file.text.slice(0, change.changes[0].from) + change.changes[0].insert + file.text.slice(change.changes[0].to);

  // REF_B is answered on its sheet row instead: its open thread closes, and nothing is nudged.
  const out = w.planAt(T0 + 3 * HOUR, [report(REF, T0, false), report(REF_B, T0, true)]);
  assert.deepEqual(out.answered, [{ ref: REF, at: replyAt }]);
  assert.deepEqual(
    out.lines.map((line) => [line.ref, line.stage, line.mailKind, line.replyTo]),
    [[REF_B, "close", "close", openerOf(REF_B)]]
  );
  w.deliver(out.lines);

  const later = w.planAt(T0 + 50 * HOUR, [report(REF, T0, false), report(REF_B, T0, false)]);
  assert.deepEqual(later.lines, []);
  assert.deepEqual(later.answered, []);
});

test("flag off sends nothing", { skip }, () => {
  const w = world({ flag: "off" });
  w.setAbout(AREA, { owner: "Area Bot" });
  assert.deepEqual(w.planAt(T0, [report(REF)]), { served: false });
  assert.deepEqual(w.route.failed({ lines: [{ ref: REF, stage: "ask" }] }), { served: false });
  assert.equal(w.sql.writes, 0);
  assert.deepEqual(w.logs, []);
  assert.deepEqual(w.files.size, 0);
});

test("duplicate references fold into one ask", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const notePath = w.bugNote("report-dup", { reference: REF, filed: iso(T0) }, "body\n");
  const first = w.planAt(T0, [report(REF), report(REF)]).lines;
  assert.equal(first.filter((line) => line.stage === "ask").length, 1);
  assert.match(first[0].text, new RegExp(notePath.replace(/[.]/g, "\\.")));
  w.deliver(first);
  const second = w.planAt(T0 + HOUR, [report(REF), report(REF)]).lines;
  assert.deepEqual(second, []);
});

test("a failed ask is planned again on the next run", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const [ask] = w.planAt(T0, [report(REF)]).lines;
  assert.deepEqual(w.route.failed({ lines: [{ ref: ask.ref, stage: "ask" }] }), { served: true });
  const again = w.planAt(T0 + HOUR, [report(REF)]).lines;
  assert.equal(again.length, 1);
  assert.equal(again[0].stage, "ask");
});

test("a filed note's own area routes it instead of the sync's area", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  w.bugNote("report-own-area", { reference: REF, filed: iso(T0), area: PARENT }, "body\n");
  const lines = w.planAt(T0, []).lines;
  assert.deepEqual(
    lines.map((line) => [line.stage, line.to]),
    [["ask", "parent-bot"]]
  );
});

test("a move that could not be written is moved again on the next run", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const [ask] = w.planAt(T0, [report(REF)]).lines;
  w.deliver([ask]);
  w.setAbout(AREA, { owner: "Hermes" });
  const moved = w.planAt(T0 + HOUR, [report(REF)]).lines;
  w.deliver(moved.filter((line) => line.stage === "close"));
  w.route.failed({ lines: [{ ref: REF, stage: "move" }] });
  const again = w.planAt(T0 + 2 * HOUR, [report(REF)]).lines;
  assert.deepEqual(
    again.map((line) => [line.stage, line.to]),
    [["move", "hermes"]]
  );
});

/** Every row of one query, as plain objects. */
function query(sql, text) {
  return sql.exec(text).toArray();
}

test("a report with no area on channel tex goes to the channel's triage owner, not the sheet's area holder", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  const out = w.planAt(T0, [report(REF, T0, false, "tex")], AREA, { channels: CHANNELS });
  assert.deepEqual(out.lines.map((line) => [line.stage, line.to]), [["ask", "tex-worker"]]);
  assert.equal(out.lines[0].path, "bots/desk/tex-worker/mail/bug-routing.md");
});

test("a report's own area still wins over its channel", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  w.bugNote("report-own-area", { reference: REF, filed: iso(T0), area: PARENT }, "body\n");
  const out = w.planAt(T0, [report(REF, T0, false, "tex")], AREA, { channels: CHANNELS });
  assert.deepEqual(out.lines.map((line) => [line.stage, line.to]), [["ask", "parent-bot"]]);
});

test("a channel with no triage owner, or none listed, falls to the area holder and then the company lead", { skip }, () => {
  const w = world();
  w.setAbout(AREA, { owner: "Area Bot" });
  assert.equal(w.planAt(T0, [report(REF, T0, false, "web")], AREA, { channels: CHANNELS }).lines[0].to, "area-bot");
  const none = world();
  assert.equal(none.planAt(T0, [report(REF, T0, false, "tex")], null, { channels: {} }).lines.find((line) => line.stage === "ask").to, "steve-jobs");
});

test("a triage owner who cannot read the sheet is skipped for the next holder who can", { skip }, () => {
  const w = world({ sheetOpen: () => false });
  w.setAbout(AREA, { owner: "Area Bot" });
  w.setAbout(PARENT, { owner: "Parent Bot" });
  const out = w.planAt(T0, [report(REF, T0, false, "tex")], AREA, { channels: CHANNELS, readers: ["Parent Bot"] });
  assert.deepEqual(out.lines.map((line) => [line.stage, line.to]), [["ask", "parent-bot"]]);
  assert.doesNotMatch(out.lines[0].text, /readable fields/);
});

test("when no holder can read the sheet, the first choice is asked with the row's readable fields and nothing else", { skip }, () => {
  const w = world({ sheetOpen: () => false });
  w.setAbout(AREA, { owner: "Area Bot" });
  const out = w.planAt(T0, [report(REF, T0, false, "tex")], AREA, { channels: CHANNELS, readers: [] });
  assert.deepEqual(out.lines.map((line) => [line.stage, line.to]), [["ask", "tex-worker"]]);
  assert.match(out.lines[0].text, new RegExp(`reference ${REF}, filed 2026-12-04T09:00:00.000Z, channel tex, answered no`));
});

test("a sheet the team's bots can open skips no one", { skip }, () => {
  const w = world({ sheetOpen: () => true });
  const out = w.planAt(T0, [report(REF, T0, false, "tex")], AREA, { channels: CHANNELS, readers: [] });
  assert.equal(out.lines[0].to, "tex-worker");
  assert.doesNotMatch(out.lines[0].text, /readable fields/);
});

test("the 48-hour escalation skips a parent who cannot read the sheet, or attaches the fields when none can", { skip }, () => {
  const run = (readers) => {
    const w = world({ sheetOpen: () => false });
    w.setAbout(AREA, { owner: "Area Bot" });
    w.setAbout(PARENT, { owner: "Parent Bot" });
    const opts = { channels: CHANNELS, readers };
    const rows = [report(REF, T0, false, "web")];
    const [ask] = w.planAt(T0, rows, AREA, opts).lines;
    assert.equal(ask.to, "area-bot");
    w.deliver([ask]);
    return w.planAt(T0 + BUG_DUE_MS, rows, AREA, opts).lines.filter((line) => line.stage === "escalate");
  };
  const skipped = run(["Area Bot", "Steve Jobs"]);
  assert.deepEqual(skipped.map((line) => line.to), ["steve-jobs"]);
  assert.doesNotMatch(skipped[0].text, /readable fields/);
  const unread = run(["Area Bot"]);
  assert.deepEqual(unread.map((line) => line.to), ["parent-bot"]);
  assert.match(unread[0].text, /readable fields are: reference/);
});

test("holders who cannot read the sheet are not a missing holder: Hermes is not flagged", { skip }, () => {
  const w = world({ sheetOpen: () => false });
  w.setAbout(AREA, { owner: "Area Bot" });
  const out = w.planAt(T0, [report(REF, T0, false, "tex")], AREA, { channels: CHANNELS, readers: ["Steve Jobs"] });
  assert.deepEqual(out.lines.map((line) => [line.stage, line.to]), [["ask", "steve-jobs"]]);
});
