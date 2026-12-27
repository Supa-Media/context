/**
 * `tex_group_read` (`src/tools/texGroupRead.js`): a person's own 1:1 Tex reads a group chat they are in. Proves: only the
 * 1:1 texting grant is answered; membership is asked on the caller's own token on every call, before anything is opened;
 * a chat they are not in, one they left and a failed ask are one refusal; what was said while someone here now was away
 * is left out; only texts, day summaries and guest names come back, by their named fields; a model's call never reaches it.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-12-25)
 *
 * 1. The list check dropped, or a failed ask read as a yes: "a chat they are not in, one they left ..." fails.
 * 2. Any grant answered: "only a person's own chat is answered" fails.
 * 3. The ledger read without its seal: "what was said while someone here now was away" fails.
 * 4. Entries passed whole, another kind let through, or a held draft kept: "only texts, day summaries ..." fails.
 * 5. An unreadable log said as none, or someone else's times left in: "a member's own times come back ..." fails.
 * 6. `edited` or `unsent` left out of a text's fields, or `quoted` let in: "an edited and a taken back text ..." fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { KINDS, TEX_GROUP_READ_ACTION, texGroupReadAction } from "../src/tools/texGroupRead.js";
import { texLedgerAction } from "../src/tools/texLedger.js";
import { toolVaultType } from "../src/tools/vaultType.js";
import { withTexRouting } from "../src/store/texRouting.js";
import { texLedger } from "../src/texStore/ledger.js";
import { browserOwner, groupBrowserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { durableSql } from "./texStoreFixture.mjs";

const MOVIE = "a".repeat(64);
const OTHERS = "b".repeat(64);
const TOKEN = "cat_fake_ana_0000000000000000000000";
const ana = { workspaceId: "ws_ana", actorUserId: "u_ana", actorClientId: "context_texts", accessToken: TOKEN, scopes: [] };
const T0 = Date.UTC(2026, 11, 1, 12);
const JOINED = T0 + 3_600_000;
const eid = (at) => `${at}-000001`;
const text = (at, words, extra = {}) => ({ id: `ev${at}`, eid: eid(at), kind: "text", event: "text", at, from: { kind: "person", name: "Bo", who: "9".repeat(64) }, people: "8".repeat(64), text: words, ...extra });

/** A chat's real ledger holding one of everything, over the test SQL. */
function chatLedger(chat, extra = []) {
  const ledger = texLedger(durableSql());
  ledger.append(chat, [
    text(JOINED + 1_000, "ScreenX at 7, row I", { surprise: "a field nobody named" }),
    text(JOINED + 2_000, "held back from the chat", { from: { kind: "tex" }, delivered: false, reason: "room" }),
    { id: "tool1", kind: "tool", at: JOINED + 3_000, name: "browse", args: { url: "https://cinema.example/cart" }, ok: true, ms: 1, result: "secret tool result" },
    { id: "think1", kind: "thinking", at: JOINED + 4_000, text: "secret thinking" },
    { id: "nums1", kind: "numbers", at: JOINED + 5_000, guests: [{ guest: "Guest 1", phone: "+15550100000" }], text: "numbers" },
    { id: "note1", kind: "note", at: JOINED + 5_500, text: "secret note" },
    { id: "name1", kind: "name", at: JOINED + 6_000, guest: "Guest 1", name: "Cy", by: "secret by", text: "named" },
    { id: "day-2026-12-05", kind: "day", at: JOINED + 7_000, day: "2026-12-05", text: "They picked a film." },
    ...extra,
  ]);
  return ledger;
}

function door({ groups = [{ key: MOVIE, name: "Movie Night" }], ledgers = { [MOVIE]: chatLedger(MOVIE), [OTHERS]: chatLedger(OTHERS) } } = {}) {
  const d = { asked: [], opened: [], groups };
  d.controlPlane = {
    async texterGroups(token, workspaceId) {
      d.asked.push({ token, workspaceId });
      if (d.groups instanceof Error) throw d.groups;
      return token === TOKEN && workspaceId === "ws_ana" ? d.groups : null;
    },
  };
  d.ledgerOf = (owner) => {
    d.opened.push(owner);
    return ledgers[owner.chat] ?? null;
  };
  return d;
}
const read = (group = MOVIE, options = { before: Number.MAX_SAFE_INTEGER }) => ({ op: "read", group, options });
const entriesOf = (result) => result.structuredContent.value.entries;

test("a member's own chat reads what was said, asked on their own token", async () => {
  const d = door();
  const result = await texGroupReadAction(read(), ana, d);
  assert.equal(result.isError, undefined, result.content[0].text);
  assert.ok(entriesOf(result).some((entry) => entry.text === "ScreenX at 7, row I" && entry.from.name === "Bo"));
  assert.deepEqual(d.asked, [{ token: TOKEN, workspaceId: "ws_ana" }]);
  assert.deepEqual(d.opened, [{ chat: MOVIE }]);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
});

test("a chat they are not in, one they left, an unknown one and a failed ask are one refusal, and nothing is opened", async () => {
  const d = door();
  const first = await texGroupReadAction(read(OTHERS), ana, d);
  const words = first.content[0].text;
  const refused = [first, await texGroupReadAction(read("c".repeat(64)), ana, d), await texGroupReadAction(read("not a key"), ana, d)];
  // A member reads, leaves, and the very next call is refused: no answer is kept from the call before.
  assert.equal((await texGroupReadAction(read(), ana, d)).isError, undefined);
  d.opened.length = 0;
  for (const groups of [[], null, "yes", [{ name: "Movie Night" }], new Error("control plane down")]) {
    d.groups = groups;
    refused.push(await texGroupReadAction(read(), ana, d));
  }
  refused.push(await texGroupReadAction(read(), { ...ana, accessToken: "cat_fake_someone_else" }, door()));
  refused.push(await texGroupReadAction(read(), { ...ana, accessToken: undefined }, door()));
  refused.push(await texGroupReadAction(read(), ana, {}));
  for (const result of refused) {
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, words);
  }
  assert.deepEqual(d.opened, []);
});

test("only a person's own chat is answered: never a group's grant, a routine's, a check-in's, the app's or none", async () => {
  for (const actorClientId of ["context_texts_group", "context_routines", "context_heartbeat", "context_console", "claude_code_fake", undefined]) {
    const d = door();
    assert.equal((await texGroupReadAction(read(), { ...ana, actorClientId }, d)).isError, true, String(actorClientId));
    assert.deepEqual([d.asked, d.opened], [[], []]);
  }
  assert.equal((await texGroupReadAction(read(), null, door())).isError, true);
});

test("only texts, day summaries and guest names come back, by their named fields, whatever is asked for", async () => {
  for (const options of [undefined, { before: Number.MAX_SAFE_INTEGER }, { kinds: ["tool", "thinking", "numbers", "note", "step", "text"] }, { kinds: ["tool"], steps: ["members"], keepArgs: ["browse"], ids: ["tool1"] }]) {
    const result = await texGroupReadAction({ op: "read", group: MOVIE, options }, ana, door());
    const all = JSON.stringify(result);
    for (const hidden of ["secret", "cinema.example", "+1555", "held back", "surprise", "9".repeat(64), "8".repeat(64)]) assert.ok(!all.includes(hidden), `${hidden} in ${all}`);
    assert.ok(entriesOf(result).every((entry) => KINDS.includes(entry.kind)));
  }
  // A ledger that ignores the kinds asked for still answers no more.
  const loose = { read: async () => ({ manifest: { secret: 1 }, entries: chatLedger(MOVIE).read(MOVIE, {}).entries }) };
  const result = await texGroupReadAction(read(), ana, door({ ledgers: { [MOVIE]: loose } }));
  assert.deepEqual(entriesOf(result).map((entry) => entry.kind).sort(), ["day", "name", "text"]);
  assert.ok(!JSON.stringify(result).includes("secret"));
});

test("what was said while someone here now was away is left out", async () => {
  const members = { id: "m1", kind: "step", at: JOINED, step: "members", ok: true, output: { snap: "s1", part: 0, of: 1, started: T0, members: { ["1".repeat(32)]: [[null, null]], ["2".repeat(32)]: [[JOINED, null]] }, releases: [] } };
  const ledgers = { [MOVIE]: chatLedger(MOVIE, [members, text(JOINED - 60_000, "said before Cy joined")]) };
  const words = JSON.stringify(await texGroupReadAction(read(), ana, door({ ledgers })));
  assert.ok(words.includes("ScreenX at 7"));
  assert.ok(!words.includes("before Cy joined"));
});

test("an edited and a taken back text come back with their marks, and without the older words they quote", async () => {
  const changed = (at, words, mark) => text(at, words, { replyTo: `ev${JOINED + 1_000}`, quoted: "the older words", ...mark });
  const ledgers = { [MOVIE]: chatLedger(MOVIE, [changed(JOINED + 8_000, "4 tickets", { edited: true }), changed(JOINED + 9_000, "", { unsent: true })]) };
  const result = await texGroupReadAction(read(), ana, door({ ledgers }));
  const marks = entriesOf(result).filter((entry) => entry.kind === "text").sort((a, b) => a.at - b.at).map(({ text: words, edited, unsent }) => ({ words, edited, unsent }));
  assert.deepEqual(marks, [
    { words: "ScreenX at 7, row I", edited: undefined, unsent: undefined },
    { words: "4 tickets", edited: true, unsent: undefined },
    { words: "", edited: undefined, unsent: true },
  ]);
  assert.ok(!JSON.stringify(result).includes("older words"));
});

const snapshot = (snap, at, part, of, extra = {}) => ({ id: `${snap}-${part}`, kind: "step", at, step: "members", ok: true, secret: "secret field", output: { snap, part, of, started: T0, members: { [String(part + 1).repeat(32)]: [[null, null]] }, releases: [], ...extra } });

test("a member's own times come back, and which of three the log was: none, whole or unreadable", async () => {
  const [ME, BO] = ["1".repeat(32), "2".repeat(32)];
  const members = async (ledger, member = ME) => (await texGroupReadAction({ op: "members", group: MOVIE, member }, ana, door({ ledgers: { [MOVIE]: ledger } }))).structuredContent?.value;
  assert.deepEqual(await members(chatLedger(MOVIE)), { log: "none" });
  const release = (to, id) => ({ id, by: BO, to, spans: [[T0, JOINED]], at: JOINED });
  const old = snapshot("s1", JOINED, 0, 1, { members: { [ME]: [[null, null]] } });
  const whole = [
    snapshot("s2", JOINED + 8_000, 0, 2, { members: { [ME]: [[null, JOINED + 1_500]] }, releases: [release(ME, "r00000001"), release(BO, "r00000002")] }),
    snapshot("s2", JOINED + 8_000, 1, 2, { members: { [BO]: [[null, null]] } }),
  ];
  const torn = snapshot("s3", JOINED + 9_000, 0, 2);
  const value = await members(chatLedger(MOVIE, [old, ...whole, torn]));
  assert.deepEqual(value, { log: "whole", started: T0, stays: [[null, JOINED + 1_500]], releases: [{ spans: [[T0, JOINED]], stopped: null }] }, "their own alone, by the newest whole snapshot");
  assert.ok(!/secret|ScreenX|\+1555/.test(JSON.stringify(value)) && !JSON.stringify(value).includes(BO), "no word of the chat, nobody else");
  // Someone the log doesn't have, and a call that names nobody.
  for (const member of ["3".repeat(32), null, { w: ME }]) assert.deepEqual(await members(chatLedger(MOVIE, whole), member), { log: "whole", started: T0, stays: null, releases: [] });
  // A log that is there and can't be read is said to be, never taken for none.
  const garbled = snapshot("s4", JOINED, 0, 1, { members: { [ME]: "torn" } });
  for (const steps of [[torn], [garbled]]) assert.deepEqual(await members(chatLedger(MOVIE, steps)), { log: "unreadable" });
  for (const read of [async () => { throw new Error("down"); }, () => { throw new Error("down"); }, async () => ({})]) assert.deepEqual(await members({ read }), { log: "unreadable" });
  const stranger = door({ groups: [] });
  assert.equal((await texGroupReadAction({ op: "members", group: MOVIE, member: ME }, ana, stranger)).isError, true);
  assert.deepEqual(stranger.opened, []);
  // A read never carries the log's steps, whatever kinds it names.
  const read_ = await texGroupReadAction({ op: "read", group: MOVIE, options: { kinds: ["step"], steps: ["members"] } }, ana, door({ ledgers: { [MOVIE]: chatLedger(MOVIE, whole) } }));
  assert.deepEqual(entriesOf(read_), []);
});

test("it only reads, and a model's tool call never reaches it", async () => {
  for (const op of ["append", "open", "read_many", undefined]) assert.equal((await texGroupReadAction({ ...read(), op }, ana, door())).isError, true);
  assert.equal((await texGroupReadAction(read(MOVIE, "all"), ana, door())).isError, true);
  const d = door();
  const params = { name: TEX_GROUP_READ_ACTION, arguments: read() };
  assert.equal((await callTexAction(params, {}, ana, d)).isError, undefined);
  const model = await callToolForSession(params, null, { ...ana, scope: "private" });
  assert.equal(model.isError, true);
  assert.ok(!toolDefinitions().some((tool) => tool.name === TEX_GROUP_READ_ACTION), "no model is ever shown it");
  assert.equal(d.opened.length, 1);
});

test("the person's own store still has no group ledger, so nothing can be written through it", async () => {
  const store = withTexRouting({ get: async () => null }, { workspaceId: "ws_ana", texStore: () => ({ ledger: chatLedger(MOVIE) }) });
  const opened = await texLedgerAction(store, { op: "open", group: MOVIE }, ana);
  assert.equal(opened.structuredContent.methods, null);
  assert.equal((await texLedgerAction(store, { op: "append", group: MOVIE, chat: MOVIE, entries: [] }, ana)).isError, true);
});

test("a person's browser and their group's never share a tag, and their own chat can't fill in the group's", async () => {
  const env = { GATEWAY_SECRET: "fake-secret-for-tests" };
  const mine = await browserOwner(env, "u_ana");
  const theirs = await groupBrowserOwner(env, { key: MOVIE, members: "d".repeat(64) });
  assert.notEqual(mine, theirs);
  const store = { env, actor: { userId: "u_ana", clientId: "context_texts" } };
  const fill = (owner) => toolVaultType(store, { do: "fill_card", browser: { provider: "browserbase", owner, holder: "11111111-1111-4111-8111-111111111111" }, arguments: {} }, { session: ana, binding: { fetch: async () => new Response("{}", { status: 500 }) } });
  assert.equal((await fill(theirs)).content[0].text, "Use their own browser.");
  assert.notEqual((await fill(mine)).content[0].text, "Use their own browser.");
});
