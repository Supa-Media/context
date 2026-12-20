// The proactive CTO sweep (SUPA-266): decision logic in src/orient/ctoSweep.js. Sabotage: make planCtoSweep ignore
// `sent` and the "sends nothing when clear" test fails; drop the flag check and the flag-off test fails.
import assert from "node:assert/strict";
import test from "node:test";

import { IDLE_AFTER_MS, planCtoSweep, queueEligible, runCtoSweep, ctoRoutingOn, ctoSweepOn } from "../src/orient/ctoSweep.js";

const NOW = Date.UTC(2026, 11, 20, 5, 7);

test("a clear snapshot sends nothing", () => {
  assert.deepEqual(planCtoSweep({ now: NOW }), { mails: [], skipped: 0 });
  assert.deepEqual(
    planCtoSweep({
      now: NOW,
      bots: [{ bot: "forge", owner: "role:pos-9", openWork: 0, lastActiveAt: NOW - 10 * IDLE_AFTER_MS }],
      main: { state: "green", sha: "abc" },
      prs: [{ repo: "context", number: 1, green: false, mergeable: true, title: "wip" }],
      projects: [{ id: "SUPA-1", status: "finished", live: "verified" }],
    }),
    { mails: [], skipped: 0 },
  );
});

test("an idle bot with open work is mailed to its owner only", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    bots: [
      { bot: "forge", owner: "role:pos-9", openWork: 2, lastActiveAt: NOW - IDLE_AFTER_MS - 1 },
      { bot: "closer", owner: "role:project-closer", openWork: 2, lastActiveAt: NOW - 1000 },
    ],
  });
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "role:pos-9");
  assert.equal(mails[0].key, "idle:forge");
});

test("red main and failed deploys each produce one mail", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    main: { state: "red", sha: "deadbeef", run: "ci 123" },
    deploys: [{ environment: "production", run: "run 9", owner: "role:bug-basher" }],
  });
  assert.deepEqual(mails.map((m) => m.key), ["main:red:deadbeef", "deploy:failed:production:run 9"]);
  assert.equal(mails[1].to, "role:bug-basher");
});

test("a green PR on HOLD, or updated within the hour, is left alone", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    prs: [
      { repo: "context", number: 20, green: true, title: "HOLD: wait for the owner" },
      { repo: "context", number: 21, green: true, title: "fresh", updatedAt: NOW - 10 * 60 * 1000 },
      { repo: "context", number: 22, green: true, title: "old", updatedAt: NOW - 2 * 60 * 60 * 1000 },
    ],
  });
  assert.deepEqual(mails.map((m) => m.key), ["pr:green:context#22"]);
});

test("green unmerged PRs are mailed; red or unmergeable ones are not", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    prs: [
      { repo: "context", number: 10, green: true, mergeable: true, owner: "role:pos-6", title: "a" },
      { repo: "context", number: 11, green: false, mergeable: true, title: "b" },
      { repo: "context", number: 12, green: true, mergeable: false, title: "c" },
    ],
  });
  assert.deepEqual(mails.map((m) => m.key), ["pr:green:context#10"]);
  assert.equal(mails[0].to, "role:pos-6");
});

test("routing off: a verified-live project that is not finished goes to its owner as before; a finished one does not", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    routing: false,
    projects: [
      { id: "SUPA-93", status: "in progress", live: "verified", owner: "role:project-closer" },
      { id: "SUPA-2", status: "finished", live: "verified" },
      { id: "SUPA-3", status: "in progress", live: "waiting" },
    ],
    queue: [{ id: "SUPA-300", builder: "workhorse", assignee: "" }],
  });
  assert.deepEqual(mails.map((m) => [m.key, m.to]), [["project:live-unfinished:SUPA-93", "role:project-closer"]]);
});

test("owner-only closure: Closer is woken once to verify and chase the owner, told not to close; the owner is not mailed by the sweep", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    closerSeat: "role:project-closer",
    projects: [
      { id: "SUPA-93", status: "in progress", live: "verified", owner: "role:project-closer", projectOwner: "linus" },
      { id: "SUPA-2", status: "finished", live: "verified", projectOwner: "linus" },
    ],
  });
  assert.equal(mails.length, 1);
  assert.equal(mails[0].key, "project:live-unfinished:SUPA-93");
  assert.equal(mails[0].to, "role:project-closer");
  assert.match(mails[0].text, /ask its owner \(linus\) to close it/);
  assert.match(mails[0].text, /Only the owner closes it: do not set its status yourself/);
});

test("queue eligibility: unassigned, or handed to the builder seat from another builder; held, finished or held-by-another is not", () => {
  const cases = [
    [{ id: "A", builder: "workhorse", assignee: "" }, "unassigned"],
    [{ id: "B", builder: "workhorse", assignee: "none" }, "unassigned"],
    [{ id: "C", builder: "workhorse", assignee: "forge" }, "handed-over"],
    [{ id: "D", builder: "workhorse", assignee: "role:context-builder-2" }, "handed-over"],
    [{ id: "E", builder: "forge", assignee: "forge" }, null],
    [{ id: "F", builder: "workhorse", assignee: "workhorse" }, null],
    [{ id: "G", builder: "forge", assignee: "linus" }, null],
    [{ id: "H", builder: "", assignee: "" }, null],
    [{ id: "I", builder: "workhorse", assignee: "", status: "finished" }, null],
    [{ id: "J", builder: "workhorse", assignee: "", status: "on hold" }, null],
    [{ id: "K", builder: "workhorse", assignee: "", status: "blocked on Seyi" }, null],
    [{ id: "L", builder: "workhorse", assignee: "", hold: "Seyi said hold" }, null],
    [{ builder: "workhorse", assignee: "" }, null],
  ];
  for (const [project, want] of cases) assert.equal(queueEligible(project), want, JSON.stringify(project));
});

test("an unassigned builder project is offered to the builder seat, one holder, never to another bot", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    queue: [{ id: "SUPA-300", path: "projects/x/about.md", builder: "workhorse", assignee: "", status: "in progress" }],
  });
  assert.deepEqual(mails.map((m) => [m.key, m.to]), [["queue:builder:SUPA-300", "role:context-builder-2"]]);
  assert.match(mails[0].text, /projects\/x\/about\.md/);
  assert.match(mails[0].text, /Never take a project another holder has/);
});

test("a handed-over project wakes the builder seat to sync its builder steps", () => {
  const { mails } = planCtoSweep({ now: NOW, queue: [{ id: "SUPA-310", builder: "workhorse", assignee: "forge" }] });
  assert.deepEqual(mails.map((m) => m.key), ["queue:builder:SUPA-310"]);
  assert.match(mails[0].text, /was handed to you; its builder line still says workhorse/);
});

test("a builder project another holder has is never offered", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    queue: [
      { id: "SUPA-301", builder: "workhorse", assignee: "workhorse", status: "in progress" },
      { id: "SUPA-302", builder: "forge", assignee: "linus", status: "waiting" },
      { id: "SUPA-303", builder: "", assignee: "", status: "waiting" },
      { id: "SUPA-304", builder: "forge", assignee: "none", status: "finished" },
    ],
  });
  assert.deepEqual(mails, []);
});

test("duplicate suppression: a project offered in the window is not offered again, and a repeated id is offered once", () => {
  const again = planCtoSweep({ now: NOW, queue: [{ id: "SUPA-300", builder: "workhorse", assignee: "" }], sent: new Set(["queue:builder:SUPA-300"]) });
  assert.deepEqual(again.mails, []);
  assert.equal(again.skipped, 1);
  const twice = planCtoSweep({
    now: NOW,
    queue: [
      { id: "SUPA-300", builder: "workhorse", assignee: "" },
      { id: "SUPA-300", builder: "workhorse", assignee: "forge" },
    ],
  });
  assert.equal(twice.mails.length, 1);
  assert.equal(twice.skipped, 1);
});

test("a builder seat override is honoured", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    builderSeat: "role:pos-99",
    queue: [{ id: "SUPA-305", builder: "workhorse", assignee: "" }],
  });
  assert.equal(mails[0].to, "role:pos-99");
});

test("wake delivery: runCtoSweep sends the builder and closer wakes to their seats, and CONTEXT_CTO_ROUTING=off sends neither", async () => {
  const snapshot = () => ({
    closerSeat: "role:project-closer",
    queue: [{ id: "SUPA-300", builder: "workhorse", assignee: "" }],
    projects: [{ id: "SUPA-93", status: "in progress", live: "verified", owner: "role:project-closer", projectOwner: "linus" }],
  });
  const sent = [];
  const on = await runCtoSweep({ env: {}, now: NOW, readers: { snapshot, send: async (mail) => sent.push(mail) } });
  assert.equal(on.sent, 2);
  assert.deepEqual(sent.map((m) => [m.key, m.to]), [["queue:builder:SUPA-300", "role:context-builder-2"], ["project:live-unfinished:SUPA-93", "role:project-closer"]]);
  const offSent = [];
  await runCtoSweep({ env: { CONTEXT_CTO_ROUTING: "off" }, now: NOW, readers: { snapshot, send: async (mail) => offSent.push(mail) } });
  assert.deepEqual(offSent.map((m) => m.key), ["project:live-unfinished:SUPA-93"]);
  assert.doesNotMatch(offSent[0].text, /chase/);
});

test("the routing flag is on unless set to off, 0 or false", () => {
  assert.equal(ctoRoutingOn({}), true);
  assert.equal(ctoRoutingOn({ CONTEXT_CTO_ROUTING: "on" }), true);
  for (const off of ["off", "0", "false", " OFF "]) assert.equal(ctoRoutingOn({ CONTEXT_CTO_ROUTING: off }), false);
});

test("obligation flags other than the four named are ignored", () => {
  const { mails } = planCtoSweep({
    now: NOW,
    obligations: [
      { bot: "urkel", owner: "role:pos-11", flags: ["stalled"], oldestOpenMs: 90000000 },
      { bot: "tex-worker", flags: ["unknown"] },
    ],
  });
  assert.deepEqual(mails.map((m) => m.key), ["obligations:urkel:stalled"]);
});

test("keys already sent in the window are not mailed again, and a key appears once per run", () => {
  const snapshot = {
    now: NOW,
    main: { state: "red", sha: "x" },
    sent: new Set(["main:red:x"]),
  };
  assert.deepEqual(planCtoSweep(snapshot), { mails: [], skipped: 1 });
  const twice = planCtoSweep({ now: NOW, prs: [{ repo: "r", number: 1, green: true, mergeable: true }, { repo: "r", number: 1, green: true, mergeable: true }] });
  assert.equal(twice.mails.length, 1);
  assert.equal(twice.skipped, 1);
});

test("the flag is on unless set to off, 0 or false", () => {
  assert.equal(ctoSweepOn({}), true);
  assert.equal(ctoSweepOn({ CONTEXT_CTO_SWEEP: " OFF " }), false);
  assert.equal(ctoSweepOn({ CONTEXT_CTO_SWEEP: "0" }), false);
  assert.equal(ctoSweepOn({ CONTEXT_CTO_SWEEP: "false" }), false);
  assert.equal(ctoSweepOn({ CONTEXT_CTO_SWEEP: " TRUE " }), true);
  assert.equal(ctoSweepOn({ CONTEXT_CTO_SWEEP: "1" }), true);
});

test("flag off: runCtoSweep reads nothing and sends nothing", async () => {
  let reads = 0;
  const result = await runCtoSweep({
    env: { CONTEXT_CTO_SWEEP: "off" },
    readers: { snapshot: async () => ((reads += 1), {}), send: async () => {} },
    now: NOW,
  });
  assert.deepEqual(result, { sent: 0, skipped: "flag_off" });
  assert.equal(reads, 0);
});

test("flag on with no readers wired: a named skip, nothing sent", async () => {
  const result = await runCtoSweep({ env: { CONTEXT_CTO_SWEEP: "on" }, readers: {}, now: NOW });
  assert.deepEqual(result, { sent: 0, skipped: "readers_not_configured" });
});

test("flag on: each planned mail is sent once; a failed send is counted out", async () => {
  const sent = [];
  const result = await runCtoSweep({
    env: { CONTEXT_CTO_SWEEP: "1" },
    now: NOW,
    readers: {
      snapshot: async () => ({ main: { state: "red", sha: "s1" }, deploys: [{ environment: "staging", run: "r" }] }),
      send: async (mail) => {
        if (mail.key.startsWith("deploy")) throw new Error("down");
        sent.push(mail.key);
      },
    },
  });
  assert.deepEqual(sent, ["main:red:s1"]);
  assert.equal(result.sent, 1);
});
