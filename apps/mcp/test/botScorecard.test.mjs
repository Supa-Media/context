// Each bot's scorecard (`src/workspaceStore/botScorecard.js`), read off the bots' mail history, from
// projects/bot-scorecard (Seyi, 2026-12-01: "Metrics should be calculated deterministically ... We should not reward
// bots for simply sending more messages"). Fake values only.
//
// Sabotage: make `isRequest` true for every asked line → "a note to everyone and a routine are counted, never scored"
// fails; drop the `visible(row.note)` filter → "a reader sees a card only over notes it may read" fails; count closes as
// answers in `pairRequests` → "a close resolves a request but is not an answer" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { botScorecards, dayIn, isRequest, pairRequests, percentile } from "../src/workspaceStore/botScorecard.js";
import { durableSqlite } from "./durableSqlite.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const NOTE = "areas/ops/mail/kim.md";
const OTHER = "areas/ops/mail/lee.md";
const SECRET = "areas/secret/mail/kim.md";

function world(startIso = "2026-12-01T15:00:00.000Z") {
  let clock = Date.parse(startIso);
  const { sql } = durableSqlite();
  const inbox = botInbox(sql, { now: () => clock });
  const ask = (note, noteId, { addressed = "one", tagged = false } = {}) =>
    inbox.add({ bot: "grok-bot", noteId, note, kind: "mail", from: "@kim", at: clock, ask: tagged, addressed });
  return {
    sql,
    inbox,
    ask,
    routine: (note) => inbox.add({ bot: "grok-bot", note, kind: "routine", area: "areas/ops", at: clock }),
    answer: (note, noteId) => inbox.clear("grok-bot", { noteId, note }, clock),
    close: (note, noteId) => inbox.close("grok-bot", { noteId, note }, { reason: "no reply needed" }),
    later: (ms) => (clock += ms),
    now: () => clock,
    cards: (sees) => botScorecards(sql, { at: clock, ...(sees ? { sees } : {}) }),
  };
}

test("a request is a line to one named bot; before that was kept, one tagged ask (Billy, 2026-12-01)", () => {
  assert.equal(isRequest({ event: "asked", mailKind: "note", addressed: "one" }), true);
  assert.equal(isRequest({ event: "asked", mailKind: "ask", addressed: "everyone" }), false);
  assert.equal(isRequest({ event: "asked", mailKind: "ask", addressed: null }), true);
  assert.equal(isRequest({ event: "asked", mailKind: "note", addressed: null }), false);
  assert.equal(isRequest({ event: "asked", mailKind: "routine", addressed: "one" }), false);
  assert.equal(isRequest({ event: "answered", mailKind: "ask", addressed: "one" }), false);
});

test("percentiles are nearest rank, and nothing for no times", () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([5], 0.9), 5);
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
});

test("a request is resolved by the next answer or close in its note, never by one before it", () => {
  const { requests } = pairRequests([
    { event: "answered", noteKey: "a", at: 1 },
    { event: "asked", noteKey: "a", mailKind: "note", addressed: "one", at: 2 },
    { event: "asked", noteKey: "b", mailKind: "note", addressed: "one", at: 3 },
    { event: "answered", noteKey: "a", at: 10 },
    { event: "closed", noteKey: "b", at: 20 },
    { event: "asked", noteKey: "a", mailKind: "note", addressed: "one", at: 30 },
  ]);
  assert.deepEqual(requests.map(({ at, outcome, doneAt }) => ({ at, outcome, doneAt })), [
    { at: 2, outcome: "answered", doneAt: 10 },
    { at: 3, outcome: "closed", doneAt: 20 },
    { at: 30, outcome: null, doneAt: null },
  ]);
});

test("time to answer, the counts and the open queue come from the log alone", { skip }, () => {
  const w = world();
  w.ask(NOTE, "n1");
  w.later(10 * MIN);
  w.answer(NOTE, "n1");
  w.ask(OTHER, "n2");
  w.later(30 * MIN);
  w.answer(OTHER, "n2");
  w.ask(NOTE, "n1");
  w.later(2 * HOUR);
  const [card] = w.cards();
  assert.equal(card.bot, "grok-bot");
  const day = card.windows.find((each) => each.days === 1);
  assert.deepEqual(
    { requests: day.requests, answers: day.answers, answered: day.answered, closed: day.closed, waiting: day.waiting },
    { requests: 3, answers: 2, answered: 2, closed: 0, waiting: 1 },
  );
  assert.equal(day.averageMs, 20 * MIN);
  assert.equal(day.medianMs, 10 * MIN);
  assert.equal(day.p90Ms, 30 * MIN);
  assert.equal(card.open, 1);
  assert.equal(card.oldestAt, w.now() - 2 * HOUR);
  // The same log gives the same card.
  assert.deepEqual(w.cards(), [card]);
});

test("a close resolves a request but is not an answer, and takes no time to answer", { skip }, () => {
  const w = world();
  w.ask(NOTE, "n1");
  w.later(5 * MIN);
  w.close(NOTE, "n1");
  const day = w.cards()[0].windows[0];
  assert.deepEqual({ answered: day.answered, closed: day.closed, waiting: day.waiting, answers: day.answers, medianMs: day.medianMs }, { answered: 0, closed: 1, waiting: 0, answers: 0, medianMs: null });
  assert.equal(w.cards()[0].open, 0);
});

test("a note to everyone and a routine are counted, never scored", { skip }, () => {
  const w = world();
  w.ask(NOTE, "n1", { addressed: "everyone", tagged: true });
  w.routine("areas/ops/routines/daily.md");
  w.later(MIN);
  w.answer(NOTE, "n1");
  const day = w.cards()[0].windows[0];
  assert.deepEqual({ requests: day.requests, answers: day.answers, notes: day.notes, routines: day.routines, medianMs: day.medianMs }, { requests: 0, answers: 0, notes: 1, routines: 1, medianMs: null });
});

test("windows and days: 24 hours, 7 and 30 days, and 30 New York days oldest first", { skip }, () => {
  const w = world("2026-11-20T15:00:00.000Z");
  w.ask(NOTE, "n1");
  w.later(HOUR);
  w.answer(NOTE, "n1");
  w.later(10 * 24 * HOUR);
  w.ask(NOTE, "n1");
  w.later(HOUR);
  w.answer(NOTE, "n1");
  const [card] = w.cards();
  assert.deepEqual(card.windows.map(({ days, requests, answers }) => ({ days, requests, answers })), [
    { days: 1, requests: 1, answers: 1 },
    { days: 7, requests: 1, answers: 1 },
    { days: 30, requests: 2, answers: 2 },
  ]);
  assert.equal(card.windows[2].requestsPerDay, 0.1);
  assert.equal(card.days.length, 30);
  assert.equal(card.days.at(-1).day, dayIn(w.now()));
  assert.deepEqual(card.days.filter((each) => each.requests > 0).map((each) => each.day), ["2026-11-20", "2026-11-30"]);
  // 01:00 UTC on Dec 1 is still Nov 30 in New York.
  assert.equal(dayIn(Date.parse("2026-12-01T01:00:00.000Z")), "2026-11-30");
});

test("a request whose item the queue dropped unanswered is neither answered nor open", { skip }, () => {
  const w = world();
  w.ask(NOTE, "n1");
  w.sql.exec("DELETE FROM ws_bot_asks");
  const [card] = w.cards();
  assert.equal(card.open, 0);
  assert.deepEqual({ requests: card.windows[0].requests, waiting: card.windows[0].waiting, answered: card.windows[0].answered }, { requests: 1, waiting: 0, answered: 0 });
});

test("a reader sees a card only over notes it may read", { skip }, () => {
  const w = world();
  w.ask(SECRET, "s1");
  w.ask(NOTE, "n1");
  const sees = (path) => !path.startsWith("areas/secret/");
  const [card] = w.cards(sees);
  assert.equal(card.windows[0].requests, 1);
  assert.equal(card.open, 1);
  assert.deepEqual(botScorecards(w.sql, { at: w.now(), sees: () => false }), []);
});

// Sabotage: make a formatter in every `dayIn` → fails; ask `dayIn` for every line → fails.
test("a month of mail makes one day formatter and works each quarter hour out once, on the right New York day", { skip }, () => {
  const w = world();
  for (let n = 0; n < 300; n += 1) {
    w.ask(NOTE, "n1");
    w.later(20 * 1000);
    w.answer(NOTE, "n1");
    w.later(20 * 1000);
  }
  // Two lines a minute apart, either side of midnight in New York.
  w.later(Date.parse("2026-12-03T04:59:30.000Z") - w.now());
  w.ask(NOTE, "n2");
  w.later(MIN);
  w.ask(OTHER, "n3");
  const real = Intl.DateTimeFormat;
  let made = 0;
  let worked = 0;
  Intl.DateTimeFormat = class extends real {
    constructor(...args) {
      super(...args);
      made += 1;
    }
    get format() {
      const format = super.format;
      return (at) => {
        worked += 1;
        return format(at);
      };
    }
  };
  let card;
  try {
    // A zone nothing else here asks for, so its formatter is made now.
    botScorecards(w.sql, { at: w.now(), zone: "America/Toronto" });
    [card] = w.cards();
  } finally {
    Intl.DateTimeFormat = real;
  }
  assert.ok(made <= 2, `${made} formatters made`);
  assert.ok(worked < 100, `${worked} days worked out for 600 lines`);
  assert.deepEqual(card.days.slice(-2).map(({ day, requests }) => [day, requests]), [["2026-12-02", 1], ["2026-12-03", 1]]);
});
