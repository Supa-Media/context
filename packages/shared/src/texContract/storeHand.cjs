/**
 * Handing a group chat's Tex store to the Tex object that runs the chat: the calls, shared by the two sides
 * (Context's `apps/mcp/src/texStore/handOut.js` answers them, Tex's the chat store in its own repository makes them).
 *
 * Tex posts each to `STORE_HAND_PATH` on the `TexMcp` binding with the chat's own grant in `Authorization`, the call in
 * `x-tex-call` as every store call is (`texStoreWire.cjs`), naming in `to` the id of the `TexChat` object that asks:
 *
 * - `hand_out`: the store holds writes back and answers the list of everything it holds, and `hand`, this try's name,
 *   which every later call says. For `HAND_MS` at most. 409 `busy` while one of its routines runs: ask again later.
 *   409 `handed`, with that try's `hand`, when this very object already has the store: its copy is the chat's.
 * - `hand_page` `{after}` and `hand_ledger` `{after}`: its notes, and its ledger's rows, a page at a time.
 * - `hand_done`: the copy is proved whole and stored, and the object already holds or answers calls at
 *   `CHAT_STORE_PATH`, since the writes held back reach it before this call's own answer does. From here every call to the store is passed on to the object, at
 *   `CHAT_STORE_PATH` plus the call's own path. Refused with 409 once `HAND_MS` has passed: the copy is then thrown away.
 * - `hand_cancel`: the copy failed; the store takes writes again.
 */
"use strict";

const STORE_HAND_PATH = "/tex-mcp/store-hand";
const CHAT_STORE_PATH = "/store";
const HAND_OPS = Object.freeze(["hand_out", "hand_page", "hand_ledger", "hand_done", "hand_cancel"]);
const HAND_MS = 30_000;

module.exports = { STORE_HAND_PATH, CHAT_STORE_PATH, HAND_OPS, HAND_MS };
