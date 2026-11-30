/**
 * Several calls to Context's door in one request (`apps/mcp/src/http/texMcpBatch.js`): how Tex's Worker sends the calls
 * one turn makes together, so the door resolves the token, opens the storage binding and opens and saves the turn once
 * for all of them instead of once each.
 *
 * `POST BATCH_PATH` on the `TexMcp` binding, the person's own grant token in `Authorization: Bearer`, body
 * `{ jsonrpc: "2.0", id, method: BATCH_METHOD, params: { calls, _meta } }`:
 *
 *   - `calls`: 1 to `MAX_BATCH_CALLS` entries, each `{ kind: "call", name, arguments, legacy? }` (a tool, as
 *     `/tex-mcp/call`), `{ kind: "action", name, arguments }` (a Tex action, as `/tex-mcp/action`) or
 *     `{ kind: "list", shape? }` (`tools/list`).
 *   - `_meta`: the batch's one turn meta (`turn`, `ownRun`, `mailTurn`, `search`), as a single call carries it.
 *
 * The answer is `{ result: { answers } }`, one per entry in order: `{ result }`, or `{ error: { status, code } }` with
 * the status and code that entry's single request would have been refused with. `not_batched` (400) means send that
 * call alone (a call to an outside service). A refusal of the whole request (no token, no read scope, a bad body) is
 * an HTTP status as on the single paths; a gateway without this path answers 404, and the caller sends each call alone.
 *
 * STREAMED ANSWERS (since 0.10.0). With `params.stream: true` the answer is `STREAM_CONTENT_TYPE` instead: one JSON
 * object per line, each entry's `{ at, result }` or `{ at, error: { status, code } }` as soon as that entry has
 * answered and what it marked on the turn is kept, in the order they finish (`at` is its index in `calls`), then
 * `{ done: true }` last. A fast call is never held back by a slow one beside it. A stream that ends without `done`
 * broke: an entry it did not answer may have run, so it is not sent again. A gateway older than 0.10.0 ignores
 * `stream` and answers the whole batch as JSON, so a caller reads the answer by its content type.
 */

"use strict";

const BATCH_PATH = "/tex-mcp/batch";
const BATCH_METHOD = "tools/batch";
const MAX_BATCH_CALLS = 16;
const NOT_BATCHED = "not_batched";
const STREAM_CONTENT_TYPE = "application/x-ndjson";

module.exports = { BATCH_PATH, BATCH_METHOD, MAX_BATCH_CALLS, NOT_BATCHED, STREAM_CONTENT_TYPE };
