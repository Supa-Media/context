/**
 * Tex in mail (Dev, 2026-11-27: "Tex in mail should be the same flow as tex in comments I feel, its own mini tex";
 * `docs/decisions/note-mail.md`): a line sent to a person's own Tex on a note wakes their Tex store
 * (`src/mail/deliver.js`), whose alarm hands the owner to the texting Worker (`texStore/dispatch.js`), which has the
 * gateway run `/tex/mail-run` (`src/http/mailRunDoor.js`, its run in Tex's Worker, faked on the wire by
 * `noteRunWorkerStub.mjs`): the new lines answered the way Tex answers in comments, and the answer sent back as mail
 * from "tex".
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `wakeTex` without the `line.from === "tex"` check → "Tex's own line, and a line to someone else, wake nothing".
 *  2. `mailTurn` without `newFor`'s read mark → "only the lines new since the mailbox last read are the ask".
 *  3. the route without the mailbox's path check → "a mailbox on another note, or not its own, is refused".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import { deliverMail, TEX_MAIL_ALARM } from "../src/mail/deliver.js";
import { routineDispatchFor } from "../src/texStore/dispatch.js";
import { handleMailRun, mailTurn } from "../src/http/mailRunDoor.js";
import { texWorkerFor } from "./noteRunWorkerStub.mjs";
import { attentionToolDefinitions } from "../src/tools/schemas/attention.js";

const PATH = "areas/growth/mail/tex.md";
const OWNER = "ws_dev_personal";
const BOX = "mb_0123456789abcdef";

/** A Tex store namespace that records each schedule call. */
function texStores() {
  const scheduled = [];
  const namespace = {
    idFromName: (name) => ({ name }),
    get: (id) => ({
      fetch: async (request) => {
        const call = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "null"));
        scheduled.push({ name: id.name, owner: request.headers.get("x-tex-owner"), op: call?.op, body: JSON.parse(await request.text()) });
        return Response.json({ ok: true });
      },
    }),
  };
  return { env: { TEX_STORE: namespace }, scheduled };
}

const line = (fields = {}) => ({ path: PATH, at: "2026-11-27T19:00:00.000Z", from: "pablo", app: "Pablo (@nora's)", to: "tex", mailKind: "note", text: "send me Nora's raw thought", ...fields });
const texBox = { mailboxId: BOX, name: "tex", texChat: true, own: false };

test("a line to a person's own Tex wakes their Tex store at once, with the owner and the mailbox and no words", async () => {
  const { env, scheduled } = texStores();
  const asked = [];
  const mailbox = { jobMailboxes: async () => [texBox], askTex: async (path, mailboxId) => (asked.push([path, mailboxId]), OWNER) };
  assert.deepEqual(await deliverMail(env, mailbox, line()), ["tex"]);
  assert.deepEqual(asked, [[PATH, BOX]]);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].owner, `person:${OWNER}`);
  assert.equal(scheduled[0].op, "schedule");
  assert.equal(scheduled[0].body.id, `${TEX_MAIL_ALARM}${BOX}`);
  assert.deepEqual(scheduled[0].body.payload, { owner: `person:${OWNER}`, mail: BOX });
  assert.ok(!JSON.stringify(scheduled[0].body).includes("raw thought"), "the alarm carries no mail");
});

// Dev, 2026-11-29: Tex answered asks a Claude session sent to everyone, meant for Grok Bot. Only a line to "tex" is Tex's.
// Sabotage: let `wakeTex` take `to: "everyone"` again → this fails.
test("a line to everyone, or to another name, never wakes the person's Tex", async () => {
  const { env, scheduled } = texStores();
  const asked = [];
  const mailbox = { jobMailboxes: async () => [texBox], askTex: async (path, mailboxId) => (asked.push([path, mailboxId]), OWNER) };
  assert.deepEqual(await deliverMail(env, mailbox, line({ from: "claude", app: "Claude (@nora)", to: "everyone" })), []);
  assert.deepEqual(await deliverMail(env, mailbox, line({ from: "grok-bot", to: "claude" })), []);
  assert.deepEqual(asked, [], "the control plane is never asked");
  assert.equal(scheduled.length, 0);
});

test("Tex's own line, a line to someone else, Tex's own box, and a refusal wake nothing", async () => {
  const { env, scheduled } = texStores();
  let asks = 0;
  const mailbox = (boxes, owner = OWNER) => ({ jobMailboxes: async () => boxes, askTex: async () => (asks += 1, owner) });
  assert.deepEqual(await deliverMail(env, mailbox([texBox]), line({ from: "tex", to: "pablo" })), []);
  assert.deepEqual(await deliverMail(env, mailbox([texBox]), line({ from: "tex", to: "everyone" })), []);
  assert.deepEqual(await deliverMail(env, mailbox([texBox]), line({ from: "pablo", to: "quill" })), []);
  assert.deepEqual(await deliverMail(env, mailbox([{ ...texBox, own: true }]), line()), []);
  assert.deepEqual(await deliverMail(env, mailbox([{ ...texBox, texChat: undefined }]), line()), []);
  assert.equal(asks, 0);
  assert.deepEqual(await deliverMail(env, mailbox([texBox], null), line()), []);
  assert.equal(scheduled.length, 0);
});

test("the Tex store's alarm for mail hands the owner alone to the texting Worker, and is done", async () => {
  const calls = [];
  const dispatch = routineDispatchFor({ TEXTING: { texMailDue: async (call) => (calls.push(call), { ran: 1 }), routineDue: async () => assert.fail("not a routine") } });
  assert.deepEqual(await dispatch({ id: `${TEX_MAIL_ALARM}${BOX}`, at: 0, payload: { owner: `person:${OWNER}`, mail: BOX } }), { next: null });
  assert.deepEqual(calls, [{ owner: `person:${OWNER}` }]);
  await assert.rejects(routineDispatchFor({ TEXTING: {} })({ id: "mail:x", payload: { owner: `person:${OWNER}`, mail: BOX } }));
});

/** A note whose mail has these lines, written as the note format writes them. */
function noteWith(entries) {
  let text = "# Growth\n\nNotes.\n";
  for (const entry of entries) {
    const outcome = mail.appendMail(text, entry);
    text = outcome.changes.reduce((words, change) => words.slice(0, change.from) + change.insert + words.slice(change.to), text);
  }
  return text;
}

test("only the lines new since the mailbox last read are the ask; the lines before are the thread", () => {
  const note = noteWith([
    { kind: "mail", from: "tex", app: "Tex", to: "pablo", text: "Here is the folder.", mailKind: "note", at: "2026-11-27T18:09:00.000Z" },
    { kind: "mail", from: "pablo", app: "Pablo (@nora's)", to: "tex", text: "Got it. What is Nora's raw thought?", mailKind: "note", at: "2026-11-27T18:10:00.000Z", used: 1 },
  ]);
  const turn = mailTurn(note, "2026-11-27T18:09:30.000Z");
  assert.equal(turn.to, "pablo");
  assert.match(turn.ask, /^pablo \(Pablo @nora's\): Got it\. What is Nora's raw thought\?/);
  assert.deepEqual(turn.history, [{ who: "tex (Tex)", body: "Here is the folder." }]);
  assert.equal(mailTurn(note, "2026-11-27T18:10:00.000Z"), null, "nothing new since the mark");
});

/** The route's session, store and dispatch, with the note above and one new line. */
function routeWorld({ session = {}, box = {}, answer = "Nora's raw thought is in resources/glaze-ideas/thought.md." } = {}) {
  const note = noteWith([{ kind: "mail", from: "pablo", app: "Pablo (@nora's)", to: "tex", text: "What's the raw thought?", mailKind: "note", at: "2026-11-27T18:10:00.000Z", used: 1 }]);
  const calls = [];
  const runs = [];
  const read = [];
  const store = {
    mail: {
      get: async () => ({ mailboxId: BOX, name: "tex", workspaceId: "ws_team", path: PATH, readThrough: "2026-11-27T18:00:00.000Z", ...box }),
      read: async (mailboxId, at) => read.push([mailboxId, at]),
    },
  };
  const live = {
    accessToken: "cat_dev_texts_000000000000",
    actorClientId: "context_texts",
    workspaceKind: "personal",
    role: "owner",
    workspaceId: "ws_dev",
    workspaces: [{ workspaceId: "ws_dev" }, { workspaceId: "ws_team", slug: "team" }],
    ...session,
  };
  const dispatched = [];
  const texting = texWorkerFor({ node: { id: "mailRun", on: true }, runNoteRun: async (input) => (runs.push(input), { outcome: "answered", answer }) });
  const deps = {
    dispatchFor: (_store, given) => (dispatched.push(given), async (name, args) => {
      calls.push([name, args]);
      if (name === "read_note") return { content: [{ type: "text", text: `etag: e1\npath: ${PATH}\nvisibility: team\n\n${note}` }] };
      return { content: [{ type: "text", text: "ok" }] };
    }),
    texting,
  };
  const request = (body = { workspaceId: "ws_team", path: PATH, mailboxId: BOX }) => new Request("https://gateway/tex/mail-run", { method: "POST", body: JSON.stringify(body) });
  return { run: (body) => handleMailRun(request(body), store, live, "/tex/mail-run", {}, null, deps), calls, runs, read, dispatched, texting, live };
}

/**
 * A mail run's whole ask is somebody else's mail line, so there are no words of the person's behind it. `judgedGate`
 * (`src/tools/session.js`) judges a run of ours with no turn on "" and refuses every widening; without the mark it
 * falls back to the model's own `person_said`, which on this path can only be words the model lifted from that line
 * (and `parseMail` takes a line's `from` from the note's Markdown, so it can claim to be the person). Same mark as a
 * heartbeat, a nightly and a try-it run.
 */
test("a mail run is one of ours with nobody behind it, so the sharing judge is given no words", async () => {
  const world = routeWorld();
  assert.deepEqual(await (await world.run()).json(), { outcome: "answered", sent: true });
  for (const session of [world.runs[0].session, ...world.dispatched]) {
    assert.equal(session?.egress?.complete, true, "marked as one of our own runs");
    assert.equal(session?.egress?.turn, undefined, "no person's turn behind it");
  }
});

test("a run answers the new lines the way Tex answers in comments, and sends the answer back to who wrote, as tex", async () => {
  const world = routeWorld();
  const answered = await world.run();
  assert.deepEqual(await answered.json(), { outcome: "answered", sent: true });
  assert.equal(world.runs.length, 1);
  assert.match(world.runs[0].ask, /What's the raw thought\?/);
  assert.equal(world.runs[0].workspace, "@team");
  assert.equal(world.runs[0].audience, "the team it is shared with");
  assert.equal(world.runs[0].full, true, "the person's own connection, in full");
  assert.deepEqual(world.read, [[BOX, "2026-11-27T18:10:00.000Z"]], "read through the line it answers");
  const sent = world.calls.find(([name]) => name === "write_note");
  assert.deepEqual(sent, ["write_note", { path: PATH, context: "@team", mail: { text: "Nora's raw thought is in resources/glaze-ideas/thought.md.", to: "pablo", used: 0 } }]);
});

test("nothing new is nothing: no model, no mail", async () => {
  const world = routeWorld({ box: { readThrough: "2026-11-27T18:30:00.000Z" } });
  assert.deepEqual(await (await world.run()).json(), { outcome: "nothing", sent: false });
  assert.equal(world.runs.length, 0);
  assert.equal(world.calls.some(([name]) => name === "write_note"), false);
});

test("only the texting client, as owner, may run; a mailbox on another note, or not its own, is refused", async () => {
  for (const session of [{ actorClientId: "context_console" }, { workspaceKind: "shared" }, { role: "member" }]) {
    assert.equal((await routeWorld({ session }).run()).status, 403);
  }
  assert.equal((await routeWorld({ box: { path: "other.md" } }).run()).status, 403);
  assert.equal((await routeWorld({ box: { name: "builder" } }).run()).status, 403);
  assert.equal((await routeWorld({ box: { workspaceId: "ws_other" } }).run()).status, 403);
  assert.equal((await routeWorld().run({ workspaceId: "ws_stranger", path: PATH, mailboxId: BOX })).status, 403);
  assert.equal((await routeWorld().run({ workspaceId: "ws_team", path: PATH, mailboxId: "nope" })).status, 400);
});

test("an empty answer sends nothing", async () => {
  const world = routeWorld({ answer: "  " });
  assert.deepEqual(await (await world.run()).json(), { outcome: "answered", sent: false });
  assert.equal(world.calls.some(([name]) => name === "write_note"), false);
});

test("when an agent in the mail needs the person, the run can text them the way any agent does: notify_me", async () => {
  // Dev, 2026-11-27: "AgentMail is for agents really, if an agent needs me, tex included it should use the text user flow".
  // No reply in mail texts them by itself; the person is texted through notify_me, which is Context's own tool.
  assert.ok(attentionToolDefinitions().some((tool) => tool.name === "notify_me"), "notify_me is one of the gateway's tools");
  // And nothing else texts them: the route's only write is the mail line back.
  const world = routeWorld();
  await world.run();
  assert.deepEqual(world.calls.map(([name]) => name).filter((name) => name !== "read_note"), ["write_note"]);
});

// Sabotage: let `mailTurn` read lines to everyone as Tex's (`mail.newFor` alone) → this fails.
test("a run's ask is only the lines to tex: lines to everyone or to other names are never Tex's to answer", () => {
  const note = noteWith([
    { kind: "mail", from: "claude", app: "Claude · @nora", to: "everyone", text: "Grok Bot, please set the two secrets.", mailKind: "ask", at: "2026-11-28T09:00:00.000Z", used: 0 },
    { kind: "mail", from: "grok-bot", app: "Cursor · @nora", to: "claude", text: "Done: both set.", mailKind: "note", at: "2026-11-28T09:30:00.000Z", used: 1 },
  ]);
  assert.equal(mailTurn(note, "2026-11-28T08:00:00.000Z"), null);
  const asked = noteWith([
    { kind: "mail", from: "claude", app: "Claude · @nora", to: "everyone", text: "Grok Bot, please set the two secrets.", mailKind: "ask", at: "2026-11-28T09:00:00.000Z", used: 0 },
    { kind: "mail", from: "claude", app: "Claude · @nora", to: "tex", text: "Tex, which repo holds the Lab now?", mailKind: "ask", at: "2026-11-28T09:40:00.000Z", used: 0 },
  ]);
  const turn = mailTurn(asked, "2026-11-28T08:00:00.000Z");
  assert.match(turn.ask, /which repo holds the Lab/);
  assert.doesNotMatch(turn.ask, /two secrets/);
  assert.equal(turn.history.length, 1, "the line to everyone is thread, not ask");
});

test("an agent of the person's that mails a note unjoined no longer seats their Tex there", async () => {
  const exports = await import("../src/tools/notes/mail.js");
  assert.equal(exports.seatless, undefined);
  assert.equal(exports.signedForOf, undefined);
});

// The run is Tex's Worker's (`agent/noteRunWorker.js`, over the `TEXTING` binding): handed the texting grant's own
// token and the ask as data. Sabotage: the route without its token check → "a session with no grant" fails.
test("the run is asked of Tex's Worker with the grant's own token, and never for a refused session or with no grant", async () => {
  const world = routeWorld();
  await world.run();
  const asked = world.texting.calls.find((entry) => entry.method === "mailRun").call;
  assert.equal(asked.grantToken, world.live.accessToken);
  assert.equal(asked.session.workspaceId, "ws_dev");
  assert.equal(asked.session.actorClientId, "context_texts");
  assert.equal(asked.context, "@team");
  assert.match(asked.ask, /What's the raw thought\?/);
  for (const session of [{ actorClientId: "context_console" }, { accessToken: undefined }, { accessToken: "" }]) {
    const refused = routeWorld({ session });
    assert.equal((await refused.run()).status, 403, JSON.stringify(session));
    assert.equal(refused.texting.calls.some((entry) => entry.method === "mailRun"), false, "no run asked");
    assert.deepEqual(refused.read, [], "the mailbox is not marked read");
  }
  const stranger = routeWorld();
  assert.equal((await stranger.run({ workspaceId: "ws_stranger", path: PATH, mailboxId: BOX })).status, 403);
  assert.deepEqual(stranger.texting.calls, []);
});

test("while Tex in mail is off, nothing is read, marked or run", async () => {
  const world = routeWorld();
  const off = texWorkerFor({ node: null });
  const store = { mail: { get: async () => ({ name: "tex", workspaceId: "ws_team", path: PATH }), read: async () => world.read.push("marked") } };
  const request = new Request("https://gateway/tex/mail-run", { method: "POST", body: JSON.stringify({ workspaceId: "ws_team", path: PATH, mailboxId: BOX }) });
  const response = await handleMailRun(request, store, world.live, "/tex/mail-run", {}, null, { dispatchFor: () => async (name) => (world.calls.push([name]), { content: [] }), texting: off });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { outcome: "not_wired" });
  assert.deepEqual(world.calls, []);
  assert.deepEqual(world.read, []);
  assert.deepEqual(off.calls.map((entry) => entry.method), ["runWired"]);
});

// SUPA-254: an ask to an executive assistant position this person's Tex holds is Tex's ask too.
test("an ask to a Tex-held seat is the run's ask when the seat is named; without it, only lines to tex are", () => {
  const note = noteWith([
    { kind: "mail", from: "steve-jobs", app: "Claude · @seyi", to: "role:pos-12", text: "Can you approve the post?", mailKind: "ask", at: "2026-12-24T20:06:00.000Z", used: 0 },
  ]);
  assert.equal(mailTurn(note, "2026-12-24T20:05:59.999Z"), null, "no seat named: a line to a position is not to tex");
  const turn = mailTurn(note, "2026-12-24T20:05:59.999Z", ["pos-11", "pos-12"]);
  assert.equal(turn.to, "steve-jobs");
  assert.match(turn.ask, /Can you approve the post/);
  assert.equal(mailTurn(note, "2026-12-24T20:05:59.999Z", ["pos-30"]), null, "another position's ask is not this seat's");
  assert.equal(mailTurn(note, "2026-12-24T20:06:00.000Z", ["pos-12"]), null, "nothing new since the mark");
});
