/**
 * The Lab's read-only ledger door (`apps/mcp/src/tools/texLabLedger.js`): how `tex_dev` in Tex's Worker reads a
 * chat's history the Lab page shows its developer, the chats shared with developers and their group chats included,
 * which `tex_ledger` (the session's own store only) cannot reach.
 *
 * One action, `tex_lab_ledger`, one op, `read`: `{ op: "read", owner, chat, options }`. `owner` is `{ person }` (a
 * personal workspace's id, for that person's 1:1) or `{ chat }` (a group chat's 64-hex key); `chat` is the ledger's
 * name for it (`labLedgerChatOf`). The answer is `{ value }`, what the ledger's `read` answered. Tex's Worker may add
 * `said` (its standing review yeses) or `shares` (its live dev shares, `[{ key, sharedAt, until }]`), which the
 * control plane counts for the reach check; `shares`, when sent, is the whole list.
 *
 * Beside it, `tex_lab_counts` (`apps/mcp/src/tools/texLabCounts.js`, `tex_dev node_stats { all: true }`): counts
 * only, across every Tex chat, for a developer. `{ since, until, nodes, steps }` (the window in ms, at most 31 days,
 * and the step names to count by) answers `{ value: { chats, cut, unread, replies, waits, nodes, steps } }`: numbers
 * per named step (`{ runs, failed, turns?, ms }`, anything else under `other`), never a chat, an owner or a text.
 */

"use strict";

const { ONE_TO_ONE_CHAT } = require("./texStoreNames.cjs");

const TEX_LAB_LEDGER_ACTION = "tex_lab_ledger";
const TEX_LAB_COUNTS_ACTION = "tex_lab_counts";
const LAB_LEDGER_OPS = Object.freeze(["read"]);
const OWNER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const GROUP_KEY = /^[0-9a-f]{64}$/;

/** `{ person }` or `{ chat }`, exactly one, each a bounded id (a chat's a group key); null for anything else. */
function labLedgerOwner(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1) return null;
  const id = value[keys[0]];
  if (typeof id !== "string") return null;
  if (keys[0] === "person" && OWNER_ID.test(id)) return { person: id };
  if (keys[0] === "chat" && GROUP_KEY.test(id)) return { chat: id };
  return null;
}

/** The ledger's name for an owner's chat: the person's 1:1, or the group's key. */
function labLedgerChatOf(owner) {
  return owner?.person ? ONE_TO_ONE_CHAT : owner?.chat ?? null;
}

module.exports = { TEX_LAB_LEDGER_ACTION, TEX_LAB_COUNTS_ACTION, LAB_LEDGER_OPS, labLedgerOwner, labLedgerChatOf };
