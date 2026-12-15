#!/usr/bin/env node
// Estimate workspace-object calls per MCP tool request from Analytics Engine.
// Object steps appear only when they run. All to_response points count, so
// requests with zero object calls still contribute to the denominator.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import toolCatalog from "../packages/shared/src/texContract/toolCatalog.generated.json" with { type: "json" };
import { ACTIONS } from "../packages/shared/src/texContract/toolActions.cjs";
import { MIN_SAMPLES } from "./mcp-speed-budgets.mjs";

// Use registered names only. Unknown tool names come from MCP clients.
const calls = [...new Set([
  ...toolCatalog.definitions.map((tool) => tool.name),
  ...Object.keys(toolCatalog.aliases),
  ...Object.keys(ACTIONS),
  ...Object.entries(ACTIONS).flatMap(([tool, actions]) => Object.keys(actions).map((action) => `${tool}:${action}`)),
  "orient:wait",
].map((name) => `tools/call:${name}`))].sort();

export function objectCallQuery(minutes) {
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) throw new Error("minutes must be 5 to 1440");
  const boundary = `NOW() - INTERVAL '${minutes}' MINUTE`;
  const columns = [
    ["n", "blob3 = 'to_response'", "_sample_interval"],
    ["observed", "blob3 = 'to_response'", "1"],
    ["calls", "blob3 LIKE 'obj:%'", "double3 * _sample_interval"],
  ];
  const totals = [["previous", "<"], ["recent", ">="]].flatMap(([window, comparison]) =>
    columns.map(([name, kind, value]) =>
      `SUM(IF(timestamp ${comparison} ${boundary} AND ${kind}, ${value}, ${name === "calls" ? "0.0" : "0"})) AS ${window}_${name}`));
  if (calls.some((call) => !/^tools\/call:[a-z0-9_.:-]+$/.test(call))) throw new Error("invalid registered MCP call");
  return `SELECT blob2 AS call, ${totals.join(",\n    ")}
    FROM mcp_entry
    WHERE blob1 = 'mcp' AND blob2 IN (${calls.map((call) => `'${call}'`).join(", ")})
      AND (blob3 = 'to_response' OR blob3 LIKE 'obj:%')
      AND timestamp >= NOW() - INTERVAL '${minutes * 2}' MINUTE AND timestamp < NOW()
    GROUP BY call FORMAT JSON`;
}

export function judgeObjectCalls(rows) {
  return rows.filter((row) => calls.includes(row.call)).sort((a, b) => a.call.localeCompare(b.call)).map((row) => {
    const average = (window) => Number(row[`${window}_n`]) > 0
      ? Number(row[`${window}_calls`]) / Number(row[`${window}_n`]) : null;
    const previous = average("previous");
    const recent = average("recent");
    const previousObserved = Number(row.previous_observed);
    const recentObserved = Number(row.recent_observed);
    // Weighted estimates can count one sampled request many times. Require
    // enough actual response points in both windows before warning.
    const enough = previousObserved >= MIN_SAMPLES && recentObserved >= MIN_SAMPLES
      && Number.isFinite(previous) && Number.isFinite(recent);
    const warning = enough && recent >= previous + 1 && recent >= previous * 1.25;
    return { call: row.call, previous, recent, previousObserved, recentObserved, verdict: enough ? (warning ? "warning" : "ok") : "too few" };
  });
}

async function main() {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_STEP_SUMMARY: summary } = process.env;
  if (!token || !account) throw new Error("missing Cloudflare analytics credentials");
  const minutes = Number(process.env.MINUTES || 1440);
  const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: objectCallQuery(minutes),
  });
  if (!answer.ok) throw new Error("analytics query failed");
  const { data } = await answer.json();
  const verdicts = judgeObjectCalls(data);
  const lines = [
    `### Workspace-object calls per MCP tool request (two adjacent ${minutes}-minute windows)`,
    "",
    `Warning threshold is an increase of at least 1 call and 25%, with at least ${MIN_SAMPLES} observed requests per window.`,
    "",
    "| tool | previous average | recent average | previous observed | recent observed | verdict |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const v of verdicts) {
    const previous = v.previous?.toFixed(2) ?? "—";
    const recent = v.recent?.toFixed(2) ?? "—";
    lines.push(`| ${v.call} | ${previous} | ${recent} | ${v.previousObserved} | ${v.recentObserved} | ${v.verdict} |`);
    if (v.verdict === "warning") console.log(`::warning::${v.call} averaged ${recent} workspace-object calls per request, up from ${previous}.`);
  }
  if (verdicts.length === 0) lines.push("", "No recorded tool requests in either window.");
  const out = lines.join("\n");
  console.log(out);
  if (summary) appendFileSync(summary, `${out}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main();
  } catch {
    console.log("::warning::Could not compare workspace-object calls from production analytics.");
  }
}
