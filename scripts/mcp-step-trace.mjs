#!/usr/bin/env node
/**
 * Where does an MCP call's time go? A read-only trace of the slow path, from production's (or staging's) own
 * per-step timings in the `mcp_entry` dataset (`apps/mcp/src/mcp/mcpEntryPoint.js`). For each traced call it prints
 * every step (`session`, `open_store`, `answer`, `cp:<route>`, `obj:<op>`, `store:<op>:<kind>`, `phase:<name>`, ...)
 * with its weighted request count, average milliseconds per request of the call, p50 and p95, and then the whole
 * request (`to_response`) by state, by data center and by client.
 *
 * Asked for by the MCP area owner on 2026-12-17 (diagnosis of the orient, fetch and search budgets, which
 * `scripts/mcp-speed-budgets.mjs` judges but cannot explain). A report: it exits 0 and changes nothing.
 *
 * Names and times only: the dataset holds no path and no words, and this prints no workspace. The account id and
 * token come from the environment, never from this file.
 */

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const TRACED = Object.freeze(["tools/call:orient", "tools/call:fetch", "tools/call:search"]);

function checked(dataset, minutes, calls) {
  if (!/^[a-z_]+$/.test(dataset)) throw new Error("dataset must be lowercase letters and _");
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) throw new Error("minutes must be 5 to 1440");
  for (const call of calls) if (!/^[a-z_/:]+$/.test(call)) throw new Error(`bad call name: ${call}`);
  return calls.map((call) => `'${call}'`).join(", ");
}

/** Every step of each traced call: weighted count, total ms (for the per-request average), p50 and p95. */
export function stepQuery(dataset, minutes, calls = TRACED) {
  const list = checked(dataset, minutes, calls);
  return `SELECT blob2 AS call, blob3 AS step, blob4 AS state, SUM(_sample_interval) AS n,
    SUM(double1 * _sample_interval) AS total_ms,
    quantileWeighted(0.5)(double1, _sample_interval) AS p50_ms,
    quantileWeighted(0.95)(double1, _sample_interval) AS p95_ms
    FROM ${dataset}
    WHERE blob1 = 'mcp' AND blob2 IN (${list}) AND timestamp > NOW() - INTERVAL '${minutes}' MINUTE
    GROUP BY call, step, state FORMAT JSON`;
}

/** The whole request by one blob (state, data center or client). */
export function wholeQuery(dataset, minutes, by, calls = TRACED) {
  const list = checked(dataset, minutes, calls);
  if (!["blob4", "blob5", "blob6"].includes(by)) throw new Error("by must be blob4, blob5 or blob6");
  return `SELECT blob2 AS call, ${by} AS part, SUM(_sample_interval) AS n,
    quantileWeighted(0.5)(double1, _sample_interval) AS p50_ms,
    quantileWeighted(0.95)(double1, _sample_interval) AS p95_ms
    FROM ${dataset}
    WHERE blob1 = 'mcp' AND blob3 = 'to_response' AND blob2 IN (${list})
      AND timestamp > NOW() - INTERVAL '${minutes}' MINUTE
    GROUP BY call, part FORMAT JSON`;
}

const ms = (value) => Math.round(Number(value));

/** Per call, its steps by average ms per request, highest first, as Markdown. Sixty rows: at 25 the cheap steps that name a caller (`inside:collab_read`, `phase:mail_footer_*`) fell off the table (SUPA-274). */
export function stepReport(rows, calls = TRACED, top = 60) {
  const lines = [];
  for (const call of calls) {
    const mine = rows.filter((row) => row.call === call);
    const whole = mine.filter((row) => row.step === "to_response").reduce((sum, row) => sum + Number(row.n), 0);
    if (whole === 0) continue;
    lines.push(`#### ${call} (${Math.round(whole)} requests)`, "", "| step | state | in % of requests | avg ms per request | p50 ms | p95 ms |", "| --- | --- | ---: | ---: | ---: | ---: |");
    const sorted = [...mine].sort((a, b) => Number(b.total_ms) - Number(a.total_ms)).slice(0, top);
    for (const row of sorted) {
      const share = Math.round((100 * Number(row.n)) / whole);
      lines.push(`| ${row.step} | ${row.state} | ${share} | ${ms(Number(row.total_ms) / whole)} | ${ms(row.p50_ms)} | ${ms(row.p95_ms)} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function wholeReport(title, rows, calls = TRACED, top = 10) {
  const lines = [`#### ${title}`, "", "| call | part | requests | p50 ms | p95 ms |", "| --- | --- | ---: | ---: | ---: |"];
  for (const call of calls) {
    const mine = rows.filter((row) => row.call === call).sort((a, b) => Number(b.n) - Number(a.n)).slice(0, top);
    for (const row of mine) lines.push(`| ${call} | ${row.part || "—"} | ${Math.round(Number(row.n))} | ${ms(row.p50_ms)} | ${ms(row.p95_ms)} |`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, GITHUB_STEP_SUMMARY: summary } = process.env;
  const dataset = process.env.DATASET || "mcp_entry";
  const minutes = Number(process.env.MINUTES || 1440);
  if (!token || !account) {
    console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required");
    process.exit(2);
  }
  const ask = async (sql) => {
    const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: sql });
    if (!answer.ok) throw new Error(`the timings query failed: ${answer.status}`);
    return (await answer.json()).data ?? [];
  };
  const parts = [`### MCP step trace, last ${minutes} min (${dataset})`, ""];
  parts.push(stepReport(await ask(stepQuery(dataset, minutes))));
  parts.push(wholeReport("Whole request by state", await ask(wholeQuery(dataset, minutes, "blob4"))));
  parts.push(wholeReport("Whole request by data center", await ask(wholeQuery(dataset, minutes, "blob6"))));
  parts.push(wholeReport("Whole request by client", await ask(wholeQuery(dataset, minutes, "blob5"))));
  const out = parts.join("\n");
  console.log(out);
  if (summary) appendFileSync(summary, `${out}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
