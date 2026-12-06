#!/usr/bin/env node
/**
 * Read-only Convex production logs and stats for a public workflow log.
 *
 * THIS REPOSITORY IS PUBLIC, AND SO IS EVERY WORKFLOW LOG. A deploy key can
 * read function output, arguments and identifiers that belong in the Convex
 * dashboard, not here. This script is the only path the two dispatch
 * workflows use to talk to Convex, and it never prints a raw CLI event,
 * a secret, or a message body. What it prints is a redacted line: time,
 * function, kind, status, duration, and — for an error — a scrubbed first
 * line. Stats are counts and durations grouped by function.
 *
 * The allowed Convex subcommands are hard-coded below. Inputs may only
 * change a bounded history length, a timeout, and a function-name filter
 * applied after the CLI returns. Nothing here can run a mutation, a
 * deploy, `env set`, an import or an export: those argv shapes are not in
 * the allowlist, and the filter never becomes a CLI argument.
 *
 * CONVEX_DEPLOY_KEY is read from the environment (the house way a secret
 * reaches a step) and is stripped from any CLI output before a byte of it
 * is written. The key itself is never printed, not even to add a mask.
 */
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const CONVEX_VERSION = "1.31.3";
const COMMANDS = new Set(["logs", "stats", "egress"]);
const FUNCTION_FILTER = /^[A-Za-z0-9_/:.-]*$/;
const MAX_OUTPUT_BYTES = 6_000_000;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function integerInRange(raw, fallback, min, max, name) {
  const text = raw == null || String(raw).trim() === "" ? String(fallback) : String(raw).trim();
  if (!/^[0-9]+$/.test(text)) fail(`${name} must be an integer from ${min} to ${max}.`);
  const value = Number.parseInt(text, 10);
  if (value < min || value > max) fail(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

function functionFilter(raw) {
  const text = raw == null ? "" : String(raw).trim();
  if (!FUNCTION_FILTER.test(text)) {
    fail("function filter may contain only letters, numbers, and _ / : . -");
  }
  return text;
}

export function scrub(text, key) {
  let out = String(text ?? "");
  if (key) out = out.split(key).join("***");
  out = out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "***");
  out = out.replace(/https?:\/\/[^\s"'`]+/gi, "***");
  out = out.replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "***");
  out = out.replace(/\b(?:sk|pk|tok|key|secret|bearer)-[A-Za-z0-9_-]{8,}\b/gi, "***");
  out = out.replace(/\bprod:[A-Za-z0-9._|-]{8,}\b/g, "***");
  /*
    And the four values this product is about, which a key-shaped pattern does not catch. A deploy key reads
    function output and arguments, so an error's own words can carry any of them, and every line here is world
    readable. The note path goes first: a later rule would otherwise split one and leave its halves.

    A path needs a file extension, so ordinary prose with a slash in it ("pass read/write and/or owner") and a
    function's own name ("functions/texStoreWipe:wipe") are left alone; a folder path with no extension still
    survives, named here rather than guessed at (as `mcpToolFailures.ts` names it).
  */
  out = out.replace(/[\w.-]+(?:\/[\w.-]+)+\.(?:md|csv|json|txt|pdf|png|jpe?g|webp|svg|html?)\b/gi, "<path>");
  out = out.replace(/(^|[\s(\[{"'`])@[\w.-]+/g, "$1<@>");
  out = out.replace(/\+\d[\d .()-]{6,18}\d/g, "<phone>");
  // An identifier named as one: `workspaceId=…`, `"grantId":"…"`, `userIds: […`. The name stays; the value goes.
  out = out.replace(/\b([A-Za-z_][A-Za-z_]*[Ii][Dd]s?)(["']?\s*[:=]\s*["']?)([A-Za-z0-9_-]{6,})/g, "$1$2<id>");
  return out;
}

function firstLine(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .find((line) => line.trim() !== "") || "";
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function functionId(event) {
  // Convex's own log entries (`/api/stream_function_logs`, which `convex logs --jsonl` writes as they are) name the
  // function in `identifier`. The other spellings are kept for other CLI versions.
  if (typeof event.identifier === "string" && event.identifier) return event.identifier;
  const fn = event.function;
  if (typeof fn === "string") return fn;
  const obj = asObject(fn);
  if (obj) {
    return obj.identifier || obj.path || obj.name || obj.udfPath || "";
  }
  return event.udfPath || event.udfName || event.functionName || event.path || "";
}

function functionKind(event) {
  const fn = asObject(event.function);
  return (
    (fn && (fn.type || fn.kind)) ||
    event.udfType ||
    event.componentPath ||
    (event.kind && event.kind !== "Completion" && event.kind !== "Log" ? event.kind : "") ||
    ""
  );
}

function statusOf(event) {
  const outcome = asObject(event.outcome);
  if (outcome && (outcome.status || outcome.message)) return outcome.status || "error";
  if (event.error || event.exception) return "error";
  if (event.status) return event.status;
  if (event.level) return event.level;
  if (event.kind === "Completion") return "success";
  return event.kind || "";
}

/** Milliseconds, or null. Convex's entries give `executionTime` in seconds; the `*Ms` spellings are already ms. */
function durationMsOf(event) {
  const ms = event.executionTimeMs ?? event.durationMs ?? asObject(event.outcome)?.durationMs;
  if (ms != null && ms !== "" && Number.isFinite(Number(ms))) return Number(ms);
  const seconds = event.executionTime ?? event.duration;
  if (seconds != null && seconds !== "" && Number.isFinite(Number(seconds))) return Number(seconds) * 1000;
  return null;
}

function formatMs(n) {
  return n < 10 ? `${Math.round(n * 100) / 100}ms` : `${Math.round(n)}ms`;
}

function durationOf(event) {
  const n = durationMsOf(event);
  return n == null ? "" : formatMs(n);
}

function timestampOf(event) {
  const raw = event.timestamp ?? event.ts ?? event.time ?? event.isoTime ?? "";
  // Convex's entries carry `timestamp` in seconds since the epoch.
  if (typeof raw === "number" && Number.isFinite(raw)) return new Date(raw < 1e12 ? raw * 1000 : raw).toISOString();
  return raw;
}

export function errorSnippet(event, key) {
  const outcome = asObject(event.outcome);
  const raw =
    event.errorMessage ||
    (typeof event.error === "string" ? event.error : event.error?.message) ||
    event.exception ||
    outcome?.errorMessage ||
    outcome?.message ||
    // Not `event.message`: a log event's own message is the structured line one of our functions wrote, which
    // carries identifiers by design (CLAUDE.md: logs carry request, workspace and grant identifiers). A function's
    // error arrives in the fields above; a console line is not its own error, and this log is public.
    "";
  const line = firstLine(typeof raw === "string" ? raw : JSON.stringify(raw));
  const cleaned = scrub(line, key).slice(0, 160);
  return cleaned;
}

function parseJsonl(text) {
  const events = [];
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Non-JSON chatter from npx or the CLI is dropped, never printed raw.
    }
  }
  return events;
}

/**
 * The `file_op_egress` counts in one entry's log lines (`functions/lib/filesFns/egressMeter.ts` writes them). Only the
 * operation kind, three numbers and the store-write counts per fixed category are taken out; the rest of a log line
 * is never read further, let alone printed.
 */
const PUT_CATEGORIES = new Set(["gmail_cache", "communications", "collaboration", "search", "context_other", "mail_attachment_manifest", "mail_attachment", "note", "file"]);
function egressCounts(event) {
  const out = [];
  const lines = Array.isArray(event.logLines) ? event.logLines : [];
  for (const raw of lines) {
    const text = typeof raw === "string" ? raw : Array.isArray(raw?.messages) ? raw.messages.join(" ") : "";
    const match = /\{"event":"file_op_egress"(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/.exec(text);
    if (!match) continue;
    let parsed;
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      continue;
    }
    const kind = typeof parsed.kind === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(parsed.kind) ? parsed.kind : "(other)";
    const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
    const puts = {};
    for (const [category, row] of Object.entries(parsed.puts && typeof parsed.puts === "object" ? parsed.puts : {})) {
      const name = PUT_CATEGORIES.has(category) ? category : "(other)";
      const into = (puts[name] ??= { n: 0, bytes: 0 });
      into.n += num(row?.n);
      into.bytes += num(row?.bytes);
    }
    out.push({ kind, requests: num(parsed.requests), bytes: num(parsed.bytes), unsized: num(parsed.unsized), puts });
  }
  return out;
}

function sumEgress(events) {
  const byKind = new Map();
  let first = Infinity;
  let last = -Infinity;
  for (const event of events) {
    const t = Number(event.timestamp);
    if (Number.isFinite(t)) {
      first = Math.min(first, t);
      last = Math.max(last, t);
    }
    for (const c of egressCounts(event)) {
      const row = byKind.get(c.kind) ?? { kind: c.kind, ops: 0, requests: 0, bytes: 0, unsized: 0, puts: {} };
      row.ops += 1;
      row.requests += c.requests;
      row.bytes += c.bytes;
      row.unsized += c.unsized;
      for (const [category, p] of Object.entries(c.puts)) {
        const into = (row.puts[category] ??= { n: 0, bytes: 0 });
        into.n += p.n;
        into.bytes += p.bytes;
      }
      byKind.set(c.kind, row);
    }
  }
  const rows = [...byKind.values()].sort((a, b) => b.bytes - a.bytes);
  return { rows, seconds: Number.isFinite(first) ? Math.max(0, last - first) : 0 };
}

function matchesFilter(event, filter) {
  if (!filter) return true;
  return String(functionId(event)).includes(filter);
}

export function formatLogLine(event, key) {
  const parts = [
    timestampOf(event) || "no-time",
    functionKind(event) || "log",
    functionId(event) || "(no function)",
    statusOf(event) || "unknown",
  ];
  const duration = durationOf(event);
  if (duration) parts.push(duration);
  if (statusOf(event) === "error" || event.level === "error") {
    const snippet = errorSnippet(event, key);
    if (snippet) parts.push(snippet);
  }
  return parts.join("  ");
}

function percentile(sorted, p) {
  if (sorted.length === 0) return "";
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return formatMs(sorted[index]);
}

function aggregate(events) {
  const groups = new Map();
  for (const event of events) {
    const kind = event.kind || "";
    const isCompletion =
      kind === "Completion" ||
      event.executionTimeMs != null ||
      event.executionTime != null ||
      asObject(event.outcome) != null;
    if (!isCompletion && kind === "Log") continue;
    const id = functionId(event) || "(no function)";
    const type = functionKind(event) || "";
    const key = type ? `${type}  ${id}` : id;
    if (!groups.has(key)) groups.set(key, { key, count: 0, errors: 0, durations: [] });
    const group = groups.get(key);
    group.count += 1;
    if (statusOf(event) === "error" || event.level === "error") group.errors += 1;
    const n = durationMsOf(event);
    if (n != null) group.durations.push(n);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/**
 * Run the CLI, stopping it at the time limit, or once it has written `maxLines` lines. `convex logs --history N`
 * prints the N most recent entries in one batch and then keeps tailing, so without the line cap a two-minute run
 * printed about a thousand entries whatever N was.
 */
function runCommand(argv, timeoutMs, maxLines = Infinity) {
  return new Promise((resolve, reject) => {
    // `npx convex logs --history N` still tails after printing history, and
    // SIGTERM on the npx parent leaves the convex child running, which is
    // why the first dispatch of these workflows hit the job timeout with
    // nothing printed (runs 47618313412 and 47618315509). Start a new
    // process group and kill the whole tree; if it ignores TERM, resolve
    // with whatever stdout we already have rather than waiting for close.
    const child = spawn(argv[0], argv.slice(1), {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let stdout = "";
    let stderr = "";
    let overflowed = false;
    let settled = false;
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      resolve({ code, signal, stdout, stderr, overflowed, timedOut: code === 124 });
    };
    const killTree = (signal) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // already exited
        }
      }
    };
    const onChunk = (chunk, which) => {
      const text = String(chunk);
      if (which === "stdout") stdout += text;
      else stderr += text;
      if (which === "stdout" && !settled && (stdout.match(/\n/g) || []).length >= maxLines) {
        killTree("SIGTERM");
        finish(0, "SIGTERM");
        return;
      }
      if (stdout.length + stderr.length > MAX_OUTPUT_BYTES) {
        overflowed = true;
        killTree("SIGTERM");
      }
    };
    child.stdout.on("data", (chunk) => onChunk(chunk, "stdout"));
    child.stderr.on("data", (chunk) => onChunk(chunk, "stderr"));
    let killFollowup;
    const killer = setTimeout(() => {
      killTree("SIGTERM");
      killFollowup = setTimeout(() => {
        killTree("SIGKILL");
        finish(124, "SIGTERM");
      }, 5_000);
      if (killFollowup && killFollowup.unref) killFollowup.unref();
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(killer);
      if (killFollowup) clearTimeout(killFollowup);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(killer);
      if (killFollowup) clearTimeout(killFollowup);
      finish(code ?? 1, signal);
    });
  });
}

async function main() {
  const key = process.env.CONVEX_DEPLOY_KEY || "";
  if (!key) {
    fail(
      "CONVEX_DEPLOY_KEY is missing. This workflow has to run from main against the production environment.",
    );
  }
  const command = String(process.env.COMMAND || "").trim();
  if (!COMMANDS.has(command)) fail("COMMAND must be the hard-coded value logs or stats.");
  const history = integerInRange(process.env.HISTORY, 100, 1, 200, "history");
  const minutes = integerInRange(process.env.MINUTES, 2, 1, 4, "minutes");
  const filter = functionFilter(process.env.FUNCTION);
  const timeoutMs = minutes * 60 * 1000;

  const logsArgv = ["npx", "--yes", `convex@${CONVEX_VERSION}`, "logs", "--history", String(history), "--jsonl"];
  const statsLogsArgv = [
    "npx",
    "--yes",
    `convex@${CONVEX_VERSION}`,
    "logs",
    "--history",
    String(history),
    "--success",
    "--jsonl",
  ];
  const insightsArgv = ["npx", "--yes", `convex@${CONVEX_VERSION}`, "insights", "--details", "--json"];

  if (command === "logs") {
    console.log(
      `Fetching up to ${history} recent production log events (${minutes} minute time limit). Message bodies are stripped because this log is public.`,
    );
    if (filter) console.log(`Function filter: ${filter}`);
    const result = await runCommand(logsArgv, timeoutMs, history);
    if (result.overflowed) fail("Convex CLI output was larger than the cap; refusing to print it.");
    const events = parseJsonl(result.stdout).slice(0, history).filter((event) => matchesFilter(event, filter));
    if (events.length === 0) {
      if (result.code !== 0 && result.code !== 124) {
        console.error(scrub(result.stderr || "convex logs failed", key));
        process.exit(result.code);
      }
      console.log(result.timedOut ? "No log events arrived before the time limit." : "No log events matched.");
      return;
    }
    if (result.timedOut) {
      console.log("Stopped at the time limit; printing events collected before then.");
    }
    console.log(`Redacted log lines: ${events.length}`);
    for (const event of events) console.log(formatLogLine(event, key));
    return;
  }

  if (command === "egress") {
    console.log(
      `Summing file_op_egress counts (operation kind, requests, body bytes) from production logs for ${minutes} minute(s). Nothing else from a log line is printed.`,
    );
    const result = await runCommand(statsLogsArgv, timeoutMs);
    if (result.overflowed) fail("Convex CLI output was larger than the cap; refusing to print it.");
    const { rows, seconds } = sumEgress(parseJsonl(result.stdout));
    console.log(`Window covered by the entries read: ${Math.round(seconds)} s`);
    if (rows.length === 0) {
      console.log("No file_op_egress lines in this window.");
      return;
    }
    console.log("kind  operations  requests  bytes  unsized");
    for (const r of rows) {
      console.log(`${r.kind}  ${r.ops}  ${r.requests}  ${r.bytes}  ${r.unsized}`);
      const puts = Object.entries(r.puts).sort((a, b) => b[1].bytes - a[1].bytes);
      for (const [category, p] of puts) console.log(`  writes ${category}  ${p.n}  ${p.bytes}`);
    }
    const total = rows.reduce((a, r) => a + r.bytes, 0);
    console.log(`total bytes  ${total}${seconds > 0 ? `  (about ${Math.round((total / seconds) * 86400 / 1e6)} MB/day at this rate)` : ""}`);
    return;
  }

  console.log(
    `Production function stats from the last ${history} successful and failed executions (${minutes} minute time limit).`,
  );
  if (filter) console.log(`Function filter: ${filter}`);

  const insights = await runCommand(insightsArgv, Math.min(timeoutMs, 90_000));
  if (insights.code === 0 && insights.stdout.trim()) {
    console.log("Convex insights (last 72 hours):");
    let printed = false;
    try {
      const parsed = JSON.parse(insights.stdout);
      console.log(scrub(JSON.stringify(parsed, null, 2), key));
      printed = true;
    } catch {
      // Insights is documented as --json, but a non-JSON body is not printed
      // raw in a public log.
    }
    if (!printed) console.log("Insights returned a non-JSON body; omitted from this public log.");
  } else {
    console.log(
      "Convex insights was not available with a deploy key (it may require a user login). Continuing with log-derived stats.",
    );
  }

  const result = await runCommand(statsLogsArgv, timeoutMs, history);
  if (result.overflowed) fail("Convex CLI output was larger than the cap; refusing to print it.");
  const events = parseJsonl(result.stdout).slice(0, history).filter((event) => matchesFilter(event, filter));
  const groups = aggregate(events);
  if (groups.length === 0) {
    if (result.code !== 0 && result.code !== 124) {
      console.error(scrub(result.stderr || "convex logs failed", key));
      process.exit(result.code);
    }
    console.log(result.timedOut ? "No function executions arrived before the time limit." : "No function executions matched.");
    return;
  }
  console.log(`Function  count  errors  p50  p95`);
  for (const group of groups) {
    const sorted = group.durations.slice().sort((a, b) => a - b);
    console.log(
      `${group.key}  ${group.count}  ${group.errors}  ${percentile(sorted, 50) || "-"}  ${percentile(sorted, 95) || "-"}`,
    );
  }
}

async function selfTest() {
  const start = Date.now();
  const result = await runCommand(["bash", "-c", "sleep 30"], 400);
  const elapsed = Date.now() - start;
  if (elapsed > 10_000) {
    throw new Error(`process-group timeout did not resolve (took ${elapsed}ms)`);
  }
  if (!result.timedOut && result.code !== 124 && result.signal !== "SIGTERM" && result.signal !== "SIGKILL" && result.code !== 143) {
    throw new Error(`expected a timeout kill, got code=${result.code} signal=${result.signal}`);
  }
  console.log("ok - process group timeout resolves");

  // The shape `convex logs --jsonl` writes (Convex's /api/stream_function_logs entries).
  const entry = {
    kind: "Completion",
    identifier: "files.js:runFileOperation",
    udfType: "Action",
    timestamp: 1796520000.5,
    executionTime: 0.25,
    logLines: ["a function's own output, which must never reach a public log"],
  };
  const line = formatLogLine(entry, "");
  if (!line.includes("files.js:runFileOperation")) throw new Error(`function name missing: ${line}`);
  if (!line.includes("Action") || !line.includes("250ms") || !line.includes("2026-")) throw new Error(`fields missing: ${line}`);
  if (line.includes("must never")) throw new Error("a log line leaked into the output");
  const [group] = aggregate([entry, { ...entry, executionTime: 0.75 }]);
  if (group.key !== "Action  files.js:runFileOperation" || group.count !== 2 || group.durations[1] !== 750) {
    throw new Error(`stats grouping wrong: ${JSON.stringify(group)}`);
  }
  console.log("ok - Convex log entries show their function, kind and duration, never their log lines");

  const capped = await runCommand(["bash", "-c", "for i in $(seq 1 500); do echo '{}'; done; sleep 30"], 20_000, 20);
  const lines = parseJsonl(capped.stdout).slice(0, 20).length;
  if (Date.now() - start > 15_000 || lines !== 20) throw new Error(`history cap did not stop the tail (lines=${lines})`);
  console.log("ok - history caps the lines and stops a tailing CLI");

  const op = (kind, bytes, extra = "") => ({
    kind: "Completion",
    identifier: "files.js:runFileOperation",
    timestamp: 100,
    logLines: [`${extra}{"event":"file_op_egress","kind":"${kind}","requests":2,"bytes":${bytes},"unsized":0}`, "secret note text"],
  });
  const summed = sumEgress([op("write", 10), { ...op("write", 5), timestamp: 160 }, op("gmailDay", 100, "[LOG] "), op("bad kind!", 1)]);
  const kinds = summed.rows.map((r) => `${r.kind}:${r.ops}:${r.bytes}`).join(",");
  if (kinds !== "gmailDay:1:100,write:2:15,(other):1:1" || summed.seconds !== 60) throw new Error(`egress sums wrong: ${kinds} ${summed.seconds}`);
  if (JSON.stringify(summed).includes("secret")) throw new Error("egress read kept other log text");
  console.log("ok - egress sums file_op_egress by kind and keeps nothing else");

  const withPuts = {
    kind: "Completion",
    identifier: "files.js:runFileOperation",
    timestamp: 100,
    logLines: [
      '{"event":"file_op_egress","kind":"writeGmailDay","requests":3,"bytes":30,"unsized":0,"puts":{"gmail_cache":{"n":2,"bytes":20},"notes/secret.md":{"n":1,"bytes":10}}}',
    ],
  };
  const [gmail] = sumEgress([withPuts, withPuts]).rows;
  const puts = JSON.stringify(gmail?.puts);
  if (gmail?.bytes !== 60 || puts !== '{"gmail_cache":{"n":4,"bytes":40},"(other)":{"n":2,"bytes":20}}') {
    throw new Error(`egress write categories wrong: ${puts}`);
  }
  if (puts.includes("secret")) throw new Error("egress read kept a key that is not a category");
  console.log("ok - egress sums store writes by fixed category");
}

// Imported by `scripts/convex-readonly.test.mjs` for its pure parts; only a direct run talks to Convex.
const RUN_AS_ENTRY = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;

if (!RUN_AS_ENTRY) {
  // Nothing runs on import.
} else if (process.argv.includes("--self-test")) {
  selfTest().catch((error) => {
    console.error(error && error.message ? error.message : String(error));
    process.exit(1);
  });
} else {
  main().catch((error) => {
    console.error(scrub(error && error.message ? error.message : String(error), process.env.CONVEX_DEPLOY_KEY || ""));
    process.exit(1);
  });
}
