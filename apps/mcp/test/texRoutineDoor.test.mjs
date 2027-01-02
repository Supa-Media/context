/**
 * A person's routine over Tex's MCP door (the requests are Tex's Worker's, as `test/recordedDoor.mjs` sends them;
 * `src/tools/texTurn.js`,
 * `texSession.js`, `texControl.js`, `texModel.js`, `texWeb.js`; docs/decisions/texting-assistant/tex-service.md, "A
 * person's routine in Tex's Worker").
 *
 * A routine's own grant (`context_routines`) reaches the door only as far as a routine's run in-process reached the
 * gateway, and the in-process rules hold there too. These checks are the attacks:
 *
 *   - Only a routine's own grant opens a turn as a routine's run, never with words from the call, only for a note in a schedule
 *     folder that its writer reads now; a texting, console or AI client's grant is refused, as `/agent` refused them a
 *     routine.
 *   - The run's routine reaches the gates that know one (`calendarGate.js`; `forwardRule.js` reads the same mark) only
 *     on the turn it was opened for: no routine-named turn, no routine; another person's routine grant naming that turn
 *     is refused outright, as are a texting grant's.
 *   - A routine's turn is judged on its note's own body, as `/agent` judges it, read by Context at open: a note that
 *     asks for a widening lets it run, one that doesn't refuses it, and neither `person_said`, `_meta` nor words in the
 *     call stand in for the note.
 *   - `tex_control` answers a routine's grant only its own run's reports, on its own person; every setting, vault, group,
 *     review and judge op is refused before the control plane hears of it.
 *   - `tex_model` `texted-turn` starts and meters a routine on its own person, never as a job's (no `background`), and
 *     runs it no round; no other purpose is its.
 *   - A console's or another AI client's grant gains nothing from any of it.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 *   `routineToOpen` without its client check → "a routine's turn opens only on a routine's own grant" fails.
 *   `routineToOpen` without its read of the note → "…for a routine its writer reads" fails (a gone routine opens), and
 *     both note checks below (the turn has no note to be judged on).
 *   `openTurnFor`'s `routineOf` without its client check → "a record holding a routine is a routine's run only on a
 *     routine's own grant" fails.
 *   `saveTurn` dropping `routine` from the record it rewrites → "…on every call of its turn" fails (the second call),
 *     and "…a note that asks lets the widening run" (judged after a call between).
 *   `texControlAction` without `ROUTINE_OPS` → "tex_control answers a routine's grant only its own run's reports" and
 *     "a note that doesn't ask refuses the widening…" (its `judge` op) fail.
 *   `openTurnFor` handing a routine's turn no note (`{ note: "" }`), or no turn words at all (so `person_said` would be
 *     read) → both "…a note that asks lets the widening run" and "a note that doesn't ask refuses the widening…" fail.
 *   `noteBody` keeping the front matter → both note checks fail (the judge is handed the front matter too).
 *   `saveTurn` dropping `note` from the record → "…a note that asks lets the widening run" fails (judged after a call
 *     between).
 *   `routineToOpen` without its `words` refusal → "a note that doesn't ask refuses the widening…" fails (the open is
 *     still refused, by the sender check, but no longer for its words).
 *   `texModelAction` reading `background` for a routine → "…never as a job's…" fails.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { openTurnFor } from "../src/tools/texTurn.js";
import { texModelAction } from "../src/tools/texModel.js";
import { texWebAction } from "../src/tools/texWeb.js";
import { doorCall } from "./recordedDoor.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-routine-door.test";
const ROUTINE_ANA = `cat_rtdoor_ana_${"0".repeat(25)}`;
const ROUTINE_BEE = `cat_rtdoor_bee_${"1".repeat(25)}`;
const TEXTS_ANA = `cat_rtdoor_atx_${"2".repeat(25)}`;
const CONSOLE_ANA = `cat_rtdoor_aco_${"3".repeat(25)}`;
const CLIENT_ANA = `cat_rtdoor_acl_${"4".repeat(25)}`;
const ANA_ROUTINE = "routines/daily/brief.md";
const BEE_ROUTINE = "routines/daily/bee-only.md";
const SHARING_ROUTINE = "routines/weekly/share-plan.md";
const SHARING_BODY = "Every week, share projects/plan.md with the team.";
const SHARE = "yes, share projects/plan.md with the team";
const CREATE = { action: "create", title: "Dentist", start: "2026-12-20T15:00:00-05:00", end: "2026-12-20T16:00:00-05:00" };
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLERD",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLERD",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `TexMcp` binding as Tex's Worker holds it. */
const bound = {
  async fetch(request) {
    const { ctx, settle } = createWorkerCtx();
    const response = await TexMcp.fetch(request, env, ctx);
    await settle();
    return response;
  },
};

const action = (token, name, args, meta) => doorCall(bound, token, { name, arguments: args }, { action: true, meta });
const open = (token, args) => action(token, "tex_turn", { op: "open", ...args });
const words = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

/** The real dispatcher, with a sharing judge that says yes to words asking to share and records what it was given. */
function judged() {
  const given = [];
  const judge = async (input) => (given.push(input.words), { allow: /share/.test(input.words) });
  return { given, tools: { call: (params, store, session, options) => ((session.sharingJudge = judge), callToolForSession(params, store, session, options)), action: callTexAction } };
}

/** One `tools/call` to the door's call path as `token`, with `_meta`, answered by `tools` (the door's own by default). */
async function send(token, name, args, meta, tools) {
  const { ctx, settle } = createWorkerCtx();
  const params = { name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) };
  const response = await serveTexMcp(
    new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) }),
    env,
    ctx,
    tools ? { tools } : undefined,
  );
  const answer = await response.json();
  await settle();
  assert.equal(response.status, 200, JSON.stringify(answer));
  return answer.result;
}

let turns = 0;
const turnName = () => `rtdoor${String(++turns).padStart(4, "0")}${Math.random().toString(36).slice(2, 8)}`;

let stub;
let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  stub = createControlPlaneStub();
  restoreControlPlane = stub.install();
  stub.serveTreesFrom(null, { s3 });
  notesOnObjects(stub, env);
  stub.addWorkspace("ws_rtdoor_ana", "rtdoorana", storage("rtdoor-ana"));
  stub.addWorkspace("ws_rtdoor_bee", "rtdoorbee", storage("rtdoor-bee"));
  const ana = s3.bucketFor("rtdoor-ana");
  ana.set("index.md", { body: "# Ana", etag: "a0" });
  ana.set(ANA_ROUTINE, { body: "---\nat: 7:30 am\nabout: share the plan\n---\nTell me what changed.\n", etag: "a1" });
  ana.set(SHARING_ROUTINE, { body: `---\nat: monday 9:00 am\n---\n${SHARING_BODY}\n`, etag: "a3" });
  ana.set("projects/plan.md", { body: "# Plan\n", etag: "a2" });
  ana.set("projects/kept.md", { body: "# Kept\n", etag: "a4" });
  const bee = s3.bucketFor("rtdoor-bee");
  bee.set("index.md", { body: "# Bee", etag: "b0" });
  bee.set(BEE_ROUTINE, { body: "---\nat: 8:00 am\n---\nBee's own.\n", etag: "b1" });
  const scopes = ["context:read", "context:write", "context:private"];
  const grant = (accessToken, workspaceId, userId, clientId) => stub.addGrant({ workspaceId, role: "owner", userId, accessToken, scopes, clientId });
  await grant(ROUTINE_ANA, "ws_rtdoor_ana", "user_rtdoor_ana", "context_routines");
  await grant(ROUTINE_BEE, "ws_rtdoor_bee", "user_rtdoor_bee", "context_routines");
  await grant(TEXTS_ANA, "ws_rtdoor_ana", "user_rtdoor_ana", "context_texts");
  await grant(CONSOLE_ANA, "ws_rtdoor_ana", "user_rtdoor_ana", "context_console");
  await grant(CLIENT_ANA, "ws_rtdoor_ana", "user_rtdoor_ana", "mcp_some_client");
  stub.setBuiltinVerdict("ws_rtdoor_ana", { allowed: true });
  stub.flags.calendarAddress = "ana@example.invalid";
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("a routine's own grant signs in at the door as its own session; a console's and an AI client's still don't", async () => {
  const facts = await action(ROUTINE_ANA, "tex_session", {});
  assert.notEqual(facts.isError, true, words(facts));
  assert.equal(facts.structuredContent.session.actorClientId, "context_routines");
  assert.equal(facts.structuredContent.session.workspaceId, "ws_rtdoor_ana");
  for (const token of [CONSOLE_ANA, CLIENT_ANA]) assert.equal((await action(token, "tex_session", {})).isError, true);
});

test("a routine's turn opens only on a routine's own grant, with no words from the call, for a routine its writer reads", async () => {
  const turn = turnName();
  const opened = await open(ROUTINE_ANA, { turn, routine: ANA_ROUTINE });
  assert.deepEqual(opened.structuredContent, { turn, routine: ANA_ROUTINE });
  for (const token of [TEXTS_ANA, CONSOLE_ANA, CLIENT_ANA]) {
    const refused = await open(token, { turn: turnName(), routine: ANA_ROUTINE });
    assert.equal(refused.isError, true, token);
    assert.match(words(refused), /Only a routine's own connection/);
  }
  for (const args of [
    { routine: ANA_ROUTINE, words: { text: SHARE, from: "+15555550100" } },
    { words: { text: SHARE, from: "+15555550100" } },
    { routine: "projects/plan.md" },
    { routine: "routines/brief.md" },
    { routine: "routines/daily/gone.md" },
    { routine: BEE_ROUTINE }, // Bee's, which Ana's workspace does not hold
    { routine: 42 },
    { routine: `routines/daily/${"x".repeat(1100)}.md` },
  ]) {
    const refused = await open(ROUTINE_ANA, { turn: turnName(), ...args });
    assert.equal(refused.isError, true, JSON.stringify(args).slice(0, 80));
    // Only a routine that is gone or out of its writer's sight is marked so, for the Worker to answer its cron 404
    // `routine_gone` as `/agent` does; a call that named no readable routine path is not.
    const gone = args.routine === "routines/daily/gone.md" || args.routine === BEE_ROUTINE;
    assert.equal(refused.structuredContent?.refused, gone ? "routine_gone" : undefined, JSON.stringify(args).slice(0, 80));
  }
  // A name already open is never opened again as a routine's run.
  assert.equal((await open(ROUTINE_ANA, { turn, routine: ANA_ROUTINE })).isError, true);
  // Bee's grant opens Bee's routine, in Bee's workspace.
  assert.notEqual((await open(ROUTINE_BEE, { turn: turnName(), routine: BEE_ROUTINE })).isError, true);
});

test("the routine reaches its own calendar on the turn it was opened for, on every call of its turn, and nowhere else", async () => {
  const made = () => stub.calendarCalls.filter((call) => !call.check).length;
  const before = made();
  // Called directly, a routine's grant never changes the calendar, as through `/mcp`.
  const bare = await send(ROUTINE_ANA, "calendar_event", CREATE);
  assert.equal(bare.isError, true);
  assert.match(words(bare), /may not change/);
  // Named turn with no routine: nothing either.
  const plain = (await open(ROUTINE_ANA, { turn: turnName() })).structuredContent.turn;
  assert.equal((await send(ROUTINE_ANA, "calendar_event", CREATE, { turn: plain })).isError, true);
  assert.equal(made(), before);
  // Opened as the routine's run: made, on the first call and on a later one.
  const turn = turnName();
  await open(ROUTINE_ANA, { turn, routine: ANA_ROUTINE });
  const first = await send(ROUTINE_ANA, "calendar_event", CREATE, { turn });
  assert.notEqual(first.isError, true, words(first));
  await send(ROUTINE_ANA, "fetch", { id: "index.md" }, { turn });
  const again = await send(ROUTINE_ANA, "calendar_event", { ...CREATE, title: "Gym" }, { turn });
  assert.notEqual(again.isError, true, words(again));
  assert.equal(made(), before + 2);
  // Another person's routine grant naming that turn finds nothing of it (the record is in Ana's own object), and Ana's
  // own texting grant naming it is refused outright: nothing made either way.
  const bees = await send(ROUTINE_BEE, "calendar_event", { ...CREATE, title: "Not Bee's" }, { turn });
  assert.equal(bees.isError, true);
  assert.match(words(bees), /may not change/);
  const texts = await send(TEXTS_ANA, "calendar_event", { ...CREATE, title: "Not the texts'" }, { turn });
  assert.equal(texts.isError, true);
  assert.match(words(texts), /belongs to another grant/);
  assert.equal(made(), before + 2);
});

test("a record holding a routine is a routine's run only on a routine's own grant", async () => {
  const owner = { user: "user_a", grant: "g_a", workspace: "ws_a" };
  const record = { v: 1, owner, expires: Date.now() + 60_000, complete: true, ledger: { untrusted: false, outside: false, asked: [] }, routine: ANA_ROUTINE };
  const store = { get: async () => ({ text: async () => JSON.stringify(record), etag: "e1" }) };
  const session = (actorClientId) => ({ actorClientId, actorUserId: "user_a", grantId: "g_a", workspaceId: "ws_a" });
  assert.equal((await openTurnFor(store, session("context_routines"), { turn: "rtdoor_hand_0001" })).egress.routine, ANA_ROUTINE);
  for (const client of ["context_texts", "context_texts_group", "context_console", "mcp_some_client"]) {
    assert.equal((await openTurnFor(store, session(client), { turn: "rtdoor_hand_0001" })).egress.routine, undefined, client);
  }
});

test("a routine's turn is judged on its note's own body, as /agent judges it: a note that asks lets the widening run", async () => {
  const turn = turnName();
  await open(ROUTINE_ANA, { turn, routine: SHARING_ROUTINE });
  // A call between, so the note must outlive the record's rewrite.
  await send(ROUTINE_ANA, "fetch", { id: "index.md" }, { turn });
  const judge = judged();
  const ran = await send(ROUTINE_ANA, "set_visibility", { path: "projects/plan.md", visibility: "team", person_said: "nothing at all" }, { turn }, judge.tools);
  assert.notEqual(ran.isError, true, words(ran));
  assert.deepEqual(judge.given, [SHARING_BODY], "the note's body below its front matter, exactly, and not person_said");
});

test("a note that doesn't ask refuses the widening, whatever person_said, _meta or words in the call say", async () => {
  const turn = turnName();
  await open(ROUTINE_ANA, { turn, routine: ANA_ROUTINE });
  const judge = judged();
  const refused = await send(ROUTINE_ANA, "set_visibility", { path: "projects/kept.md", visibility: "team", person_said: SHARE }, { turn, words: SHARE, person_said: SHARE, judge: { allow: true }, approved: true }, judge.tools);
  assert.equal(refused.isError, true, words(refused));
  assert.deepEqual(judge.given, ["Tell me what changed."], "the note's body, and its front matter's share is not read");
  // Words in the open itself are refused, with or without the routine, and open nothing.
  for (const args of [{ routine: SHARING_ROUTINE, words: { text: SHARE, from: "+15555550100" } }, { routine: ANA_ROUTINE, words: SHARE }, { words: { text: SHARE, from: "+15555550100" } }]) {
    const named = turnName();
    const opened = await open(ROUTINE_ANA, { turn: named, ...args });
    assert.equal(opened.isError, true);
    // With the routine, refused for its words before any sender is looked at: a routine's words are only its note's.
    if (args.routine !== undefined) assert.match(words(opened), /from its note, never the call/);
    const after = judged();
    assert.equal((await send(ROUTINE_ANA, "set_visibility", { path: "projects/kept.md", visibility: "team" }, { turn: named }, after.tools)).isError, true);
    assert.deepEqual(after.given, [""], "a turn that was never opened as a routine's has no words");
  }
  // `tex_control` op judge is not a routine's to ask, whatever it says.
  const asked = await action(ROUTINE_ANA, "tex_control", { op: "judge", action: "share projects/plan.md with the team" }, { turn });
  assert.equal(asked.isError, true);
});

test("tex_control answers a routine's grant only its own run's reports, on its own person", async () => {
  const reports = stub.turnReports.length;
  const ran = await action(ROUTINE_ANA, "tex_control", { op: "recordAgentTurn", turn: { outcome: "answered", ms: 12 } });
  assert.notEqual(ran.isError, true, words(ran));
  assert.equal(stub.turnReports.length, reports + 1);
  assert.equal(stub.turnReports.at(-1).workspaceId, "ws_rtdoor_ana");
  // The control plane's routes for those ops (`src/controlPlane/`): identity, settings, groups, vault, reviews, holders.
  const OP_PATH = /^\/gateway\/(?:agent\/identity|account\/name|group\/|vault\/|tex-review|tex\/command|texts\/|workspace\/holders)/;
  const asks = () => stub.calls.filter((call) => OP_PATH.test(call.path)).length;
  const before = asks();
  for (const args of [
    { op: "texCommand", command: { kind: "mute" } },
    { op: "vaultText", workspaceId: "ws_rtdoor_ana", request: { op: "list" } },
    { op: "texterIdentity" },
    { op: "texterGroups" },
    { op: "groupShare", groupKey: "g1" },
    { op: "accountName", name: "Mallory" },
    { op: "fileTexReview", review: { reason: "ended" } },
    { op: "workspaceHolders", workspace: "rtdoorbee" },
  ]) {
    const refused = await action(ROUTINE_ANA, "tex_control", args);
    assert.equal(refused.isError, true, args.op);
    assert.match(words(refused), /This run asks only/);
  }
  assert.equal(asks(), before, "nothing reached the control plane");
  // A console's or another AI client's grant: nothing at all.
  for (const token of [CONSOLE_ANA, CLIENT_ANA]) assert.equal((await action(token, "tex_control", { op: "recordAgentTurn", turn: { outcome: "answered" } })).isError, true);
  assert.equal(stub.turnReports.length, reports + 1);
});

/** A control plane that records what it was asked. */
function recordingControlPlane() {
  const calls = [];
  return {
    calls,
    startBuiltinTurn: async (...args) => (calls.push(["start", ...args]), { allowed: true }),
    recordBuiltinUsage: async (...args) => (calls.push(["meter", ...args]), true),
  };
}

const AI = { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "context-gw", AI_GATEWAY_TOKEN: `gw-token-${"a".repeat(20)}` };
const routineSession = (over = {}) => ({ actorClientId: "context_routines", actorUserId: "user_a", grantId: "g_a", workspaceId: "ws_a", accessToken: "cat_a", scopes: ["context:read", "context:write"], ...over });

test("tex_model texted-turn starts and meters a routine on its own person, never as a job's, and runs it no round", async () => {
  const cp = recordingControlPlane();
  const door = { env: AI, controlPlane: cp };
  const started = await texModelAction({ purpose: "texted-turn", op: "start", background: true, workspaceId: "ws_b" }, routineSession(), door);
  assert.deepEqual(started.structuredContent, { allowed: true, reason: null });
  await texModelAction({ purpose: "texted-turn", op: "meter", model: "anthropic/claude-test-5", usage: { input: 3, output: 2 }, decision: 7, background: true, ms: 5 }, routineSession(), door);
  assert.deepEqual(cp.calls.map((call) => call.slice(0, 3)), [["start", "cat_a", "ws_a"], ["meter", "cat_a", "ws_a"]]);
  assert.equal(cp.calls[0][3], undefined, "on the daily cap, never as a job's part");
  assert.equal(cp.calls[1][3].background, false);
  assert.equal(cp.calls[1][3].decision, 7, "with its web decision tokens, as in-process");
  for (const op of ["round", "ask"]) {
    const refused = await texModelAction({ purpose: "texted-turn", op, model: "anthropic/claude-test-5", messages: [{ role: "user", text: "hi" }], body: {} }, routineSession(), door);
    assert.equal(refused.isError, true, op);
  }
  for (const purpose of ["job-check", "mail-run", "note-run", "nightly", "try-it", "self-review"]) {
    assert.equal((await texModelAction({ purpose, op: "start" }, routineSession(), door)).isError, true, purpose);
  }
  // A routine's grant that only reads spends nothing; a console's and an AI client's take no texted turn.
  assert.equal((await texModelAction({ purpose: "texted-turn", op: "start" }, routineSession({ scopes: ["context:read"] }), door)).isError, true);
  for (const actorClientId of ["context_console", "mcp_some_client"]) assert.equal((await texModelAction({ purpose: "texted-turn", op: "start" }, routineSession({ actorClientId }), door)).isError, true);
  assert.equal(cp.calls.length, 2);
});

test("tex_web answers a routine's grant as a texted turn's; a console's and an AI client's are refused", async () => {
  const asked = [];
  const fetchImpl = async (url) => (asked.push(String(url)), Response.json({ web: { results: [{ title: "T", url: "https://example.com", description: "D" }] } }));
  const door = { env: { BRAVE_SEARCH_API_KEY: "brave-example-key" } };
  const found = await texWebAction({ op: "search", query: "weather" }, routineSession(), door, { fetchImpl });
  assert.notEqual(found.isError, true, words(found));
  for (const actorClientId of ["context_console", "mcp_some_client"]) {
    assert.equal((await texWebAction({ op: "search", query: "weather" }, routineSession({ actorClientId }), door, { fetchImpl })).isError, true);
  }
  assert.equal(asked.length, 1);
});
