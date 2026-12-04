/**
 * `tex_lab_counts` (`src/tools/texLabCounts.js`): `tex_dev node_stats { all: true }` counts every Tex chat's steps
 * here, and only numbers leave (Sayo through Billy, 2026-12-04: "Yes to staff counts-only stats across all chats":
 * runs, failed, timings, no message text). Proves: the control plane is asked on the session's own token before any
 * chat is opened, and any refusal or failure opens none; the answer holds no text, name, id, turn or step name a log
 * supplied (seeded chats carry a unique marker in each), only fixed keys and the names the caller passed; group chats
 * are read sealed, so a step from before someone joined is not counted; the counts are right.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-12-04)
 *
 * 1. `countAll` keeping each node run's `said` beside its counts: "no marker ... only fixed keys and the names
 *    passed" fails (the 1:1's said value shows).
 * 2. `countAll` naming a node not in `nodes` by its own name instead of `other`: the same test fails (the log's node
 *    name shows).
 * 3. The `texLabAllChats` answer not checked (any answer opens the chats): "a caller the control plane refuses ..."
 *    fails.
 * 4. Reading each chat unsealed (no `sealedLedger`): "a group chat is counted sealed" fails (front runs 4, not 3).
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { MAX_WINDOW_MS, MIN_WINDOW_MS, REFUSED, TEX_LAB_COUNTS_ACTION, texLabCountsAction } from "../src/tools/texLabCounts.js";
import { createTexDevMethods } from "../src/controlPlane/texDev.js";
import { texLedger } from "../src/texStore/ledger.js";
import { durableSql } from "./texStoreFixture.mjs";

const TOKEN = "cat_fake_developer_token_0000000000";
const session = { workspaceId: "ws_mine", actorUserId: "u_dev", actorClientId: "claude_code_fake", accessToken: TOKEN, scope: "private", scopes: [] };

// Unique markers in every text, name, id, turn, said value and unknown step name the seeded chats hold.
const M = {
  text: "LEAKMARK_TEXT_7f3a",
  reply: "LEAKMARK_REPLY_2b44",
  name: "LEAKMARK_NAME_91bc",
  person: "LEAKMARK_PERSON_ID_d1",
  said: "LEAKMARK_SAID_c0de",
  turnA: "LEAKMARK_TURN_a1",
  turnB: "LEAKMARK_TURN_b2",
  node: "LEAKMARK_NODE_5e5e",
  input: "LEAKMARK_INPUT_77aa",
  pre: "LEAKMARK_PREJOIN_0f0f",
  groupName: "LEAKMARK_CHATNAME_4d4d",
};
const MARKERS = Object.values(M);

const PERSON = { person: M.person };
const KEY = "c".repeat(64);
const GROUP = { chat: KEY };
const ADA = "a".repeat(32);
const CY = "e".repeat(32);
const T_START = Date.UTC(2026, 11, 1, 12);
const T_JOIN = T_START + 3_600_000;
const PRE = T_JOIN - 60_000;
const POST = T_JOIN + 60_000;

const NODES = ["front", "ask", "send"];
const STEPS = ["triage", "decide"];
const args = (extra = {}) => ({ since: T_START - 1000, until: T_START + 86_400_000, nodes: NODES, steps: STEPS, ...extra });

const node = (at, name, { ok = true, ms, output, turn } = {}) => ({ id: `n${at}`, kind: "step", at, step: "node", name, ok, ms, ...(turn ? { turn } : {}), input: { asked: M.input }, output });

function oneToOne() {
  const ledger = texLedger(durableSql());
  ledger.append("texts", [
    { id: "t1", kind: "text", at: T_START + 10, from: { kind: "person", name: M.name, who: M.person }, text: M.text },
    node(T_START + 20, "front", { ms: 100, output: { to: M.said, said: M.text }, turn: M.turnA }),
    node(T_START + 30, "front", { ms: 300, output: { outcome: "failed", why: M.text }, turn: M.turnA }),
    node(T_START + 40, M.node, { ms: 50, output: { when: [M.said] }, turn: M.turnA }),
    { id: "w1", kind: "step", at: T_START + 50, step: { name: "triage", ok: true, ms: 20, output: { to: M.said } } },
    { id: "w2", kind: "step", at: T_START + 60, step: "decide", ok: false, ms: 40, output: { outcome: M.said } },
    { id: "w3", kind: "step", at: T_START + 65, step: { name: "send", of: "delivery", ok: true, ms: 7 } },
    { id: "w4", kind: "step", at: T_START + 66, step: { name: M.node, ok: true, ms: 9 } },
    { id: "r1", kind: "reply", at: T_START + 70, text: M.reply, turn: M.turnA, timing: { waitMs: 900 } },
  ]);
  return ledger;
}

function groupChat() {
  const ledger = texLedger(durableSql());
  ledger.append(KEY, [
    { id: "ms1", kind: "step", at: T_JOIN, step: "members", ok: true, output: { snap: "s1", part: 0, of: 1, started: T_START, members: { [ADA]: [[null, null]], [CY]: [[T_JOIN, null]] }, releases: [] } },
    { id: "g0", kind: "text", at: PRE, from: { kind: "person", name: M.name }, text: M.pre, chatName: M.groupName },
    node(PRE + 1, "front", { ms: 5000, output: { to: M.pre }, turn: M.turnB }),
    node(POST, "front", { ms: 200, output: { to: M.said }, turn: M.turnB }),
    { id: "g2", kind: "reply", at: POST + 1, text: M.reply, timing: { waitMs: 1100 } },
  ]);
  return ledger;
}

/** A door whose control plane lists `owners` on TOKEN only, and which records each chat it opens. */
function door({ owners = [PERSON, GROUP], cut = false, plane = null } = {}) {
  const ledgers = new Map([[JSON.stringify(PERSON), oneToOne()], [JSON.stringify(GROUP), groupChat()]]);
  const asked = [];
  const opened = [];
  return {
    asked,
    opened,
    controlPlane: {
      async texLabAllChats(token) {
        asked.push(token);
        if (plane) return plane(token);
        return token === TOKEN ? { owners, cut } : null;
      },
    },
    ledgerOf(owner) {
      opened.push(owner);
      return ledgers.get(JSON.stringify(owner)) ?? null;
    },
  };
}

/** Every string in a value, keys included. */
function stringsOf(value, out = new Set()) {
  if (typeof value === "string") out.add(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsOf(v, out));
  else if (value !== null && typeof value === "object") for (const [k, v] of Object.entries(value)) (out.add(k), stringsOf(v, out));
  return out;
}

const FIXED_KEYS = ["value", "chats", "cut", "unread", "replies", "waits", "nodes", "steps", "runs", "failed", "turns", "ms", "other"];
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

test("counts every chat the control plane lists, and no marker, text, name or id leaves: only fixed keys and the names passed", async () => {
  const d = door();
  const result = await callTexAction({ name: TEX_LAB_COUNTS_ACTION, arguments: args() }, null, session, d);
  assert.equal(result.isError, undefined);
  const raw = JSON.stringify(result);
  for (const marker of MARKERS) assert.equal(raw.includes(marker), false, `marker ${marker} left the gateway`);
  assert.equal(raw.includes(KEY), false, "a chat key left the gateway");
  assert.equal(/LEAKMARK/.test(raw), false);
  const allowed = new Set([...FIXED_KEYS, ...NODES, ...STEPS]);
  // The MCP result's own wrapper keys and the JSON text of the same value.
  const value = result.structuredContent;
  assert.deepEqual(JSON.parse(result.content[0].text), value);
  for (const s of stringsOf(value)) assert.ok(allowed.has(s), `unexpected string in the answer: ${s.slice(0, 40)}`);
  assert.deepEqual(d.asked, [TOKEN]);
});

test("the counts are right: runs, failed, turns, times, other, Worker steps, replies and waits", async () => {
  const result = await texLabCountsAction(args(), session, door());
  const v = result.structuredContent.value;
  assert.equal(v.chats, 2);
  assert.equal(v.cut, false);
  assert.equal(v.unread, 0);
  assert.equal(v.replies, 2);
  assert.deepEqual([...v.waits].sort((a, b) => a - b), [900, 1100]);
  // front: 100 and 300 (failed) in the 1:1, 200 in the group after the join; the group's pre-join run is sealed.
  assert.equal(v.nodes.front.runs, 3);
  assert.equal(v.nodes.front.failed, 1);
  assert.equal(v.nodes.front.turns, 2);
  assert.deepEqual([...v.nodes.front.ms].sort((a, b) => a - b), [100, 200, 300]);
  assert.equal(median(v.nodes.front.ms), 200);
  assert.equal(Math.max(...v.nodes.front.ms), 300);
  assert.deepEqual(v.nodes.other, { runs: 1, failed: 0, ms: [50], turns: 1 });
  assert.deepEqual(v.steps.triage, { runs: 1, failed: 0, ms: [20] });
  assert.deepEqual(v.steps.decide, { runs: 1, failed: 1, ms: [40] });
  // A delivery, a members step and a Worker step not named are not counted; no node ran as ask or send.
  assert.deepEqual(Object.keys(v.steps).sort(), ["decide", "triage"]);
  assert.deepEqual(Object.keys(v.nodes).sort(), ["front", "other"]);
});

test("a group chat is counted sealed: a step from before someone in it now joined is not counted", async () => {
  const result = await texLabCountsAction(args(), session, door({ owners: [GROUP] }));
  const v = result.structuredContent.value;
  assert.equal(v.chats, 1);
  assert.deepEqual(v.nodes.front, { runs: 1, failed: 0, ms: [200], turns: 1 });
});

test("a caller the control plane refuses, or a failed ask, opens no chat and gets the one refusal", async () => {
  const cases = [
    { session: { ...session, accessToken: "cat_fake_other_token_000000000000" }, d: door() },
    { session, d: door({ plane: async () => null }) },
    { session, d: door({ plane: async () => { throw new Error("down"); } }) },
    { session, d: door({ plane: async () => ({ cut: false }) }) },
    { session: { ...session, accessToken: undefined }, d: door() },
  ];
  for (const c of cases) {
    const result = await texLabCountsAction(args(), c.session, c.d);
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, REFUSED);
    assert.deepEqual(c.d.opened, []);
  }
  // No control plane to ask (in-process): refused, nothing opened.
  const bare = door();
  delete bare.controlPlane;
  const result = await texLabCountsAction(args(), session, bare);
  assert.equal(result.content[0].text, REFUSED);
  assert.deepEqual(bare.opened, []);
});

test("a bad window or name list is refused before the control plane is asked", async () => {
  const bad = [
    args({ since: undefined }),
    args({ until: T_START - 2000 }),
    args({ until: T_START + MAX_WINDOW_MS + 1 }),
    // A window narrower than the floor: `waits` is each reply's own wait, so a one-second window over every chat
    // would answer when a person was texting rather than a statistic about many (`MIN_WINDOW_MS`).
    args({ since: T_START, until: T_START + 1000 }),
    args({ since: T_START, until: T_START + MIN_WINDOW_MS - 1 }),
    args({ nodes: undefined }),
    args({ nodes: ["front", "has space"] }),
    args({ nodes: ["other"] }),
    args({ steps: "triage" }),
  ];
  for (const a of bad) {
    const d = door();
    const result = await texLabCountsAction(a, session, d);
    assert.equal(result.isError, true);
    assert.deepEqual(d.asked, []);
    assert.deepEqual(d.opened, []);
  }
});

test("the list cut short and a chat that can't be read are said as a flag and a number, never named", async () => {
  const d = door({ owners: [PERSON, { person: "ws_broken" }, { chat: "not-a-key" }], cut: true });
  const broken = d.ledgerOf;
  d.ledgerOf = (owner) => (owner.person === "ws_broken" ? { read: async () => { throw new Error(M.text); } } : broken(owner));
  const result = await texLabCountsAction(args(), session, d);
  const v = result.structuredContent.value;
  assert.equal(v.cut, true);
  assert.equal(v.chats, 1);
  assert.equal(v.unread, 1);
  assert.equal(JSON.stringify(result).includes("ws_broken"), false);
  assert.equal(JSON.stringify(result).includes(M.text), false);
});

test("a model's tool call never reaches it", async () => {
  const result = await callToolForSession({ name: TEX_LAB_COUNTS_ACTION, arguments: args() }, {}, session);
  assert.equal(result.isError, true);
});

test("the control plane method answers owners only on ok, null for a refusal, garbage or a failure", async () => {
  const sent = [];
  const plane = (answer) => createTexDevMethods({ post: async (path, body) => (sent.push({ path, body }), typeof answer === "function" ? answer() : answer) });
  assert.deepEqual(await plane({ status: "ok", owners: [PERSON], cut: true }).texLabAllChats(TOKEN), { owners: [PERSON], cut: true });
  assert.deepEqual(sent[0], { path: "/gateway/tex/lab-all-chats", body: { accessToken: TOKEN } });
  assert.equal(await plane({ status: "refused" }).texLabAllChats(TOKEN), null);
  assert.equal(await plane({ status: "ok" }).texLabAllChats(TOKEN), null);
  assert.equal(await plane(null).texLabAllChats(TOKEN), null);
  assert.equal(await plane(() => { throw new Error("down"); }).texLabAllChats(TOKEN), null);
});

// The floor is a gate, not a shape: a window at it answers exactly as a wider one does.
test("a window exactly at the floor is counted, and the floor is an hour", async () => {
  assert.equal(MIN_WINDOW_MS, 3_600_000);
  const d = door();
  const result = await texLabCountsAction(args({ since: T_START, until: T_START + MIN_WINDOW_MS }), session, d);
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.value.chats, 2);
  assert.deepEqual(d.asked, [TOKEN]);
});
