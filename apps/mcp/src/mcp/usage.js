/**
 * Usage reporting to the control plane, and the `waitUntil` wrapper deferred
 * work goes through. Moved verbatim out of `src/index.js`.
 */

import { countTokens, requestText, responseParts } from "./tokens.js";
import { TEX_CLIENTS } from "../search/quality.js";
import { MACHINE_RUN_CLIENT_ID } from "../tools/machineRun.js";

/**
 * The metrics one tool call is worth.
 *
 * Every call is an `mcp.tool_call`. Two tools are additionally counted as the
 * thing they are, because those are the figures the product is judged on: a
 * search, and a note written.
 *
 * **The tool's name is never what is reported** — it is matched against this
 * table and the *metric* is sent. That is the difference between counting how
 * busy the gateway is and keeping a record of what people do in their
 * contexts, and it is why this is a lookup rather than a passthrough.
 */
const USAGE_METRICS_BY_TOOL = new Map([
  ["search", ["search.query"]],
  ["search_notes", ["search.query"]],
  ["write_note", ["note.write"]],
  ["save_context", ["note.write"]],
  ["submit_form", ["note.write"]],
]);

/**
 * One connection opening, counted once per request that opens one.
 *
 * Not a count of *people*, and the dashboard says so: a client that
 * reconnects on every call reports every time. The distinct-contexts figure
 * (`usageActiveDaily`) is the one that answers "how many workspaces are in use",
 * and this one answers "how much connecting is going on", which is a different
 * and also useful question.
 */
export function reportSessionUsage(store, workspaceId) {
  if (typeof store?.reportUsage !== "function") return;
  if (typeof workspaceId !== "string" || workspaceId === "") return;
  try {
    store.reportUsage([{ metric: "mcp.session", workspaceId }]);
  } catch {
    // As in `reportToolUsage`: a counter may not fail a request by any route.
  }
}

/**
 * That this connection just fetched our tool list. `orient` then names only
 * the tool changes after this moment (`tools/news.js`). Fire and forget, like
 * the counters: it may never fail the listing it describes.
 */
export function reportToolsListed(store) {
  if (typeof store?.reportToolsListed !== "function") return;
  try {
    store.reportToolsListed();
  } catch {
    // Bookkeeping only.
  }
}

/**
 * Clients whose tool calls are not a person's AI client calling: the app itself, Tex (counted as texting), and a
 * Tex job running on the person's computer (`tools/machineRun.js`), which runs for the person who texted it.
 */
const NOT_A_CALLER = new Set(["context_console", MACHINE_RUN_CLIENT_ID, ...TEX_CLIENTS]);

/**
 * That this call was a person's own AI client calling a tool, for the Context usage source's `called`
 * (`usage/mark.js`). The app and Tex are not callers; a legacy shared-token session has no person.
 */
export function markCaller(store) {
  const clientId = store?.actor?.clientId;
  if (typeof clientId !== "string" || clientId === "" || NOT_A_CALLER.has(clientId)) return;
  if (typeof store.markPersonActive !== "function") return;
  try {
    store.markPersonActive("called");
  } catch {
    // A mark may not fail a tool call by any route.
  }
}

export function reportToolUsage(store, toolName, workspaceId, pending) {
  markCaller(store);
  if (typeof store?.reportUsage !== "function") return;
  if (typeof workspaceId !== "string" || workspaceId === "") return;
  const events = [{ metric: "mcp.tool_call", workspaceId }];
  for (const metric of USAGE_METRICS_BY_TOOL.get(toolName) ?? []) {
    events.push({ metric, workspaceId });
  }
  try {
    if (pending) pending.push(...events);
    else store.reportUsage(events);
  } catch {
    // `reportUsage` already swallows its own rejection; this catches a
    // synchronous throw from a host that refuses deferral in an unexpected
    // way. A counter must not be able to fail a tool call by any route.
  }
}

/**
 * Premium usage analytics for one tool call: tokens in and out, the call, a
 * failure, images and writes, by the grant's agent and the model.
 *
 * Built lazily, inside the deferred report, so tokenizing never delays the
 * answer. What leaves the gateway is counts, ids it already holds, a model
 * string and a method word; never the arguments or the answer themselves.
 * Whether the workspace is Premium is the control plane's to decide.
 *
 * `result` is null when the dispatch threw.
 */
export function reportBoundaryUsage(store, session, workspaceId, params, result, events = []) {
  if (typeof store?.reportUsage !== "function") return;
  const clientId = session?.actorClientId;
  // A legacy shared-token session has no agent to attribute to.
  if (typeof workspaceId !== "string" || !workspaceId || typeof clientId !== "string" || clientId === "") {
    if (events.length) {
      try {
        store.reportUsage(events);
      } catch {
        // Legacy callers have no hourly breakdown.
      }
    }
    return;
  }
  const base = {
    workspaceId,
    clientId,
    ...(typeof session.actorUserId === "string" ? { userId: session.actorUserId } : {}),
    ...(typeof store.usageModel === "string" ? { model: store.usageModel } : {}),
  };
  const build = async () => {
    const response = responseParts(result);
    const [sent, returned] = await Promise.all([
      countTokens(requestText(params)),
      countTokens(response.text),
    ]);
    const failed = result === null || result?.isError === true;
    // The person's MCP tokens, by account, for the staff console's People page (`observability/callCounts.js`).
    try {
      store.countPersonUse?.("tokens", "in", sent.count);
      store.countPersonUse?.("tokens", "out", returned.count);
    } catch {
      // Counting never fails a report.
    }
    const hourly = [
      { ...base, metric: "mcp.request_tokens", method: sent.method, count: sent.count },
      { ...base, metric: "mcp.response_tokens", method: returned.method, count: returned.count },
      { ...base, metric: failed ? "mcp.failed_calls" : "mcp.calls", method: "count", count: 1 },
      { ...base, metric: "mcp.images", method: "count", count: response.images },
    ];
    if (!failed && (USAGE_METRICS_BY_TOOL.get(params?.name) ?? []).includes("note.write")) {
      hourly.push({ ...base, metric: "note.write", method: "count", count: 1 });
    }
    // Zero is not an event: the control plane reads a missing count as one.
    return { events, hourly: hourly.filter((event) => event.count > 0) };
  };
  try {
    // Send the tool counters and the breakdown in one request. Tokenization
    // can fail independently, so keep the counters even in that case.
    store.reportUsage(() => build().catch(() => ({ events })));
  } catch {
    // As in `reportToolUsage`.
  }
}

/**
 * Run one tool call and report what crossed the boundary, whatever happened:
 * a refusal and a throw still cost the agent the tokens it reads. `run` gets a
 * `routed` object and sets `routed.workspaceId` to the context the call reached,
 * so a call is attributed once, there, even a move that touches two.
 */
export async function measuredCall(store, session, params, run) {
  // Per call, never per isolate or session. A move may count both workspaces.
  const routed = { workspaceId: session?.workspaceId, events: [] };
  let result;
  try {
    result = await run(routed);
  } catch (error) {
    reportBoundaryUsage(store, session, routed.workspaceId, params, null, routed.events);
    throw error;
  }
  reportBoundaryUsage(store, session, routed.workspaceId, params, result, routed.events);
  return result;
}

export function deferredWork(work) {
  if (typeof work !== "function") return work;
  return {
    then(resolve, reject) {
      return Promise.resolve().then(work).then(resolve, reject);
    },
  };
}
