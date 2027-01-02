/**
 * Mail threads (`projects/mail-threading/about.md`, draft 3, approved 2026-12-02): where each thread stands
 * (`packages/shared/src/texShared/mailThreads.cjs`), how a line is filed and refused (`tools/notes/mailThread.js`),
 * and the same through the worker.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import { fileLine, describeThreaded, rootOf } from "../src/tools/notes/mailThread.js";
import { wouldRefuseFields } from "../src/tools/notes/mail.js";
import { CHECK_TOPIC, answeredCheck, checkEntry } from "../src/tools/notes/botBind.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse("2026-12-02T10:00:00.000Z");
const at = (minutes) => new Date(T0 + minutes * 60 * 1000).toISOString();

function note(...entries) {
  let text = "# Mail with Workhorse\n";
  for (const entry of entries) {
    const outcome = mail.appendMail(text, { kind: "mail", ...entry });
    assert.ok(!outcome.error, outcome.error);
    text = comments.applyChanges(text, outcome.changes);
  }
  return mail.parseMail(text).events;
}

/* -------------------------------------------------------------------------- */
/* Ids and topics                                                             */
/* -------------------------------------------------------------------------- */

test("a thread's id comes from its opener's time, stable, and two openers never share one", () => {
  assert.match(mail.threadIdOf(at(0)), /^t_[a-z0-9]{4}$/);
  assert.equal(mail.threadIdOf(at(0)), mail.threadIdOf(at(0)));
  assert.notEqual(mail.threadIdOf(at(0)), mail.threadIdOf(at(1)));
  // Two openers sent the same millisecond (hand-edited, or two notes merged): the later one gets the next id.
  const events = note({ at: at(0), from: "billy", to: "workhorse", text: "one" }, { at: at(0), from: "pablo", to: "workhorse", text: "two" });
  assert.notEqual(events[0].thread, events[1].thread);
  // Replies carry their opener's id; a reply's own line opens nothing.
  const replied = note({ at: at(0), from: "billy", to: "workhorse", text: "[topic: Memory to staging] Ship it?" }, { at: at(5), from: "workhorse", to: "billy", replyTo: at(0), text: "Shipped." });
  assert.equal(replied[1].thread, replied[0].thread);
  assert.equal(replied[0].topic, "Memory to staging");
  assert.equal(replied[1].topic, null);
});

test("a topic is part of the text, so a reader from before threads still reads the whole line", () => {
  const [opener] = note({ at: at(0), from: "billy", to: "workhorse", mailKind: "ask", used: 1, text: "[topic: Splice scan] Run it again?" });
  assert.equal(opener.text, "[topic: Splice scan] Run it again?");
  assert.equal(opener.topic, "Splice scan");
  assert.equal(opener.mailKind, "ask");
  assert.equal(opener.used, 1);
  // Brackets and line breaks never reach a topic; long ones are refused with the limit.
  assert.deepEqual(threads.cleanTopic("  Memory\n to [staging] "), { topic: "Memory to staging" });
  assert.match(threads.cleanTopic("x".repeat(81)).error, /keep it to 80/);
  assert.match(threads.cleanTopic("   ").error, /empty/);
});

/* -------------------------------------------------------------------------- */
/* States                                                                     */
/* -------------------------------------------------------------------------- */

test("an ask waits on its reader until that reader answers; naming another reader moves the wait", () => {
  const opener = { at: at(0), from: "billy", to: "workhorse", text: "[topic: Memory to staging] Ship it?" };
  let [thread] = threads.threadsOf(note(opener), T0);
  assert.deepEqual([thread.kind, thread.state, thread.waitingOn, thread.since], ["ask", "waiting", "workhorse", at(0)]);
  [thread] = threads.threadsOf(note(opener, { at: at(10), from: "workhorse", to: "architect", replyTo: at(0), text: "Architect, ok to ship?" }), T0);
  assert.deepEqual([thread.state, thread.waitingOn, thread.since, thread.replies], ["waiting", "architect", at(10), 1]);
  [thread] = threads.threadsOf(
    note(opener, { at: at(10), from: "workhorse", to: "architect", replyTo: at(0), text: "ok?" }, { at: at(20), from: "architect", to: "workhorse", replyTo: at(0), text: "yes" }),
    T0,
  );
  assert.deepEqual([thread.state, thread.waitingOn], ["waiting", "workhorse"]);
  [thread] = threads.threadsOf(note(opener, { at: at(30), from: "workhorse", to: "billy", replyTo: at(0), text: "Shipped." }), T0);
  assert.deepEqual([thread.state, thread.waitingOn, thread.since], ["answered", null, at(30)]);
});

test("a note to everyone owes nothing; a reply to everyone from the awaited reader answers an ask", () => {
  let [thread] = threads.threadsOf(note({ at: at(0), from: "billy", to: "everyone", text: "[topic: Launch Monday] FYI" }), T0);
  assert.deepEqual([thread.kind, thread.state, thread.waitingOn], ["note", "open", null]);
  [thread] = threads.threadsOf(note({ at: at(0), from: "billy", to: "workhorse", text: "q" }, { at: at(1), from: "workhorse", to: "everyone", replyTo: at(0), text: "a" }), T0);
  assert.equal(thread.state, "answered");
});

test("an ack changes nothing, a close closes, and a later reply opens the thread again", () => {
  const opener = { at: at(0), from: "billy", to: "workhorse", text: "q" };
  let [thread] = threads.threadsOf(note(opener, { at: at(1), from: "workhorse", to: "billy", mailKind: "ack", replyTo: at(0), text: "noted" }), T0);
  assert.deepEqual([thread.state, thread.waitingOn, thread.replies, thread.lastAt], ["waiting", "workhorse", 0, at(1)]);
  const closed = { at: at(2), from: "billy", to: "everyone", mailKind: "close", replyTo: at(0), text: "done elsewhere" };
  [thread] = threads.threadsOf(note(opener, closed), T0);
  assert.deepEqual([thread.state, thread.closedBy, thread.reason, thread.since, thread.auto], ["closed", "billy", "done elsewhere", at(2), false]);
  [thread] = threads.threadsOf(note(opener, closed, { at: at(3), from: "billy", to: "workhorse", mailKind: "ask", replyTo: at(0), text: "one more thing" }), T0);
  assert.deepEqual([thread.state, thread.waitingOn, thread.closedBy], ["waiting", "workhorse", null]);
  // A bot's plain note opens it again as answered: nobody's turn (SUPA-459, `settledReplies.test.mjs`).
  [thread] = threads.threadsOf(note(opener, closed, { at: at(3), from: "billy", to: "workhorse", replyTo: at(0), text: "fyi" }), T0);
  assert.deepEqual([thread.state, thread.waitingOn, thread.closedBy], ["answered", null, null]);
});

test("only the opener renames a thread (Q1)", () => {
  const opener = { at: at(0), from: "billy", to: "workhorse", text: "[topic: Old name] q" };
  let [thread] = threads.threadsOf(note(opener, { at: at(1), from: "workhorse", to: "everyone", mailKind: "topic", replyTo: at(0), text: "Hijacked" }), T0);
  assert.equal(thread.topic, "Old name");
  [thread] = threads.threadsOf(note(opener, { at: at(1), from: "billy", to: "everyone", mailKind: "topic", replyTo: at(0), text: "New name" }), T0);
  assert.equal(thread.topic, "New name");
});

test("a note or an answered thread closes itself after 24 quiet hours; an ask still waiting never does (Q2)", () => {
  const events = note(
    { at: at(0), from: "billy", to: "everyone", text: "[topic: FYI] fyi" },
    { at: at(1), from: "billy", to: "workhorse", text: "[topic: Answered] q" },
    { at: at(2), from: "workhorse", to: "billy", replyTo: at(1), text: "a" },
    { at: at(3), from: "billy", to: "workhorse", text: "[topic: Waiting] q" },
  );
  const before = threads.threadsOf(events, T0 + 23 * HOUR);
  assert.deepEqual(before.map((thread) => thread.state), ["open", "answered", "waiting"]);
  const later = threads.threadsOf(events, T0 + 25 * HOUR);
  assert.deepEqual(later.map((thread) => [thread.state, thread.auto]), [["closed", true], ["closed", true], ["waiting", false]]);
  assert.equal(later[0].since, new Date(T0 + 24 * HOUR).toISOString(), "closed at the 24th hour, not when read");
});

/* -------------------------------------------------------------------------- */
/* Filing and refusing                                                        */
/* -------------------------------------------------------------------------- */

const BOX = "areas/devops/Workhorse/mail/billy.md";

test("a bot's line with neither topic nor thread is refused with the fix and its newest five open threads", () => {
  const events = note(
    ...["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Splice scan rerun"].map((topic, index) => ({ at: at(index), from: "billy", to: "workhorse", text: `[topic: ${topic}] q` })),
    { at: at(10), from: "billy", to: "everyone", text: "[topic: Closed one] x" },
    { at: at(11), from: "billy", to: "everyone", mailKind: "close", replyTo: at(10), text: "done" },
  );
  const refused = fileLine({ events, path: BOX, from: "workhorse", mailKind: "note", text: "The splice scan is green now", replyTo: null, bot: true, now: T0, enforced: true });
  assert.match(refused.error, /^refused: every message in agent mail opens a thread or answers one\. Add topic: "<what this is about>", or reply in an open thread: reply_to: "t_[a-z0-9]{4}" \(Splice scan rerun\)/);
  assert.equal((refused.error.match(/reply_to: "t_/g) ?? []).length, 5 + 1, "five listed, and the suggestion");
  assert.match(refused.error, /, and 2 more \(read them with fetch/);
  assert.doesNotMatch(refused.error, /Closed one/, "closed threads are not offered");
  assert.match(refused.error, /It looks like t_[a-z0-9]{4} \(Splice scan rerun\): pass reply_to: "t_[a-z0-9]{4}" to file it there\./);
  // The dry run: sent as before, and marked so it can be counted.
  const dry = fileLine({ events, path: BOX, from: "workhorse", mailKind: "note", text: "x", replyTo: null, bot: true, now: T0, enforced: false });
  assert.deepEqual([dry.error, dry.replyTo, dry.text], [undefined, null, "x"]);
  assert.match(dry.wouldRefuse, /^refused: /);
});

test("never refused: a reply, a close, people's mail, and any note outside agent mail (§2, Q7)", () => {
  const events = note({ at: at(0), from: "billy", to: "workhorse", text: "[topic: Memory to staging] q" });
  const id = events[0].thread;
  const base = { events, path: BOX, from: "workhorse", text: "a", topic: undefined, bot: true, now: T0, enforced: true };
  assert.deepEqual(fileLine({ ...base, mailKind: "note", replyTo: id }), { replyTo: at(0), text: "a" });
  assert.deepEqual(fileLine({ ...base, mailKind: "close", replyTo: id, text: "shipped" }), { replyTo: at(0), text: "shipped" });
  // A message's own time still works as reply_to, and a reply's time files under its opener.
  assert.equal(rootOf(events, at(0)), at(0));
  assert.deepEqual(fileLine({ ...base, mailKind: "note", replyTo: null, from: "@nora", bot: false }), { replyTo: null, text: "a" });
  assert.deepEqual(fileLine({ ...base, mailKind: "note", replyTo: null, bot: false }), { replyTo: null, text: "a" }, "a person's own AI client");
  assert.deepEqual(fileLine({ ...base, mailKind: "note", replyTo: null, path: "projects/launch/plan.md" }), { replyTo: null, text: "a" }, "a job note's mail");
  // An ack or a close always names its thread.
  assert.match(fileLine({ ...base, mailKind: "ack", replyTo: null }).error, /an ack line answers a thread: pass reply_to/);
});

test("a topic opens a thread, unique among the open ones; a rename is the opener's", () => {
  const events = note({ at: at(0), from: "billy", to: "workhorse", text: "[topic: Memory to staging] q" });
  const base = { events, path: BOX, from: "workhorse", text: "Ship notes", bot: true, now: T0, enforced: true, replyTo: null, mailKind: "note" };
  assert.deepEqual(fileLine({ ...base, topic: "Release notes" }), { replyTo: null, text: "[topic: Release notes] Ship notes" });
  assert.match(fileLine({ ...base, topic: "memory  TO staging" }).error, /already open as t_[a-z0-9]{4}: reply there with reply_to/);
  assert.match(fileLine({ ...base, topic: "x", replyTo: events[0].thread }).error, /pass topic or reply_to, not both/);
  assert.match(fileLine({ ...base, mailKind: "topic", text: "Renamed", replyTo: events[0].thread }).error, /only the thread's opener \(billy\) renames it/);
  assert.deepEqual(fileLine({ ...base, from: "billy", mailKind: "topic", text: "Renamed", replyTo: events[0].thread }), { replyTo: at(0), text: "Renamed" });
  assert.match(fileLine({ ...base, replyTo: "t_zzzz" }).error, /names no thread in this note/);
});

test("a scheduled job's standing thread is opened once, then answered in; closed, the next run opens it again (§5)", () => {
  const base = { path: BOX, from: "workhorse", text: "All metrics fresh", bot: true, now: T0, enforced: true, replyTo: null, mailKind: "note", topic: "Daily metric check", standing: true };
  assert.deepEqual(fileLine({ ...base, events: [] }), { replyTo: null, text: "[topic: Daily metric check] All metrics fresh" });
  const open = note({ at: at(0), from: "workhorse", to: "everyone", text: "[topic: Daily metric check] run 1" });
  assert.deepEqual(fileLine({ ...base, events: open }), { replyTo: at(0), text: "All metrics fresh" });
  const closed = note({ at: at(0), from: "workhorse", to: "everyone", text: "[topic: Daily metric check] run 1" }, { at: at(1), from: "billy", to: "everyone", mailKind: "close", replyTo: at(0), text: "done" });
  assert.deepEqual(fileLine({ ...base, events: closed }), { replyTo: null, text: "[topic: Daily metric check] All metrics fresh" });
  // Without standing, the same topic is still a clash.
  assert.match(fileLine({ ...base, standing: false, events: open }).error, /already open as/);
});

test("a line as an agent reads it names its thread", () => {
  const events = note({ at: at(0), from: "billy", to: "workhorse", text: "[topic: Memory to staging] q" }, { at: at(1), from: "workhorse", to: "billy", replyTo: at(0), text: "a: b" });
  assert.equal(describeThreaded(events[0]), `- ${at(0)} billy to workhorse [${events[0].thread}]: [topic: Memory to staging] q`);
  assert.equal(describeThreaded(events[1]), `- ${at(1)} workhorse to billy [re ${at(0)}] [in ${events[0].thread}]: a: b`);
});

/* -------------------------------------------------------------------------- */
/* Through the worker                                                         */
/* -------------------------------------------------------------------------- */

const S3_ENDPOINT = "https://s3.example-mail-threads.test";
const TOKEN = `cat_thread_lead_${"0".repeat(24)}`;
const TOKEN_OTHER = `cat_thread_other${"0".repeat(24)}`;
const AREA_BOX = "1-projects/caps/mail/lead.md";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

const manifest = () =>
  "---\nrole: privacy-manifest\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\nfolder_defaults:\n  1-projects: team\n\nnote_overrides:\n  # none\n```\n\n<!-- END BRAIN PRIVACY RULES -->\n";

let bucket;
let restore = [];
after(() => restore.forEach((undo) => undo()));
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  const controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  const binding = {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket: "mail-threads",
    accessKeyId: "AKIAEXAMPLEEXAMPLETH",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETH",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
  controlPlane.addWorkspace("ws_threads", "threadteam", binding, { kind: "shared" });
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  bucket = s3.bucketFor("mail-threads");
  bucket.set("privacy.md", { body: manifest(), etag: "p0" });
  bucket.set("1-projects/caps/about.md", { body: "---\nowner: Capabilities\n---\n\n# Caps\n", etag: "a0" });
  const write = ["context:read", "context:write"];
  await controlPlane.addGrant({ workspaceId: "ws_threads", role: "owner", userId: "user_nora", accessToken: TOKEN, scopes: write, clientId: "c_lead", clientName: "Claude" });
  await controlPlane.addGrant({ workspaceId: "ws_threads", role: "editor", userId: "user_tess", accessToken: TOKEN_OTHER, scopes: write, clientId: "c_other", clientName: "Codex" });
});

async function send(token, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write", arguments: { path: AREA_BOX, action: "mail", ...args } } }),
    }),
    env,
    ctx,
  );
  const body = JSON.parse(await response.text());
  await settle();
  return { text: body?.result?.content?.[0]?.text || body?.error?.message || "", isError: Boolean(body?.result?.isError) };
}

const lines = () => mail.parseMail(bucket.get(AREA_BOX)?.body ?? "").events.filter((event) => event.kind === "mail");

test("through the worker: open with a topic, answer by thread id, ack, rename and close", async () => {
  const opened = await send(TOKEN, { args: { text: "Can the routine run hourly?", topic: "Hourly routine", used: 1 } });
  assert.ok(!opened.isError, opened.text);
  const [opener] = lines();
  assert.equal(opener.topic, "Hourly routine");
  assert.match(bucket.get(AREA_BOX).body, / to everyone \[used 1%\]: \[topic: Hourly routine\] Can the routine run hourly\?/);
  const again = await send(TOKEN_OTHER, { args: { text: "Same?", topic: "hourly routine", used: 0 } });
  assert.ok(again.isError);
  assert.match(again.text, new RegExp(`already open as ${opener.thread}`));
  const reply = await send(TOKEN_OTHER, { args: { text: "Yes, from tonight.", reply_to: opener.thread, used: 0 } });
  assert.ok(!reply.isError, reply.text);
  const ack = await send(TOKEN, { args: { text: "thanks", reply_to: opener.thread, kind: "ack", used: 0 } });
  assert.ok(!ack.isError, ack.text);
  assert.match(ack.text, /mail: sent \(ack\)/);
  const hijack = await send(TOKEN_OTHER, { args: { rename: opener.thread, topic: "Mine now", used: 0 } });
  assert.ok(hijack.isError);
  assert.match(hijack.text, /only the thread's opener/);
  const renamed = await send(TOKEN, { args: { rename: opener.thread, topic: "Hourly routine, from tonight", used: 0 } });
  assert.ok(!renamed.isError, renamed.text);
  const closed = await send(TOKEN, { args: { close: opener.thread, reason: "settled", where: "1-projects/caps/plan.md", used: 0 } });
  assert.ok(!closed.isError, closed.text);
  const kinds = lines().map((event) => [event.mailKind, event.thread]);
  assert.deepEqual(kinds, [["note", opener.thread], ["note", opener.thread], ["ack", opener.thread], ["topic", opener.thread], ["close", opener.thread]]);
  const [thread] = threads.threadsOf(mail.parseMail(bucket.get(AREA_BOX).body).events);
  assert.deepEqual([thread.topic, thread.state, thread.reason], ["Hourly routine, from tonight", "closed", "settled (answer: 1-projects/caps/plan.md)"]);
  // A caller never names the close or topic kinds itself, and close with a thread goes alone.
  const forged = await send(TOKEN, { args: { text: "x", kind: "close", reply_to: opener.thread, used: 0 } });
  assert.match(forged.text, /must be one of: ask, answer, accept, update, note, interrupt, ack/);
  assert.equal(lines().length, 5, "nothing landed");
  const mixed = await send(TOKEN, { args: { close: opener.thread, text: "x", used: 0 } });
  assert.match(mixed.text, /goes alone with reason and where: drop text/);
});

test("through the worker: an unbound connection's line without a topic goes through (people are never refused)", async () => {
  const sent = await send(TOKEN_OTHER, { args: { text: "Quick one from Tess's own Claude.", used: 0 } });
  assert.ok(!sent.isError, sent.text);
  assert.equal(lines().at(-1).topic, null);
  assert.equal(threads.titleOf(threads.threadsOf(mail.parseMail(bucket.get(AREA_BOX).body).events).at(-1)), "Quick one from Tess's own Claude.");
});

/**
 * The dry run's own log line. It is emitted for a line launch would refuse, so that every scripted sender can be
 * found and fixed before the refusal is turned on — which needs the sender, not the note.
 *
 * A mail note's path is `<folder>/mail/<sender>.md`, and that folder is the customer's own naming. CLAUDE.md's rule
 * is that structured logs carry request, workspace and grant identifiers and never note content, and every other
 * `event:` line the gateway logs follows it; this was the only one carrying a note path. Held by its keys rather
 * than by a captured line, because the emission needs a bot-card sender this file has no world for — so this test
 * says what the fields are and the narrowed signature says a path cannot be handed in again.
 */
test("the dry run's log names the sender, the client and the workspace, and never the note", () => {
  const fields = wouldRefuseFields({ actor: { clientId: "mcp_client_grok" }, workspaceId: "ws_1" }, "grok-bot");
  assert.deepEqual(Object.keys(fields).sort(), ["client", "event", "from", "workspaceId"]);
  assert.equal(fields.from, "grok-bot");
  assert.equal(fields.client, "mcp_client_grok");
  assert.equal(fields.workspaceId, "ws_1");
  // Nothing in it is a path, however the fields are spelled.
  for (const value of Object.values(fields)) assert.doesNotMatch(String(value), /\//);
  // A store that knows neither still logs an event rather than throwing inside a send.
  assert.deepEqual(wouldRefuseFields(undefined, "grok-bot"), { event: "mail_thread_would_refuse", from: "grok-bot", client: null, workspaceId: null });
  // A refused line (after launch) is the same shape under its own event.
  assert.equal(wouldRefuseFields(undefined, "grok-bot", "mail_thread_refused").event, "mail_thread_refused");
});

test("Context's setup check is one thread: opened with its topic, a later check a line in it, answered by a standing line (§5)", () => {
  const first = checkEntry("# Mail\n", at(0));
  assert.match(first.text, /^\[topic: Setup check\] Setup check from Context/);
  assert.equal(first.replyTo, undefined);
  const opened = mail.appendMail("# Mail\n", first);
  let body = comments.applyChanges("# Mail\n", opened.changes);
  const again = checkEntry(body, at(5));
  assert.equal(again.replyTo, at(0), "a check sent while the first is open is a line in its thread");
  body = comments.applyChanges(body, mail.appendMail(body, again).changes);
  const events = mail.parseMail(body).events;
  const answer = fileLine({ events, path: BOX, from: "grok-bot", mailKind: "note", text: "set up", topic: CHECK_TOPIC, standing: true, replyTo: null, bot: true, now: T0, enforced: true });
  assert.deepEqual(answer, { replyTo: at(0), text: "set up" });
  body = comments.applyChanges(body, mail.appendMail(body, { at: at(6), from: "grok-bot", kind: "mail", to: "everyone", text: answer.text, replyTo: answer.replyTo }).changes);
  assert.equal(answeredCheck(body, ["grok-bot"], T0 + 10 * 60 * 1000), at(6), "the answer counts after the newest check, topic or not");
});

test("at launch an untitled ask quiet a day is archived; a recent one is carried over; a titled one is left", () => {
  const before = Date.parse(threads.THREADS_LAUNCH_AT) - 10 * 24 * HOUR;
  const iso = (ms) => new Date(ms).toISOString();
  const now = Date.parse(threads.THREADS_LAUNCH_AT) + HOUR;
  const events = note(
    { at: iso(before), from: "billy", to: "workhorse", text: "Old untitled ask" },
    { at: iso(before + HOUR), from: "pablo", to: "workhorse", text: "[topic: Titled] Old titled ask" },
    { at: iso(now - 12 * HOUR), from: "grok-bot", to: "workhorse", text: "Recent untitled ask" },
  );
  const [old, titled, recent] = threads.threadsOf(events, now);
  assert.deepEqual([old.state, old.archived, old.auto], ["closed", true, true]);
  assert.equal(titled.state, "waiting");
  assert.equal(recent.state, "waiting");
  assert.equal(recent.archived, undefined);
  // Before launch is reached the same rule holds: the reading depends on the opener's time, not on the clock alone.
  const [later] = threads.threadsOf(note({ at: iso(now), from: "billy", to: "workhorse", text: "After launch" }), now + 5 * 24 * HOUR);
  assert.equal(later.state, "waiting");
});
