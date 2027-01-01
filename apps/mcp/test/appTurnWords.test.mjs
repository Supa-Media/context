/**
 * AN APP CHAT'S WORDS ARE KEPT ONLY AGAINST THE SENDS CONTEXT RECORDED AT ITS OWN DOOR (`src/http/appChatDoor.js`,
 * `src/http/appSendScan.js`, `src/tools/appSends.js`, `src/tools/texTurnWords.js`, `src/tools/texTurn.js`;
 * `docs/decisions/texting-assistant/tex-service.md`).
 *
 * The app's `send` reaches Tex only through Context's `/tex/app-chat`, on the console grant of the person who typed it.
 * The door mints the message's event id, hands it to Tex's Worker, and records the trimmed text's hash under it in the
 * person's own object as the body streams past. The turn's handoff then opens its turn on the person's texting grant
 * with `words: { text, from: "app:<userId>", sent }`; Context keeps them only when every message matches an unused,
 * unexpired record of that person, and marks each used. These checks are the attacks: no recorded send, a replayed
 * send, another person's send, a grant that is not the app chat's claiming app words, an expired record, words that
 * are not what was sent. Each one keeps no words, and the sharing judge refuses the widening, as before.
 */
/*
 * ## Sabotage record (2026-11-29; run as temporary local edits, each reverted)
 *
 *   `texTurnAction` taking app words without `claimAppSends` (treated as true)
 *     → "a turn answering several sends …", "no recorded send …", "a send is claimed once …", "another person's
 *       send …", "a grant that is not the app chat's …", "an expired record …" and "words that aren't what was sent …"
 *       fail
 *   `claimAppSends` not marking a record used
 *     → "a send is claimed once …" fails
 *   `claimAppSends` skipping the hash check
 *     → "words that aren't what was sent …" fails
 *   `claimAppSends` skipping the expiry check
 *     → "an expired record …" fails
 *   `appTurnGrant` without the texting client check
 *     → "a grant that is not the app chat's …" fails
 *   the door not passing the body through `sendScanner` (`recordingBody` returning the body as it is)
 *     → "a recorded send's words are kept …", "a send with pictures …", "a turn answering several sends …", "a send
 *       is claimed once …", "another person's send …", "a grant that is not the app chat's …" and "words that aren't
 *       what was sent …" fail
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker, { TexMcp } from "../src/index.js";
import { TEX_MCP_ACTION_PATH, TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { APP_CHAT_PATH } from "../src/http/appChatDoor.js";
import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { APP_SEND_TTL_MS } from "../src/tools/appSends.js";
import { scanBytes } from "../src/http/appSendScan.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-app-words.test";
const ANA = "k7m2q9x4b8n3c6v1";
const BEN = "p1w8e3r5t2y7u4i9";
const ANA_CONSOLE = `cat_appwords_anacon_${"0".repeat(20)}`;
const ANA_TEXTS = `cat_appwords_anatxt_${"1".repeat(20)}`;
const BEN_CONSOLE = `cat_appwords_bencon_${"2".repeat(20)}`;
const BEN_TEXTS = `cat_appwords_bentxt_${"3".repeat(20)}`;
const ANA_GROUP = `cat_appwords_anagrp_${"4".repeat(20)}`;
const ANA_MCP = `cat_appwords_anamcp_${"5".repeat(20)}`;
const SHARE = "share projects/share-one.md with the team";

/** Tex's Worker behind the gateway's `TEXTING` binding: it reads the body whole, as its route does, and keeps each call. */
const texCalls = [];
const texting = {
  appChat: async (call) => {
    const body = await new Response(call.body).text();
    texCalls.push({ eventId: call.eventId, body });
    return { status: 200, headers: [["content-type", "application/json"]], body: JSON.stringify({ msgId: call.eventId }) };
  },
};
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEXTING: texting };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEAW",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEAW",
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

/** One app chat call through the public Worker as `token`: its status, and the event id Tex's Worker was handed. */
async function appCall(token, body) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(new Request(`https://mcp.context.test${APP_CHAT_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), env, ctx);
  await response.text();
  await settle();
  return { status: response.status, eventId: texCalls.at(-1)?.eventId, passed: texCalls.at(-1)?.body };
}
const appSend = async (token, text, extra = {}) => (await appCall(token, { op: "send", text, ...extra })).eventId;

/** The real dispatcher, with a sharing judge that says yes to words asking to share and records what it was given. */
function judged() {
  const words = [];
  const judge = async (input) => (words.push(input.words), { allow: /share/.test(input.words) });
  return { words, tools: { call: (params, store, session, options) => ((session.sharingJudge = judge), callToolForSession(params, store, session, options)), action: callTexAction } };
}

/** A widening over the door's call path as `token`, in `turn`, answered by `tools`. */
async function widen(token, path, turn, tools) {
  const { ctx, settle } = createWorkerCtx();
  const params = { name: "set_visibility", arguments: { path, visibility: "team", person_said: SHARE }, _meta: { turn } };
  const response = await serveTexMcp(new Request(`https://context-mcp.binding${TEX_MCP_CALL_PATH}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) }), env, ctx, { tools });
  const answer = await response.json();
  await settle();
  return answer.result;
}

let turns = 0;
const turnName = () => `AppTurn_${String(++turns).padStart(4, "0")}${Math.random().toString(36).slice(2, 8)}`;
/**
 * Tex's handoff opening a turn with its words: one `tex_turn` action `open` over the bound door, as Tex's Worker sends
 * it. "kept" when the door opened that turn, "refused" otherwise; a door that answers non-OK throws, as the binding does.
 */
async function openTurn(token, { turn, text, from, sent }) {
  const words = { text, from, ...(Array.isArray(sent) ? { sent } : {}) };
  const response = await bound.fetch(new Request(`https://context-mcp.binding${TEX_MCP_ACTION_PATH}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_turn", arguments: { op: "open", turn, words } } }),
  }));
  if (!response.ok) throw new Error(`door answered ${response.status}`);
  const result = (await response.json())?.result;
  return result?.isError !== true && result?.structuredContent?.turn === turn ? "kept" : "refused";
}
const openApp = (token, { turn = turnName(), text, from = `app:${ANA}`, sent }) => openTurn(token, { turn, text, from, sent });

/** Whether a widening in `turn` on Ana's texting grant ran, and what the judge was handed. */
async function widened(turn, path) {
  const judge = judged();
  const result = await widen(ANA_TEXTS, path, turn, judge.tools);
  return { ran: result?.isError !== true, words: judge.words };
}

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_appwords_ana", "appwordsana", storage("appwords-ana"));
  controlPlane.addWorkspace("ws_appwords_ben", "appwordsben", storage("appwords-ben"));
  controlPlane.addWorkspace("ws_appwords_grp", "appwordsgrp", storage("appwords-grp"));
  const ana = s3.bucketFor("appwords-ana");
  ana.set("index.md", { body: "# Ana", etag: "a0" });
  for (let i = 0; i < 12; i += 1) ana.set(`projects/share-${i}.md`, { body: `# Share ${i}\n`, etag: `s${i}` });
  s3.bucketFor("appwords-ben").set("index.md", { body: "# Ben", etag: "b0" });
  s3.bucketFor("appwords-grp").set("index.md", { body: "# Band", etag: "g0" });
  const scopes = ["context:read", "context:write", "context:private"];
  const grant = (accessToken, workspaceId, userId, clientId) => controlPlane.addGrant({ workspaceId, role: "owner", userId, accessToken, scopes, clientId });
  await grant(ANA_CONSOLE, "ws_appwords_ana", ANA, "context_console");
  await grant(ANA_TEXTS, "ws_appwords_ana", ANA, "context_texts");
  await grant(ANA_MCP, "ws_appwords_ana", ANA, "some_mcp_client");
  await grant(BEN_CONSOLE, "ws_appwords_ben", BEN, "context_console");
  await grant(BEN_TEXTS, "ws_appwords_ben", BEN, "context_texts");
  await controlPlane.addGrant({ workspaceId: "ws_appwords_grp", role: "owner", userId: ANA, accessToken: ANA_GROUP, scopes, clientId: "context_texts_group", clientName: "Tex (group chats)" });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("a recorded send's words are kept for the turn that answers it, and the judge reads them", async () => {
  const id = await appSend(ANA_CONSOLE, `  ${SHARE}  `);
  assert.match(id, /^app:[0-9a-f]{16}$/, "Context minted the message's event id and handed it to Tex's Worker");
  const turn = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn, text: SHARE, sent: [{ id, text: SHARE }] }), "kept");
  const { ran, words } = await widened(turn, "projects/share-0.md");
  assert.equal(ran, true);
  assert.deepEqual(words, [SHARE], "exactly the recorded words, not person_said");
});

test("a send with pictures is passed on byte for byte, and its words are still recorded", async () => {
  const body = JSON.stringify({ op: "send", text: SHARE, pictures: ["A".repeat(300_000), "QUJD\"\\"], files: [{ name: "a\"}.txt", data: "QUJD" }] });
  const { status, eventId, passed } = await appCall(ANA_CONSOLE, body);
  assert.equal(status, 200);
  assert.equal(passed, body, "Tex's Worker read exactly what the app sent");
  const turn = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn, text: SHARE, sent: [{ id: eventId, text: SHARE }] }), "kept");
  assert.equal((await widened(turn, "projects/share-1.md")).ran, true);
});

test("a turn answering several sends keeps them joined, as the inbox joins them, and only when every one verifies", async () => {
  const first = await appSend(ANA_CONSOLE, "share projects/share-2.md");
  const second = await appSend(ANA_CONSOLE, "with the team");
  const turn = turnName();
  const sent = [{ id: first, text: "share projects/share-2.md" }, { id: second, text: "with the team" }];
  assert.equal(await openApp(ANA_TEXTS, { turn, text: "share projects/share-2.md\nwith the team", sent }), "kept");
  assert.deepEqual((await widened(turn, "projects/share-2.md")).words, ["share projects/share-2.md\nwith the team"]);
  // One of two never recorded: neither is kept, and the recorded one is still unspent.
  const third = await appSend(ANA_CONSOLE, "share projects/share-3.md");
  const forged = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn: forged, text: "share projects/share-3.md\nwith everyone", sent: [{ id: third, text: "share projects/share-3.md" }, { id: "app:00000000000000aa", text: "with everyone" }] }), "refused");
  assert.equal((await widened(forged, "projects/share-3.md")).ran, false);
  assert.equal(await openApp(ANA_TEXTS, { text: "share projects/share-3.md", sent: [{ id: third, text: "share projects/share-3.md" }] }), "kept");
});

test("no recorded send keeps no words: an id Context never minted, and a call that was not a send", async () => {
  const turn = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn, text: SHARE, sent: [{ id: "app:0123456789abcdef", text: SHARE }] }), "refused");
  const { ran, words } = await widened(turn, "projects/share-4.md");
  assert.equal(ran, false);
  assert.deepEqual(words, [""], "the judge is handed no words, whatever person_said says");
  // A `get` carries the same minted id, but nothing is recorded for it.
  const { eventId } = await appCall(ANA_CONSOLE, { op: "get", text: SHARE });
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id: eventId, text: SHARE }] }), "refused");
});

test("a send is claimed once: the same send replayed into another turn keeps nothing", async () => {
  const id = await appSend(ANA_CONSOLE, SHARE);
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id, text: SHARE }] }), "kept");
  const replay = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn: replay, text: SHARE, sent: [{ id, text: SHARE }] }), "refused");
  assert.equal((await widened(replay, "projects/share-5.md")).ran, false);
  // A turn name already open spends nothing: the send stays good for its own turn.
  const fresh = await appSend(ANA_CONSOLE, SHARE);
  const open = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn: open, text: "other", sent: [{ id: await appSend(ANA_CONSOLE, "other"), text: "other" }] }), "kept");
  assert.equal(await openApp(ANA_TEXTS, { turn: open, text: SHARE, sent: [{ id: fresh, text: SHARE }] }), "refused");
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id: fresh, text: SHARE }] }), "kept");
});

test("another person's send is never this person's words, by their id or under their name", async () => {
  const bens = await appSend(BEN_CONSOLE, SHARE);
  const turn = turnName();
  // Ben's send is recorded in Ben's object: Ana's grant finds nothing under that id.
  assert.equal(await openApp(ANA_TEXTS, { turn, text: SHARE, sent: [{ id: bens, text: SHARE }] }), "refused");
  assert.equal((await widened(turn, "projects/share-6.md")).ran, false);
  // Ana's grant naming Ben as the sender, of Ana's own send: refused too.
  const anas = await appSend(ANA_CONSOLE, SHARE);
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, from: `app:${BEN}`, sent: [{ id: anas, text: SHARE }] }), "refused");
  // Ben's own grant, Ana's send: refused; Ben's own send on his own grant: kept.
  assert.equal(await openApp(BEN_TEXTS, { text: SHARE, from: `app:${ANA}`, sent: [{ id: anas, text: SHARE }] }), "refused");
  assert.equal(await openApp(BEN_TEXTS, { text: SHARE, from: `app:${BEN}`, sent: [{ id: bens, text: SHARE }] }), "kept");
  // Ana's send was never spent by any of that.
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id: anas, text: SHARE }] }), "kept");
});

test("a grant that is not the app chat's keeps no app words: a group chat's, the console's, an MCP client's", async () => {
  for (const token of [ANA_GROUP, ANA_CONSOLE, ANA_MCP]) {
    const id = await appSend(ANA_CONSOLE, SHARE);
    assert.equal(await openApp(token, { text: SHARE, sent: [{ id, text: SHARE }] }), "refused", token.slice(0, 22));
    // The refusal spent nothing: the app chat's own grant still keeps it.
    assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id, text: SHARE }] }), "kept");
  }
  // App words with no messages named, or malformed ones, are refused before anything is read.
  for (const sent of [undefined, [], [{ id: "app:xyz", text: SHARE }], [{ id: "app:0123456789abcdef", text: 4 }], "app:0123456789abcdef"]) {
    assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent }), "refused", JSON.stringify(sent));
  }
});

test("an expired record keeps no words", async () => {
  const id = await appSend(ANA_CONSOLE, SHARE);
  const realNow = Date.now;
  const later = realNow() + APP_SEND_TTL_MS + 1_000;
  Date.now = () => later;
  try {
    const turn = turnName();
    assert.equal(await openApp(ANA_TEXTS, { turn, text: SHARE, sent: [{ id, text: SHARE }] }), "refused");
  } finally {
    Date.now = realNow;
  }
});

test("words that aren't what was sent keep nothing: another text, or the right texts joined wrong", async () => {
  const id = await appSend(ANA_CONSOLE, "what's on my calendar today?");
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id, text: SHARE }] }), "refused", "a text other than the one sent");
  assert.equal(await openApp(ANA_TEXTS, { text: SHARE, sent: [{ id, text: "what's on my calendar today?" }] }), "refused", "the sent text, but other words for the judge");
  // A failed claim spent nothing; the words it was sent with are kept.
  const turn = turnName();
  assert.equal(await openApp(ANA_TEXTS, { turn, text: "what's on my calendar today?", sent: [{ id, text: "what's on my calendar today?" }] }), "kept");
  assert.deepEqual((await widened(turn, "projects/share-7.md")).words, ["what's on my calendar today?"]);
  // A send longer than Tex's route takes is never recorded.
  const long = await appSend(ANA_CONSOLE, "x".repeat(4_001));
  assert.equal(await openApp(ANA_TEXTS, { text: "x".repeat(4_001), sent: [{ id: long, text: "x".repeat(4_001) }] }), "refused");
});

test("the door's reading of a body is JSON.parse's for every valid body, and nothing for any other", () => {
  const enc = (text) => new TextEncoder().encode(text);
  const read = (text, step = 3) => {
    const bytes = enc(text);
    const chunks = [];
    for (let i = 0; i < bytes.length; i += step) chunks.push(bytes.subarray(i, i + step));
    return [scanBytes([bytes]), scanBytes(chunks)];
  };
  for (const body of [
    JSON.stringify({ op: "send", text: ' hi "there" \\ é 😀 ', pictures: ['AB"', "C"], files: [{ name: 'a"}', data: "x" }], seen: { a: [1, { text: "no" }] } }),
    '{"text":"first","op":"send","text":"last"}',
    '{"op":"send","t\\u0065xt":"escaped key"}',
    '{ "op" : "send" , "n" : null , "b" : true , "x" : -1.5e3 , "text" : "spaced" }',
  ]) {
    const parsed = JSON.parse(body);
    for (const found of read(body)) assert.deepEqual({ op: found.op, text: found.text }, { op: parsed.op, text: parsed.text }, body.slice(0, 40));
  }
  for (const bad of ['{"op":"send"} x', "[1]", '\ufeff{"op":"send"}', '{"op":"send"', ""]) for (const found of read(bad)) assert.equal(found, null, bad);
  for (const found of read('{"op":"send","text":42}')) assert.equal(typeof found.text, "symbol", "a text that is no string is read as none");
});
