// SUPA-473: a bot picks what blocked work waits on from a list and names which one. Each test fails when its check is
// taken out of `blockers.mjs` or `coordinatorTools.mjs`.
import assert from "node:assert/strict";
import test from "node:test";
import { WAITS_ON, blockerOf, overAlready } from "../src/blockers.mjs";
import { TOOLS, callTool } from "../src/coordinatorTools.mjs";
import { correctiveHint } from "../src/workHints.mjs";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const of = (kind, which, deadline = "2027-01-15", tried = "asked in the thread") => blockerOf([kind, which, deadline, tried], { self: "worker", now: NOW });
const RUN = "https://github.com/acme/app/actions/runs/123";

test("each kind on the list is taken with the one it names, and until when", () => {
  const due = Date.parse("2027-01-15T23:59:59Z");
  for (const [kind, which] of [["person", "@ada"], ["bot", "Tex Worker"], ["bot", "pos-19"], ["pull_request", "acme/app#12"], ["check", RUN]]) assert.deepEqual(of(kind, which), { on: which, due }, which);
  assert.deepEqual(of("date", "2027-01-12T09:00:00Z"), { on: "2027-01-12T09:00:00Z", due: Date.parse("2027-01-12T09:00:00Z") }, "a date is its own deadline");
});

test("nothing off the list is taken, a free helper least of all, nor a kind that names none", () => {
  for (const kind of ["helper", "slot", "other", "", "Person", "constructor"]) assert.throws(() => of(kind, "a helper is available"), /Blocker required/, kind);
  for (const [kind, which] of [["person", "ada"], ["person", "a helper"], ["bot", "@ada"], ["bot", ""], ["date", "when a helper frees"], ["date", "2027-02-30"], ["pull_request", "#12"], ["pull_request", "acme/app"], ["check", "the build"], ["check", "https://example.com/acme/app/actions/runs/1"]]) assert.throws(() => of(kind, which), /Blocker required/, which);
  assert.throws(() => of("person", "@ada", "soon"), /Blocker required/);
  assert.throws(() => of("person", "@ada", "2027-01-15", " "), /Blocker required/);
});

test("the bot itself and a date gone by are not something to wait on, and the refusal says why", () => {
  const hint = (run) => { try { run(); } catch (error) { return correctiveHint(error); } return null; };
  assert.match(hint(() => of("bot", "Worker")), /^That is you/);
  assert.match(hint(() => of("date", "2027-01-09")), /^That date has passed/);
});

test("a pull request or a run that is over, or isn't there, is refused; one GitHub can't be asked about is not", async () => {
  const says = (out, ok = true) => async () => ({ ok, out: ok ? out : "", error: ok ? "" : out });
  const over = (kind, which, gh) => overAlready(kind, which, gh);
  assert.match(await over("pull_request", "acme/app#12", says("MERGED\n")), /already merged/);
  assert.match(await over("pull_request", "acme/app#12", says("CLOSED")), /already closed/);
  assert.match(await over("check", RUN, says("completed")), /already completed/);
  assert.match(await over("pull_request", "acme/app#12", says("GraphQL: Could not resolve to a PullRequest with the number of 12.", false)), /no such pull request/);
  assert.match(await over("check", RUN, says("HTTP 404: Not Found", false)), /no such run/);
  for (const answer of [over("pull_request", "acme/app#12", says("OPEN")), over("check", RUN, says("in_progress")), over("check", RUN, says("timed out", false)), over("person", "@ada", says("MERGED"))]) assert.equal(await answer, null);
  const asked = [];
  await over("check", RUN + "/job/9", async (args) => { asked.push(args); return { ok: true, out: "queued" }; });
  assert.deepEqual(asked[0].slice(0, 5), ["run", "view", "123", "-R", "acme/app"]);
});

test("the coordinator's tool offers the list, and doesn't touch the row when the pull request is merged", async () => {
  const { inputSchema } = TOOLS.find(({ name }) => name === "settle_work");
  assert.deepEqual(inputSchema.properties.waits_on.enum, [...WAITS_ON]);
  const ran = [];
  const work = async (args) => { ran.push(args); return { ok: true, out: args[0] === "snapshot" ? '{"threads":[]}' : "" }; };
  const settle = (args, state) => callTool("settle_work", { key: "a:1", outcome: "blocked", evidence: "read it", ...args }, { dir: "/nowhere", work, gh: async () => ({ ok: true, out: state }) });
  const merged = await settle({ waits_on: "pull_request", which: "acme/app#12", deadline: "2027-01-15" }, "MERGED");
  assert.deepEqual([merged.ok, ran.filter(([action]) => action !== "snapshot").length], [false, 0]);
  assert.equal((await settle({ waits_on: "date", which: "2027-01-12" }, "")).ok, true);
  assert.deepEqual(ran.at(-1), ["blocked", "a:1", "date", "2027-01-12", "2027-01-12", "read it"]);
});
