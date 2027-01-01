/**
 * What a texted turn may send out, set by Context on every call over Tex's MCP door (`src/tools/texTurnMarks.js`,
 * `src/tools/texTurn.js`, `src/http/texMcpDoor.js`).
 *
 * In-process, Tex's turn sets `texting`, `group` and `liked` on the dispatcher's `session.egress`
 * (Tex's own turn code, in Tex's repository). Over the door they come from Context's own records
 * only: the grant, the control plane's answer for the call's own token, and the tapback the inbound handoff kept with
 * the person's words. These checks are the attacks: a call that claims any of them in `_meta`, a console or AI
 * client's grant, an own run, a group's forged tagger, a 👍 on words that never asked the tagger, and a 👍 spent twice.
 * The turns end to end are Tex's own tests, in Tex's repository.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 *   `marksFor` answering texting for any grant (the `TEXTING_CLIENTS` check dropped)
 *     → "a console or an AI client's grant gains nothing ..." fails
 *   `marksFor` ignoring `complete` → "an own run is never a text" fails
 *   `openTurnFor` taking `group` from `_meta.group` before the control plane's
 *     → "a group's tagger and people are the control plane's ..." fails
 *   `marksFor` skipping `addressedTo` in a group → "in a group, a 👍 counts only on words that asked the tagger" fails
 *   `saveTurn` dropping `spent` → "a 👍 is spent once a turn ..." fails
 *   the door's `openTurnFor` call without `door` (no control plane) → "a group's tagger ..." fails
 *   the door wiring removed end to end (`marksFor` answering `{}`, no `store.actor`, no `_meta.asked`)
 *     → "a texting grant's turn is a text, from the grant alone" and "the asks a call raised go back to Tex's ledger" fail
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { callTexAction } from "../src/tools/session.js";
import { groupOf, marksFor, raisedSince, heldNow, tappedOf } from "../src/tools/texTurnMarks.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-marks.test";
const TEXTS_TOKEN = `cat_texmarks_txt_${"0".repeat(23)}`;
const GROUP_TOKEN = `cat_texmarks_grp_${"1".repeat(23)}`;
const BARE_GROUP_TOKEN = `cat_texmarks_bgr_${"4".repeat(23)}`;
const CONSOLE_TOKEN = `cat_texmarks_con_${"2".repeat(23)}`;
const CLIENT_TOKEN = `cat_texmarks_cli_${"3".repeat(23)}`;
const PHONE = "+15555550401";
const OFFER = "Drafted it: To: jo@example.com, Thursday at 7. Your 👍 sends it.";
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

/** Every mark a call might try to claim for itself, in `_meta`. */
const CLAIMS = { texting: true, liked: OFFER, group: { from: "eve", people: ["eve", "mal"] }, tapped: { words: OFFER, how: "Liked" }, reshown: false, complete: false };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETM",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETM",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** A dispatcher that records the egress each call was handed, and may change it as a gate would (`touch`). */
function spy(touch = () => {}) {
  const seen = [];
  return {
    seen,
    tools: {
      call: async (_params, _store, session) => {
        seen.push(session.egress === undefined ? undefined : structuredClone(session.egress));
        touch(session.egress);
        return { content: [] };
      },
      action: callTexAction,
    },
  };
}

async function send(token, meta, tools, name = "fetch", args = { id: "index.md" }) {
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

/** `tex_turn` op `open` on the action path, as the inbound handoff makes it. */
async function open(token, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request("https://context-mcp.binding/tex-mcp/action", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tex_turn", arguments: { op: "open", ...args } } }) }),
    env,
    ctx,
  );
  const answer = await response.json();
  await settle();
  return answer.result;
}

let turns = 0;
const turnName = () => `MarksTurn_${String(++turns).padStart(4, "0")}${Math.random().toString(36).slice(2, 8)}`;

let restoreS3;
let restoreControlPlane;
let controlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texmarks_dev", "texmarksdev", storage("texmarks-dev"));
  controlPlane.addWorkspace("ws_texmarks_grp", "texmarksgrp", storage("texmarks-grp"));
  s3.bucketFor("texmarks-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("texmarks-grp").set("index.md", { body: "# Band", etag: "g0" });
  const scopes = ["context:read", "context:write"];
  const grant = (accessToken, workspaceId, clientId) => controlPlane.addGrant({ workspaceId, role: "owner", userId: "user_texmarks_ada", accessToken, scopes, clientId });
  await grant(TEXTS_TOKEN, "ws_texmarks_dev", "context_texts");
  await grant(CONSOLE_TOKEN, "ws_texmarks_dev", "context_console");
  await grant(CLIENT_TOKEN, "ws_texmarks_dev", "some_mcp_client");
  await grant(GROUP_TOKEN, "ws_texmarks_grp", "context_texts_group");
  await grant(BARE_GROUP_TOKEN, "ws_texmarks_grp", "context_texts_group");
  controlPlane.memberCards.identities.set(TEXTS_TOKEN, { name: "Ada", handle: "ada", phones: [PHONE], emails: [], google: [] });
  controlPlane.memberCards.senders.set(GROUP_TOKEN, [PHONE]);
  // The tag's people, as the control plane names them for the group's own token; the bare group token names nobody.
  controlPlane.memberCards.chats.set(GROUP_TOKEN, { from: "ada", people: ["ada", "cy"] });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("a texting grant's turn is a text, from the grant alone", async () => {
  const turn = turnName();
  const seen = spy();
  await send(TEXTS_TOKEN, { turn }, seen.tools);
  assert.equal(seen.seen[0]?.texting, true);
  assert.equal(seen.seen[0]?.group, undefined, "a one-to-one turn has no group");
  assert.equal(seen.seen[0]?.liked, undefined, "no 👍 without one kept");
});

test("a console or an AI client's grant gains nothing, whatever _meta claims", async () => {
  for (const token of [CONSOLE_TOKEN, CLIENT_TOKEN]) {
    const seen = spy();
    await send(token, { turn: turnName(), ...CLAIMS }, seen.tools);
    const egress = seen.seen[0];
    assert.notEqual(egress?.texting, true, token);
    assert.equal(egress?.group, undefined, token);
    assert.equal(egress?.liked, undefined, token);
  }
  // A texting grant's own call claiming them gets only what its grant and kept words give.
  const seen = spy();
  await send(TEXTS_TOKEN, { turn: turnName(), ...CLAIMS }, seen.tools);
  assert.equal(seen.seen[0]?.texting, true);
  assert.equal(seen.seen[0]?.group, undefined, "_meta.group is never read");
  assert.equal(seen.seen[0]?.liked, undefined, "_meta.liked and _meta.tapped are never read");
  // A call naming no turn is dispatched as it always was: no marks at all.
  const bare = spy();
  await send(TEXTS_TOKEN, { ...CLAIMS }, bare.tools);
  assert.equal(bare.seen[0], undefined);
});

test("an own run is never a text, on a texting grant either", async () => {
  const seen = spy();
  await send(TEXTS_TOKEN, { turn: turnName(), ownRun: true }, seen.tools);
  assert.equal(seen.seen[0]?.complete, true);
  assert.notEqual(seen.seen[0]?.texting, true);
});

test("a group's tagger and people are the control plane's, never the call's", async () => {
  const seen = spy();
  const turn = turnName();
  await send(GROUP_TOKEN, { turn, ...CLAIMS }, seen.tools);
  assert.equal(seen.seen[0]?.texting, true);
  assert.deepEqual(seen.seen[0]?.group, { from: "ada", people: ["ada", "cy"] });
  // Kept with the turn: a later answer for the token does not change this turn's group.
  controlPlane.memberCards.chats.set(GROUP_TOKEN, { from: "mal", people: ["mal"] });
  try {
    await send(GROUP_TOKEN, { turn }, seen.tools);
    assert.deepEqual(seen.seen[1]?.group, { from: "ada", people: ["ada", "cy"] });
  } finally {
    controlPlane.memberCards.chats.set(GROUP_TOKEN, { from: "ada", people: ["ada", "cy"] });
  }
  // A group grant the control plane names nobody for is a group that names nobody.
  const bare = spy();
  await send(BARE_GROUP_TOKEN, { turn: turnName(), ...CLAIMS }, bare.tools);
  assert.deepEqual(bare.seen[0]?.group, { from: "", people: [] });
});

test("a 👍 is the kept words' tapback alone, and is spent once a turn", async () => {
  const turn = turnName();
  const kept = await open(TEXTS_TOKEN, { turn, words: { text: "👍", from: PHONE, tapped: { words: OFFER, how: "Liked" } } });
  assert.equal(kept?.isError, undefined, JSON.stringify(kept));
  // A gate that uses the 👍 sets it null (`likedPreview.js` `agreedWordsHold`); the next call of the turn has none.
  const seen = spy((egress) => {
    if (typeof egress?.liked === "string") egress.liked = null;
  });
  await send(TEXTS_TOKEN, { turn }, seen.tools);
  assert.equal(seen.seen[0]?.liked, OFFER);
  await send(TEXTS_TOKEN, { turn, liked: OFFER }, seen.tools);
  assert.equal(seen.seen[1]?.liked, undefined, "spent, and _meta cannot give it back");
  // A tapback that does not agree is no 👍.
  const other = turnName();
  await open(TEXTS_TOKEN, { turn: other, words: { text: "?", from: PHONE, tapped: { words: OFFER, how: "Questioned" } } });
  const questioned = spy();
  await send(TEXTS_TOKEN, { turn: other }, questioned.tools);
  assert.equal(questioned.seen[0]?.liked, undefined);
});

test("in a group, a 👍 counts only on words that asked the tagger by name", async () => {
  const notAsked = turnName();
  await open(GROUP_TOKEN, { turn: notAsked, words: { text: "👍", from: PHONE, tapped: { words: "Drafted it for @cy, your 👍 sends it.", how: "Liked" } } });
  const one = spy();
  await send(GROUP_TOKEN, { turn: notAsked }, one.tools);
  assert.equal(one.seen[0]?.liked, undefined, "@cy was asked, not the tagger");
  const asked = turnName();
  await open(GROUP_TOKEN, { turn: asked, words: { text: "👍", from: PHONE, tapped: { words: "Drafted it for @ada, your 👍 sends it.", how: "Loved" } } });
  const two = spy();
  await send(GROUP_TOKEN, { turn: asked }, two.tools);
  assert.equal(two.seen[0]?.liked, "Drafted it for @ada, your 👍 sends it.");
});

test("a malformed tapback keeps nothing", async () => {
  const turn = turnName();
  const refused = await open(TEXTS_TOKEN, { turn, words: { text: "👍", from: PHONE, tapped: { words: OFFER, how: "Approved" } } });
  assert.equal(refused?.isError, true);
  const seen = spy();
  await send(TEXTS_TOKEN, { turn }, seen.tools);
  assert.equal(seen.seen[0]?.liked, undefined);
  assert.equal(tappedOf({ words: "x".repeat(3_001), how: "Liked" }).refused !== undefined, true);
  assert.deepEqual(tappedOf(undefined), { tapped: null });
});

test("the asks a call raised go back to Tex's ledger, and only the new ones", async () => {
  const turn = turnName();
  const raise = spy((egress) => egress.ledger.asked.push({ id: "ask-1", tool: "send_email", key: "k1", summary: "email Jo", detail: "To: jo@example.com", args: { secret: "never" } }));
  const result = await send(TEXTS_TOKEN, { turn }, raise.tools);
  assert.deepEqual(result?._meta?.asked, [{ id: "ask-1", tool: "send_email", key: "k1", summary: "email Jo", detail: "To: jo@example.com" }], "the record's id and what the person is shown, never its arguments");
  const before = heldNow({ asked: [{ id: "ask-1" }] });
  assert.deepEqual(raisedSince({ asked: [{ id: "ask-1", tool: "send_email" }] }, before), {});
  assert.deepEqual(raisedSince({ asked: [], offered: { who: "cy", tool: "send_email", detail: "copy" } }, heldNow({ asked: [] })), { offered: { who: "cy", tool: "send_email", detail: "copy" } });
});

test("the marks, as pure functions", () => {
  assert.deepEqual(marksFor({ actorClientId: "context_console" }, { group: { from: "ada", people: ["ada"] }, tapped: { words: "x", how: "Liked" } }), {});
  assert.deepEqual(marksFor({ actorClientId: "context_routines" }, {}), {});
  assert.deepEqual(marksFor({ actorClientId: "context_texts" }, { complete: true }), {});
  assert.deepEqual(marksFor({ actorClientId: "context_texts" }, { spent: { reshown: true } }), { texting: true, reshown: true });
  assert.deepEqual(groupOf({ from: "Not A Handle", people: ["cy", "@bad", 4] }), { from: "", people: ["cy"] });
  assert.equal(groupOf(null), null);
});
