/**
 * The built-in jobs' folders (`ask: "jobs"`), asked once per read-only tool call (gateway object overload,
 * 2026-12-09, `projects/gateway-do-overload`). An `orient` asked the workspace's object which folder does each job
 * four to six times in one call (the survey, each area block, the routine brief, the bot cards), and the answer
 * cannot change while a call that writes nothing runs. A call that may write asks every time, as before.
 *
 * Only where `CONTEXT_BATCH_READS` covers the workspace (`http/batchReads.js`, `store.batchReads`) and the call is
 * one of `READ_ONLY_CALLS` (`store.readOnlyCall`, set by `http/mcpRoute.js`). A failed ask is not kept.
 */

/** MCP calls that write no note, folder or row: `callOf`'s names (`mcp/mcpEntryPoint.js`). */
export const READ_ONLY_CALLS = new Set(["tools/call:orient", "tools/call:fetch", "tools/call:search"]);

const KEPT = Symbol("jobsAsked");

/** `ask()`'s answer, from the first ask of this call where the call qualifies, else asked again. */
export async function jobsOnce(store, request, ask) {
  if (request?.ask !== "jobs" || Object.keys(request).length !== 1 || store?.batchReads !== true || store?.readOnlyCall !== true) return await ask();
  const kept = store[KEPT];
  // A copy each time: a caller that changes its answer does not change the next one's.
  if (kept !== undefined) return structuredClone(await kept);
  const asking = ask();
  Object.defineProperty(store, KEPT, { value: asking, enumerable: false, writable: true, configurable: true });
  try {
    return structuredClone(await asking);
  } catch (error) {
    store[KEPT] = undefined;
    delete store[KEPT];
    throw error;
  }
}
