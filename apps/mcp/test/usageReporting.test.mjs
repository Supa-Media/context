/**
 * WHAT THE GATEWAY TELLS THE CONTROL PLANE ABOUT ITS OWN TRAFFIC.
 *
 * The admin console needs to know how much the product is being used. The
 * gateway is the only thing that sees an MCP tool call, so it is the only
 * thing that can say. What it must not do is say *what the call was*: the
 * record of that already exists, in the customer's own bucket under
 * `.context/audit/`, and a second copy on our side built for our dashboards is the
 * first non-negotiable being spent on a chart.
 *
 * So the checks here are two questions, and neither is "does the counter
 * work":
 *
 * 1. **What crosses the wire?** A metric name from a fixed table and a
 *    workspace id this request already resolved a grant to. Not the tool's
 *    own name, not an argument, not a path, not a query string — asserted
 *    over the serialized request body, so a field added later is caught by
 *    the shape rather than by somebody remembering to look.
 *
 * 2. **Can it break a tool call?** No, by any route: a control plane that is
 *    down, that 500s, that hangs, or that refuses the report entirely must
 *    leave the answer exactly as it was. A search that worked but was not
 *    counted is a good outcome. A search that failed because a counter was
 *    down is not, and it is the failure mode a reporting hook invites.
 *
 * And one that is easy to get wrong and impossible to see: a **cross-context**
 * call is counted against the context it was routed to, not the one the client
 * happens to be connected to. Otherwise one tenant's figures silently include
 * another tenant's work.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted, with the counts as measured
 * rather than as expected — including the two that measured zero, because a
 * sabotage record that only lists the satisfying numbers is decoration.
 *
 *   `reportToolUsage` sending `toolName` instead of the mapped metric   4
 *   the tool name attached to the event as an extra field               2
 *   reporting against `session` rather than the routed `target`         1
 *   `reportUsage` awaited in the request path instead of deferred       1
 *   the `.catch()` removed from the deferred report                     0
 *   the workspace-id guard removed                                      0
 *   breakdown attributed to `session` instead of the routed target      1
 *   zero-count breakdown events sent rather than filtered               1
 *
 * **The last two are redundant defenses this harness cannot observe**, and
 * they are kept anyway, on the same reasoning `visible.js` gives for
 * `rankedVisibleTo` being unreachable by any end-to-end test and staying.
 *
 *  - The `.catch()` matters in the Workers runtime, where an unhandled
 *    rejection is a logged exception on a completed invocation. Here,
 *    `createWorkerCtx.settle` waits with `Promise.allSettled`, which handles
 *    every rejection by construction — so the harness is *more* forgiving than
 *    production and cannot show the difference.
 *  - The workspace-id guard cannot fire through the public surface at all:
 *    `session.js` refuses to build a session whose `workspaceId` is not a
 *    non-empty string, so there is no request shape that reaches it. It stays
 *    because what it prevents is a per-workspace metric being recorded with no
 *    workspace — a wrong number in the one direction nobody would think to
 *    check — and the cost of keeping it is a branch.
 */

import { FAMILY_COUNTERS, USAGE_COLUMNS } from "../../../packages/shared/src/usageMetrics.cjs";
import { notesOnObjects } from "./objectHomes.mjs";
import worker from "../src/index.js";
import {
  CONTROL_PLANE_ORIGIN,
  GATEWAY_SECRET,
  createControlPlaneStub,
  createS3Backend,
} from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const S3_ENDPOINT = "https://s3.example-usage.test";
const TOKEN = `cat_usage_${"0".repeat(28)}`;
const WS = "ws_usage";

/**
 * A manifest the privacy engine accepts. It used to say
 * `default_visibility: team`, which the parser refuses, and nothing noticed
 * because these checks only looked at the counters: every search here was
 * answered "access failed closed" and still counted. The timing checks below
 * need a search that actually runs, so it is a real manifest now.
 */
const PRIVACY_MANIFEST =
  "---\nrole: privacy-manifest\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  0-inbox: team\n\nnote_overrides:\n  # none\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

function s3Binding(bucket, key) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: `AKIAEXAMPLEEXAMPLE${key}`,
    secretAccessKey: `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLE${key}`,
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    status: "active",
  };
}

const objects = {};
/** Every Analytics Engine point the gateway wrote. */
const points = [];
function env(origin = CONTROL_PLANE_ORIGIN) {
  return { CONTROL_PLANE_URL: origin, GATEWAY_SECRET, USAGE_COUNTS: { writeDataPoint: (point) => points.push(point) }, ...objects };
}

function mcpRequest(body) {
  return new Request("https://gateway.test/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/** Every `/gateway/usage` body the gateway sent, in order. */
function usageBodies(controlPlane) {
  return controlPlane.calls
    .filter((call) => call.path === "/gateway/usage")
    .map((call) => call.body);
}

/** The product's own counters, as `{metric, workspaceId}`; the totals by client family apart. */
function reportedEvents({ families = false } = {}) {
  return points.flatMap(({ indexes, blobs, doubles }) =>
    USAGE_COLUMNS.filter((name, i) => doubles[i] > 0 && FAMILY_COUNTERS.includes(name) === families)
      .map((name) => ({ metric: families ? `${name}.${blobs[0]}` : name, workspaceId: indexes[0] })));
}

export async function runUsageReportingChecks(check) {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();

  controlPlane.addWorkspace(WS, "usage", s3Binding("usage-bucket", "AA"));
  controlPlane.addWorkspace("ws_other", "other", s3Binding("usage-other", "BB"));
  // The census is the tree's names, never the bucket's listing (`search/shards/listing.js`).
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, objects);
  await controlPlane.addGrant({
    accessToken: TOKEN,
    workspaceId: WS,
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_usage",
    userId: "user_usage",
    alsoMemberOf: [{ workspaceId: "ws_other", role: "editor" }],
  });

  const bucket = s3.bucketFor("usage-bucket");
  // Objects in the stub's own shape. These were bare strings, which the stub
  // serves as empty bodies, so no tool here had ever read a real note.
  bucket.set("index.md", { body: "# Usage\n\nA note about quokkas.\n", etag: "u1" });
  bucket.set("privacy.md", { body: PRIVACY_MANIFEST, etag: "u0" });
  const other = s3.bucketFor("usage-other");
  other.set("index.md", { body: "# Other\n\nAnother note about quokkas.\n", etag: "o1" });
  other.set("privacy.md", { body: PRIVACY_MANIFEST, etag: "o0" });

  async function call(name, args = {}, harness = createWorkerCtx()) {
    const response = await worker.fetch(
      mcpRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
      env(),
      harness.ctx,
    );
    await harness.settle();
    return response;
  }

  // -- what crosses the wire ---------------------------------------------

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    const response = await call("list_notes", {});
    check("a tool call is answered", response.status === 200);
    const events = reportedEvents();
    check(
      "and reported as one mcp.tool_call",
      events.length === 1 && events[0].metric === "mcp.tool_call",
    );
    check("against the context it ran in", events[0].workspaceId === WS);
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("search_notes", { query: "quokkas" });
    const metrics = reportedEvents().map((event) => event.metric);
    check(
      "a search reports both the call and the search",
      metrics.includes("mcp.tool_call") && metrics.includes("search.query"),
    );
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("write_note", {
      path: "0-inbox/usage-check.md",
      content: "# Usage check\n\nbody\n",
    });
    const metrics = reportedEvents().map((event) => event.metric);
    check(
      "a write reports both the call and the write",
      metrics.includes("mcp.tool_call") && metrics.includes("note.write"),
    );
  }

  // THE ONE THAT MATTERS. The report is built from a lookup table, so the
  // tool's own name and its arguments have no route into the request body.
  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("search_notes", {
      query: "my private diagnosis and the password hunter2",
      prefix: "2-areas/health",
    });
    const serialized = JSON.stringify([usageBodies(controlPlane), points]);
    check(
      "the query text never leaves the gateway",
      !serialized.includes("diagnosis") && !serialized.includes("hunter2"),
    );
    check("nor does a path the caller named", !serialized.includes("2-areas/health"));
    check("nor the tool's own name", !serialized.includes("search_notes"));

    // Asserted as an exact key set rather than a denylist, because the failure
    // mode is a *new* field arriving and a denylist cannot see one.
    const written = points;
    check(
      "a point carries a client family, a workspace and numbers, and nothing else",
      written.length > 0 && written.every((point) => Object.keys(point).sort().join(",") === "blobs,doubles,indexes" && /^(claude|chatgpt|codex|gemini|other|)$/.test(point.blobs.join()) && point.indexes.join() === WS && point.doubles.length === USAGE_COLUMNS.length && point.doubles.every(Number.isInteger)),
    );
    check("the control plane is sent the breakdown alone", usageBodies(controlPlane).every((body) => Object.keys(body).join(",") === "hourly"));
  }

  // -- search telemetry moved off Convex (SUPA-93, 2026-12-31) ------------
  //
  // The gateway writes search timing to Analytics Engine (`searchTelemetry.test.mjs` covers the point shape); it
  // must send neither `/gateway/search-timing` nor `/gateway/search-open` to the control plane any more.

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("search_notes", { query: "my private diagnosis and the password hunter2" });
    check(
      "a search sends no timing or open call to the control plane",
      !controlPlane.calls.some((c) => c.path === "/gateway/search-timing" || c.path === "/gateway/search-open"),
    );
    check("and the search still answers and is counted", reportedEvents().some((event) => event.metric === "search.query"));
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("read_note", { path: "index.md" });
    check(
      "reading a note sends no search-open call to the control plane",
      !controlPlane.calls.some((c) => c.path === "/gateway/search-open"),
    );
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("search_notes", { query: "quokkas", context: "@other" });
    check(
      "a cross-context search sends no timing or open call to the control plane",
      !controlPlane.calls.some((c) => c.path === "/gateway/search-timing" || c.path === "/gateway/search-open"),
    );
  }

  // -- cross-context attribution ------------------------------------------

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("list_notes", { context: "@other" });
    const events = reportedEvents();
    // Reported against the context the call was ROUTED to. Attributing it to
    // the connection's default would fold one tenant's work into another's
    // figures, invisibly and permanently.
    check(
      "a cross-context call is counted against the context it reached",
      events.length === 1 && events[0].workspaceId === "ws_other",
    );
  }

  // -- the Premium breakdown: tokens across the boundary -------------------

  const hourlyEvents = () => usageBodies(controlPlane).flatMap((body) => body.hourly ?? []);
  const hourlyOf = (metric) => hourlyEvents().filter((event) => event.metric === metric);

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    const response = await call("read_note", { path: "index.md" });
    const answer = (await response.json()).result;
    const sent = hourlyOf("mcp.request_tokens");
    const returned = hourlyOf("mcp.response_tokens");
    check("a call reports tokens in, once", sent.length === 1 && sent[0].count > 0);
    check("and tokens out, once", returned.length === 1 && returned[0].count > 0);
    check(
      "estimated from bytes, and labelled so",
      sent[0].method === "estimated" && returned[0].method === "estimated",
    );
    // The answer the client read is what was measured, not the note's size.
    const { countTokens, responseParts } = await import("../src/mcp/tokens.js");
    const expected = await countTokens(responseParts(answer).text);
    check("the response count is the answer's text, measured", returned[0].count === expected.count);
    check("one successful call", hourlyOf("mcp.calls").length === 1 && hourlyOf("mcp.failed_calls").length === 0);
    check(
      "attributed to the grant's agent and person, in the context it ran in",
      sent[0].clientId === "mcp_client_usage" && sent[0].userId === "user_usage" && sent[0].workspaceId === WS,
    );
    check("no model is claimed for an MCP client that named none", !("model" in sent[0]));
    check("zero counts are not sent", hourlyOf("mcp.images").length === 0);
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("search_notes", { query: "my private diagnosis hunter2", prefix: "2-areas/health" });
    const serialized = JSON.stringify([usageBodies(controlPlane), points]);
    check(
      "the breakdown carries no argument, path or tool name",
      !serialized.includes("hunter2") && !serialized.includes("2-areas/health") && !serialized.includes("search_notes"),
    );
    const keys = new Set(hourlyEvents().flatMap((event) => Object.keys(event)));
    check(
      "a breakdown event has exactly the agreed fields",
      [...keys].sort().join(",") === "clientId,count,method,metric,userId,workspaceId",
    );
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    // Refused before any handler runs: still costs the agent the refusal.
    await call("read_note", { context: 123 });
    check("a refused call is counted as failed", hourlyOf("mcp.failed_calls").length === 1);
    check("and its tokens are counted", hourlyOf("mcp.response_tokens").length === 1);
    check("against the connection's own context", hourlyOf("mcp.failed_calls")[0].workspaceId === WS);
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("read_note", { path: "index.md", context: "@nobody-here" });
    check(
      "a context the caller cannot reach is never attributed",
      hourlyEvents().every((event) => event.workspaceId === WS),
    );
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("list_notes", { context: "@other" });
    const sent = hourlyOf("mcp.request_tokens");
    check(
      "cross-context tokens land once, in the context reached",
      sent.length === 1 && sent[0].workspaceId === "ws_other",
    );
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    await call("write_note", { path: "0-inbox/hourly-write.md", content: "# Hourly\n\nbody\n" });
    const reports = usageBodies(controlPlane);
    check("one report carries the breakdown", reports.length === 1 && reports[0].hourly.some((event) => event.metric === "mcp.calls"));
    check("the tokens and the call are totalled by client family",
      reportedEvents({ families: true }).map((event) => event.metric.split(".").slice(0, 2).join(".")).sort().join(" ") === "mcp.calls mcp.request_tokens mcp.response_tokens");
    check("a write is counted for the heatmap", hourlyOf("note.write").length === 1);
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    const harness = createWorkerCtx();
    const request = mcpRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_notes", arguments: {} },
    });
    request.headers.set("X-Context-Model", "claude-opus-5-5");
    await worker.fetch(request, env(), harness.ctx);
    await harness.settle();
    check("a declared model is carried", hourlyOf("mcp.calls")[0]?.model === "claude-opus-5-5");
  }

  // -- a counter cannot break a call --------------------------------------

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    // The control plane answers 404 to this path — the shape a deployment
    // running an older build has. The tool call must be unaffected.
    const restore = controlPlane.install();
    const originalHandle = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/gateway/usage")) {
        return new Response(JSON.stringify({ error: "server_error" }), { status: 500 });
      }
      return originalHandle(input, init);
    };
    const response = await call("list_notes", {});
    globalThis.fetch = originalHandle;
    restore();
    check("a 500 from the counter leaves the answer alone", response.status === 200);
    const body = await response.json();
    check("and the answer is a real one", typeof body.result === "object");
  }

  controlPlane.calls.length = 0;
  points.length = 0;
  {
    // A control plane that is simply not there.
    const originalHandle = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/gateway/usage")) throw new Error("network down");
      return originalHandle(input, init);
    };
    const response = await call("list_notes", {});
    globalThis.fetch = originalHandle;
    check("a thrown report leaves the answer alone", response.status === 200);
  }

  {
    // A host with no `waitUntil` — a self-host shim, or this suite's own
    // direct `worker.fetch(request, env)` calls. The report is dropped rather
    // than paid for in latency, and nothing throws.
    controlPlane.calls.length = 0;
  points.length = 0;
    const response = await worker.fetch(
      mcpRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_notes", arguments: {} },
      }),
      env(),
    );
    check("a host that cannot defer still answers", response.status === 200);
    check(
      "and reports nothing rather than blocking",
      usageBodies(controlPlane).length === 0 && reportedEvents().length === 0,
    );
  }

  {
    // A host whose `waitUntil` refuses the work outright.
    controlPlane.calls.length = 0;
  points.length = 0;
    const hostile = {
      ctx: {
        waitUntil() {
          throw new Error("waitUntil refused");
        },
      },
      settle: async () => {},
    };
    const response = await call("list_notes", {}, hostile);
    check("a host that refuses deferral still answers", response.status === 200);
  }

  restoreControlPlane();
  restoreS3();
}
