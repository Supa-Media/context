/**
 * `tex_ledger` (`src/tools/texLedger.js`): Tex reaches a chat's ledger through Context's door, not by holding the
 * store's `texLedger`. These call the Tex service's door (`callTexAction`) the way Tex's ledger client does: one
 * `tex_ledger` call per ledger method, with the group named as Tex names it, and prove: the ledger reached is exactly
 * the one `store.texLedger(group)` answers for the session's own store (the person's own, or a group chat the store was
 * built for), never another workspace's or another chat's; only the ledger methods Tex's call sites use are callable,
 * and `wipe`, `chats` or a prototype name are refused; a model's tool call never reaches it; every answer survives a
 * JSON trip whole; and a ledger's refusal comes back with its own name and message.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `OPS[a.op] ?? { method: a.op, args: ["chat"] }` in place of the `Object.hasOwn` allow-list: "only the methods
 *    Tex uses are callable" fails (`wipe` ran).
 * 2. `ledgerOf` answering `store.texLedger(null)` whatever `group` names: "a group chat the store was not built for
 *    is no ledger at all" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { MAX_READS, TEX_LEDGER_METHODS, texLedgerAction } from "../src/tools/texLedger.js";
import { withTexRouting } from "../src/store/texRouting.js";
import { texLedger } from "../src/texStore/ledger.js";
import { durableSql } from "./texStoreFixture.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const GROUP = "a".repeat(64);
const OTHER_GROUP = "b".repeat(64);
const session = (workspaceId = "ws_a") => ({ workspaceKind: "personal", role: "owner", workspaceId, actorUserId: `u_${workspaceId}`, actorClientId: "context_texts", scope: "private", scopes: [] });

/** Every owner's object, each with a ledger of its own, shared across the stores built over them (one deployment). */
function deployment() {
  const objects = new Map();
  const texStore = (owner) => {
    if (!objects.has(owner)) {
      const ledger = texLedger(durableSql());
      // The rounds, frozen modules and warm prefix kept beside the ledger, as the wire's client has them (`texStoreWire.cjs`).
      const warm = new Map();
      Object.assign(ledger, { keepWarm: async (chat, data) => void warm.set(chat, data), warmOf: async (chat) => warm.get(chat) ?? null, warmUsed: async () => {} });
      objects.set(owner, { ledger });
    }
    return objects.get(owner);
  };
  const storeFor = (workspaceId, chats = []) => withTexRouting(createMemoryStore(), { workspaceId, chats, texStore });
  return { objects, texStore, storeFor };
}

const text = (id, at, words) => ({ v: 1, id, at, kind: "text", event: "text", from: { kind: "person" }, text: words });

/** One `tex_ledger` call as Tex's ledger client makes it, `group` named as it names it: the answer's structured data. */
const ledgerCall = (store, who, group, args) => callTexAction({ name: "tex_ledger", arguments: { ...args, group } }, store, who);

/** The value of a call that answered one, or a throw with the ledger's own name, message and code. */
async function ledgerValue(store, who, group, args) {
  const result = await ledgerCall(store, who, group, args);
  if (result?.isError === true) {
    const failed = result.structuredContent?.error ?? {};
    const error = new Error(typeof failed.message === "string" ? failed.message : String(result.content?.[0]?.text ?? ""));
    error.name = typeof failed.name === "string" ? failed.name : "Error";
    if (typeof failed.code === "string") error.code = failed.code;
    throw error;
  }
  return result?.structuredContent?.value;
}

/** The ledger's methods, as Tex's client asks them: `open` names the methods a chat's ledger has, or null for none. */
const opened = async (store, who, group = null) => (await ledgerCall(store, who, group, { op: "open" })).structuredContent;

/** A chat's ledger as Tex's client calls it: each method one `tex_ledger` call, named as the call sites name them. */
const ledgerOf = (store, who, group = null) => ({
  append: (chat, entries) => ledgerValue(store, who, group, { op: "append", chat, entries }),
  read: (chat, options) => ledgerValue(store, who, group, { op: "read", chat, options }),
  oldest: (chat) => ledgerValue(store, who, group, { op: "oldest", chat }),
  keepWarm: (chat, data) => ledgerValue(store, who, group, { op: "keep_warm", chat, data }),
  warmOf: (chat) => ledgerValue(store, who, group, { op: "warm_of", chat }),
  warmUsed: (chat) => ledgerValue(store, who, group, { op: "warm_used", chat }),
});

test("the door answers what store.texLedger answers: the same entries, the same refusals, the same shape", async () => {
  const { storeFor, texStore } = deployment();
  const store = storeFor("ws_a");
  const ledger = ledgerOf(store, session("ws_a"));
  assert.deepEqual((await opened(store, session("ws_a"))).methods.slice().sort(), ["append", "keepWarm", "oldest", "prepend", "read", "warmOf", "warmUsed"], "the methods the ledger has, and no others");
  const added = await ledger.append("texts", [text("t1", 1_000, "hi"), text("t2", 2_000, "there")]);
  assert.deepEqual(added, { added: 2, seq: 2, kinds: ["text"] });
  const direct = texStore("person:ws_a").ledger.read("texts", { before: Number.MAX_SAFE_INTEGER, limit: 1 });
  assert.deepEqual(await ledger.read("texts", { before: Number.MAX_SAFE_INTEGER, limit: 1 }), direct, "a read is the ledger's own answer");
  assert.deepEqual(await ledger.read("texts"), texStore("person:ws_a").ledger.read("texts"), "a read with no options reads as before");
  assert.deepEqual(await ledger.oldest("texts"), { id: "t1", at: 1_000 });
  assert.equal(await ledger.oldest("never"), null);
  await ledger.keepWarm("texts", { day: "2026-11-28", body: { messages: [] } });
  assert.deepEqual(await ledger.warmOf("texts"), { day: "2026-11-28", body: { messages: [] } });
  assert.equal(await ledger.warmUsed("texts"), undefined, "a method that answers nothing answers nothing");
  // The ledger's own refusal, by its name and words, as the store's client threw it.
  await assert.rejects(ledger.append("texts", [{ id: "x", kind: "nonsense" }]), (error) => error.name === "TexObjectRefused" && /kind this ledger does not keep/.test(error.message));
  await assert.rejects(ledger.read("not a chat!"), (error) => error.name === "TexObjectRefused");
});

test("every answer survives a JSON trip whole, as over the service binding", async () => {
  const { storeFor } = deployment();
  const store = storeFor("ws_a");
  await texLedgerAction(store, { op: "append", chat: "texts", entries: [text("t1", 1_000, "hi")] }, session("ws_a"));
  for (const args of [{ op: "open" }, { op: "read", chat: "texts", options: { slim: true } }, { op: "oldest", chat: "texts" }, { op: "oldest", chat: "none" }, { op: "warm_used", chat: "texts" }]) {
    const result = await texLedgerAction(store, args, session("ws_a"));
    assert.deepEqual(JSON.parse(result.content[0].text), JSON.parse(JSON.stringify(result.structuredContent)), args.op);
  }
});

test("a group chat the store was built for is its own ledger, and one it was not built for is no ledger at all", async () => {
  const { storeFor, texStore } = deployment();
  const groupStore = storeFor("ws_a", [GROUP]);
  const group = ledgerOf(groupStore, session("ws_a"), GROUP);
  await group.append("chat", [text("g1", 1_000, "group words")]);
  assert.equal(texStore(`chat:${GROUP}`).ledger.read("chat").entries.length, 1, "written to the chat's own object");
  assert.equal(texStore("person:ws_a").ledger.read("chat").entries.length, 0, "never to the person's");
  assert.equal((await opened(groupStore, session("ws_a"), OTHER_GROUP)).methods, null, "another chat's key opens nothing");
  assert.equal((await opened(storeFor("ws_a"), session("ws_a"), GROUP)).methods, null, "a person's store does not reach a group's ledger");
  const refused = await texLedgerAction(storeFor("ws_a"), { op: "read", group: GROUP, chat: "chat" }, session("ws_a"));
  assert.equal(refused.isError, true);
  assert.equal(texStore(`chat:${GROUP}`).ledger.read("chat").entries.length, 1);
  // Not a string, not null: no ledger, as `store.texLedger` would answer for such a name.
  for (const odd of [7, { key: GROUP }, [GROUP], true]) assert.equal((await texLedgerAction(groupStore, { op: "open", group: odd }, session("ws_a"))).structuredContent.methods, null, JSON.stringify(odd));
});

test("read_many is several reads of the same ledger in one call, each answered as its own read, never another chat's", async () => {
  // Sabotage: answer `read_many` from `store.texLedger(null)` whatever `group` names and the other chat's read below
  // gets the person's ledger; drop the per-read catch and one refused read fails the whole call.
  const { storeFor, texStore } = deployment();
  const groupStore = storeFor("ws_a", [GROUP]);
  const group = ledgerOf(groupStore, session("ws_a"), GROUP);
  await group.append("chat", [text("g1", 1_000, "group words"), text("g2", 2_000, "more")]);
  const options = { before: Number.MAX_SAFE_INTEGER, limit: 1 };
  const answers = (await ledgerCall(groupStore, session("ws_a"), GROUP, { op: "read_many", reads: [{ chat: "chat", options }, { chat: "not a chat!" }, { chat: "chat" }] })).structuredContent.value;
  assert.deepEqual(answers[0], { value: texStore(`chat:${GROUP}`).ledger.read("chat", options) });
  assert.ok(answers[1].error, "the refused read answers its own error");
  assert.deepEqual(answers[2], { value: texStore(`chat:${GROUP}`).ledger.read("chat") });
  // Too many, or none: refused whole, nothing read.
  const many = Array.from({ length: MAX_READS + 1 }, () => ({ chat: "chat" }));
  assert.equal((await ledgerCall(groupStore, session("ws_a"), GROUP, { op: "read_many", reads: many })).isError, true);
  assert.equal((await ledgerCall(groupStore, session("ws_a"), GROUP, { op: "read_many", reads: [] })).isError, true);
  // A chat the store was not built for, and a person's store asking for a group: no ledger, never the person's own.
  await ledgerOf(storeFor("ws_a"), session("ws_a")).append("chat", [text("p1", 1_000, "person's words")]);
  for (const [store, key] of [[groupStore, OTHER_GROUP], [storeFor("ws_a"), GROUP]]) {
    const answer = await texLedgerAction(store, { op: "read_many", group: key, reads: [{ chat: "chat" }] }, session("ws_a"));
    assert.equal(answer.isError, true);
    assert.equal(JSON.stringify(answer).includes("person's words"), false);
  }
});

test("another workspace's ledger is unreachable: an argument never names whose store", async () => {
  const { storeFor, texStore } = deployment();
  await ledgerOf(storeFor("ws_b"), session("ws_b")).append("texts", [text("b1", 1_000, "b's secret")]);
  const mine = ledgerOf(storeFor("ws_a"), session("ws_a"));
  assert.deepEqual((await mine.read("texts")).entries, [], "a's ledger holds none of b's");
  for (const args of [{ op: "read", chat: "texts", workspaceId: "ws_b" }, { op: "read", chat: "texts", owner: "person:ws_b" }, { op: "read", chat: "texts", group: "person:ws_b" }, { op: "read", chat: "texts", group: "../person:ws_b" }]) {
    const answer = await texLedgerAction(storeFor("ws_a"), args, session("ws_a"));
    assert.equal(JSON.stringify(answer).includes("b's secret"), false, JSON.stringify(args));
  }
  assert.equal(texStore("person:ws_b").ledger.read("texts").entries.length, 1);
  // A store with no Tex routing keeps no ledger: nothing to fall back on.
  assert.equal((await opened(createMemoryStore(), session("ws_a"))).methods, null);
  assert.equal((await opened({}, session("ws_a"))).methods, null);
});

test("only the methods Tex uses are callable: wipe, chats and a prototype's names are refused", async () => {
  const { storeFor, texStore } = deployment();
  const store = storeFor("ws_a");
  await texLedgerAction(store, { op: "append", chat: "texts", entries: [text("t1", 1_000, "keep me")] }, session("ws_a"));
  for (const op of ["wipe", "chats", "constructor", "__proto__", "toString", "hasOwnProperty", "keepRounds", "append ", "", null, 3]) {
    const answer = await texLedgerAction(store, { op, chat: "texts" }, session("ws_a"));
    assert.equal(answer.isError, true, `op ${JSON.stringify(op)} refused`);
  }
  assert.equal(texStore("person:ws_a").ledger.read("texts").entries.length, 1, "nothing was wiped");
  assert.equal(TEX_LEDGER_METHODS.includes("wipe") || TEX_LEDGER_METHODS.includes("chats"), false);
  // A method the ledger lacks is refused, never looked for elsewhere.
  const partial = { texLedger: () => ({ read: async () => ({ entries: [] }) }) };
  assert.deepEqual((await texLedgerAction(partial, { op: "open" }, session("ws_a"))).structuredContent.methods, ["read"]);
  assert.equal((await texLedgerAction(partial, { op: "append", chat: "texts", entries: [] }, session("ws_a"))).isError, true);
  assert.deepEqual((await opened(partial, session())).methods, ["read"], "the methods the ledger has, and only those");
});

test("open says whether the store keeps ledgers at all, and a refusal keeps its code", async () => {
  const { storeFor } = deployment();
  assert.deepEqual(await opened(storeFor("ws_a"), session("ws_a"), GROUP), { methods: null, keeps: true }, "keeps ledgers, none for that chat");
  assert.equal((await opened({}, session("ws_a"))).keeps, false, "a store with no texLedger keeps none");
  const failing = { texLedger: () => ({ read: async () => { const error = new Error("object gone"); error.name = "TexStoreUnavailable"; error.code = "STORAGE_UNAVAILABLE"; throw error; } }) };
  const refused = await ledgerCall(failing, session("ws_a"), null, { op: "read", chat: "texts" });
  assert.equal(refused.isError, true);
  assert.deepEqual(refused.structuredContent.error, { name: "TexStoreUnavailable", message: "object gone", code: "STORAGE_UNAVAILABLE" });
});

test("the model cannot reach tex_ledger: the dispatcher every model call takes does not know it", async () => {
  const { storeFor, texStore } = deployment();
  const store = storeFor("ws_a");
  await texLedgerAction(store, { op: "append", chat: "texts", entries: [text("t1", 1_000, "private")] }, session("ws_a"));
  const answer = await callToolForSession({ name: "tex_ledger", arguments: { op: "read", chat: "texts" } }, store, session("ws_a")).catch((error) => ({ thrown: error }));
  assert.ok(answer.thrown || answer.isError === true, "refused");
  assert.equal(JSON.stringify(answer.isError ? answer : {}).includes("private"), false, "nothing read");
  const legacy = await callToolForSession({ name: "tex_ledger", arguments: { op: "read", chat: "texts" } }, store, session("ws_a"), { legacy: true }).catch((error) => ({ thrown: error }));
  assert.ok(legacy.thrown || legacy.isError === true, "refused by the old names too");
  assert.equal(toolDefinitions().some((tool) => tool.name === "tex_ledger"), false, "never advertised");
  assert.equal(/tex_ledger/.test(readFileSync(new URL("../src/tools/dispatch.js", import.meta.url), "utf8")), false, "the dispatcher has no case for it");
  // The door does answer it, on the same store.
  const door = await callTexAction({ name: "tex_ledger", arguments: { op: "oldest", chat: "texts" } }, store, session("ws_a"));
  assert.deepEqual(door.structuredContent, { value: { id: "t1", at: 1_000 } });
  assert.equal(texStore("person:ws_a").ledger.read("texts").entries.length, 1);
});

// A slim read's leaving out is SQLite's work (`texStore/ledger.js`), so 2,000 entries' tool results are never held at once.
// Sabotage: drop `text` from the reply's list, or `keepArgs`'s branch, and this fails.
test("a slim read leaves out what it says, keeps a named tool's arguments and, asked, a reply's words", () => {
  const { texStore } = deployment();
  const ledger = texStore("person:ws_a").ledger;
  ledger.append("texts", [
    text("t1", 1_000, "hi"),
    { id: "tl1", at: 1_100, kind: "tool", name: "read_note", args: { path: "a.md" }, result: "long", ok: true },
    { id: "tl2", at: 1_200, kind: "tool", name: "browse", args: { url: "u" }, result: "long" },
    { id: "s1", at: 1_300, kind: "step", step: "members", args: { a: 1 } },
    { id: "s2", at: 1_400, kind: "step", step: "send" },
    { id: "r1", at: 1_500, kind: "reply", text: "hello", timing: { a: 1 }, version: "v", clean: true },
  ]);
  const read = (options) => ledger.read("texts", options).entries;
  const slim = read({ slim: true, keepArgs: ["browse"] });
  assert.deepEqual(slim.map((entry) => [entry.id, "args" in entry, "result" in entry, "timing" in entry, "version" in entry]), [
    ["t1", false, false, false, false],
    ["tl1", false, false, false, false],
    ["tl2", true, false, false, false],
    ["s1", false, false, false, false],
    ["s2", false, false, false, false],
    ["r1", false, false, false, false],
  ]);
  assert.equal(slim[0].text, "hi");
  assert.equal(slim[1].ok, true);
  assert.deepEqual([slim[5].text, slim[5].clean], [undefined, true]);
  assert.equal(read({ slim: true, replyWords: true }).at(-1).text, "hello");
  assert.equal(read({}).at(-1).text, "hello");
  // One kind and one step, each read from its own index, either way through the log.
  assert.deepEqual(read({ kinds: ["tool"], before: Number.MAX_SAFE_INTEGER }).map((entry) => entry.id), ["tl2", "tl1"]);
  assert.deepEqual(read({ kinds: ["step"], steps: ["members"], before: Number.MAX_SAFE_INTEGER, limit: 200 }).map((entry) => entry.id), ["s1"]);
  assert.deepEqual(read({ kinds: ["step"], steps: ["members", "send"] }).map((entry) => entry.id), ["s1", "s2"]);
  assert.deepEqual(read({ kinds: ["step"], steps: ["members"], since: 1_350 }), []);
  assert.deepEqual(read({ kinds: ["reply", "text"] }).map((entry) => entry.id), ["t1", "r1"]);
});
