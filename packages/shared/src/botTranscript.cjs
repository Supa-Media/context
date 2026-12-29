"use strict";

const { errorLines, helperCounts, helperFailureLine, memoryLine, memoryOf } = require("./botRunErrors.cjs");

// Worker and supervisor codes only. A transcript can outlive the managed route.
const trialReasons = new Set([
  ...require("./botRunErrors.cjs").CLEANUP_CHECKS, "worktree-stale", "worktree-setup", "worktree-cleanup", "worktree-group",
  "worktree-unmeasured", "worktree-disk-limit", "expired", "helper-failed", "snapshot-error",
  "tool-failed", "lease-missing", "lease-revoked", "lease-expired", "lease-invalid", "lease-read",
  "prepare-failed", "prepare-missing", "stats-write", "registration-missing", "registration-lost",
  "duplicate-root", "registration-probe", "root-remains", "registration-remains", "cleanup-probe",
  "admission-socket", "admission-pid", "admission-cwd", "admission-probe", "helper-json",
  "helper-event", "helper-error", "helper-result", "tool-id", "tool-unmatched", "spawn-failed",
  "helper-killed", "helper-exit", "helper-empty", "helper-unfinished", "supervisor-blocked",
  "previously-blocked", "revoked", "poll-failed", "storage-failed", "identity-mismatch", "closed-changed",
  "sample-invalid", "sample-missing", "sample-malformed", "sample-identity", "sample-regressed",
  "pulse-missing", "pulse-before-start", "pulse-future", "pulse-stale", "pulse-not-advanced",
  "observation-gap", "exit-without-close", "cleanup-mismatch", "completion-mismatch",
  "lease-create-failed", "lease-renew-failed", "marker-timeout-or-error", "image-incompatible",
  "launch-failed", "open-failed", "auth-failed", "eligibility-failed", "container-stopped",
  "terminal-incomplete", "terminal-stale", "runner-exit", "terminal-setup", "runner-stopped",
  "runner-error", "model-exit", "model-result", "pool-failed", "model-limit", "inbox-failed",
  "helper-counts", "terminal-proof", "no-overlap", "terminal-identity", "terminal-pulse"
]);

/**
 * A bot run's visible transcript (`projects/bot-runner`, SUPA-208; Seyi, Dec 12 2026): after every run on the bot
 * runner, what the bot was asked, what it said and which tools it called, with a short result each, saved as a note
 * at `bots/<owner>/<bot>/sessions/<UTC timestamp>.md` beside its card. People read it in the bot's folder; a trusted
 * agent reads or searches it through MCP like any note.
 *
 * Never in it: the model's reasoning (thinking blocks are dropped where the harness's output is read), the run's
 * prompt, and anything shaped like a secret or a phone number, which `scrubSecrets` replaces before the note is
 * written. The runner scrubs what it sends and the gateway scrubs again before it writes, so neither alone is trusted.
 *
 * Pure and dependency-free: the runner Worker and the gateway both load it.
 */

/** The most a transcript note holds; past it the run's later lines are left out and the note says so. */
const MAX_TRANSCRIPT_CHARS = 120000;
/** A bot's reply is kept whole up to this; a tool's result is cut much shorter. */
const MAX_REPLY_CHARS = 4000;
const MAX_RESULT_CHARS = 240;
const MAX_EVENTS = 600;

function scrubSecrets(value) {
const REDACTED = "[redacted]";
const PHONE_REDACTED = "[phone]";

/**
 * Each pattern is something that must not reach a note: keys and tokens by their known shapes, a `name: value` whose
 * name says it is secret, a bearer header, a JSON web token, a private key block, and long unbroken runs of key-like
 * characters. Over-matching costs a word in a transcript; under-matching leaks a credential into a note.
 */
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\b(?:cat|cgt|crt|ctx)_[A-Za-z0-9_-]{24,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(?:whsec|rk_live|rk_test|pk_live|sk_live|sk_test)_[A-Za-z0-9]{10,}/g,
];
/** `Bearer <token>` and `Basic <token>`: the scheme stays, the token goes. */
const AUTH_HEADER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
/** `api_key: x`, `"password": "x"`, `TOKEN=x`: the name stays, the value goes. */
const NAMED_SECRET =
  /(["']?\b[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|passphrase|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|authorization|x-upload-ticket|credential|cookie|session[_-]?id)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)([^\s"',;}{)]{4,})\2/gi;
/** A long run of key-like characters with both letters and digits; ids people read are shorter or plain words. */
const LONG_OPAQUE = /\b(?=[A-Za-z0-9_+/=-]*[0-9])(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{40,}\b/g;
/**
 * Phone numbers: international (`+44 20 7946 0958`), North American (`(212) 555-0142`, `212-555-0142`,
 * `212.555.0142`), or a bare run of 10 to 15 digits. A date or a time never has that many digits together.
 */
const PHONES = [
  /\+\d[\d\s().-]{7,}\d/g,
  /(?<!\d)\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g,
  /(?<![\d.])\d{10,15}(?![\d.])/g,
];

/** The text with every secret-shaped run and every phone number replaced. */

  let text = String(value ?? "");
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, REDACTED);
  text = text.replace(AUTH_HEADER, (_match, scheme) => `${scheme} ${REDACTED}`);
  text = text.replace(NAMED_SECRET, (_match, name, quote) => `${name}${quote}${REDACTED}${quote}`);
  text = text.replace(LONG_OPAQUE, REDACTED);
  for (const pattern of PHONES) text = text.replace(pattern, PHONE_REDACTED);
  return text;
}

function cut(value, max) {
  const text = String(value ?? "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** One line, so a tool result can never open a heading or a code block in the note. */
const oneLine = (value, max) => cut(String(value ?? "").replace(/\s+/g, " "), max);

const pad = (n) => String(n).padStart(2, "0");

/** `2026-12-12T00-16-34Z`: UTC, and no colons, which a file name cannot always hold. */
function stampOf(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : 0);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}Z`;
}

/** `bots/<owner>/<bot>/sessions/<stamp>.md` beside the card, or null when the card is not a bot folder's `about.md`. */
function sessionPathOf(cardPath, startedAt) {
  const path = String(cardPath ?? "");
  if (!/^bots\/[^/.][^/]*\/[^/.][^/]*\/about\.md$/.test(path)) return null;
  return `${path.slice(0, -"about.md".length)}sessions/${stampOf(startedAt)}.md`;
}

/**
 * The visible events of a run, cleaned: `{who: "bot", text}`, `{who: "tool", name, result, error}`, each optionally
 * `helper: true` when a helper agent said or did it. Anything else, and any thinking, is dropped here as well.
 */
function cleanEvents(events) {
  const out = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (out.length >= MAX_EVENTS) break;
    if (!event || typeof event !== "object") continue;
    const helper = event.helper === true;
    if (event.who === "bot" && typeof event.text === "string" && event.text.trim() !== "") {
      out.push({ who: "bot", helper, text: scrubSecrets(cut(event.text, MAX_REPLY_CHARS)) });
    } else if (event.who === "tool" && typeof event.name === "string" && event.name !== "") {
      out.push({
        who: "tool",
        helper,
        name: oneLine(event.name, 80),
        result: scrubSecrets(oneLine(event.result, MAX_RESULT_CHARS)),
        error: event.error === true,
        ...(event.error === true && typeof event.path === "string" ? { path: oneLine(scrubSecrets(event.path), 160) } : {}),
        ...(event.error === true && typeof event.errorMessage === "string" ? { errorMessage: oneLine(scrubSecrets(event.errorMessage), 160) } : {}),
      });
    }
  }
  return out;
}

const ASK_KEYS = ["type", "from", "note", "thread", "topic"];

/** An ask as the runner kept it (kind and where, never mail text), as one line. */
function askLine(ask) {
  const parts = [];
  for (const key of ASK_KEYS) {
    const value = ask?.[key];
    if (typeof value === "string" && value !== "") parts.push(key === "type" ? oneLine(value, 20) : `${key} ${oneLine(value, 160)}`);
  }
  return parts.length === 0 ? null : scrubSecrets(parts.join(" · "));
}

// Each CSV field is scrubbed before it is bounded; quoting also prevents Markdown fence injection.
function csvField(value) {
  const text = oneLine(scrubSecrets(value ?? "-"), 160).replace(/`/g, "'") || "-";
  return text === '-' ? '-' : '"' + text.replace(/"/g, '""') + '"';
}
function csvRows(rows) { return rows.map(row => row.map(csvField).join(",")); }

const quote = (text) =>
  text
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");

/**
 * The note's Markdown. `run` is `{botName, harness, model, startedAt, endedAt, exit, asks, events}`; every string in
 * it is scrubbed here, whatever the caller did before.
 */
function transcriptMarkdown(run) {
  const started = Number(run?.startedAt) || 0;
  const ended = Number(run?.endedAt) || started;
  const minutes = Math.max(0, Math.round((ended - started) / 60000));
  const exit = Number.isInteger(run?.exit) ? run.exit : null;
  const helpers = helperCounts(run.diagnostics?.helpers);
  const memory = memoryLine(run.diagnostics?.memory);
  const bytes = memoryOf(run.diagnostics?.memory) ?? {};
  const outcome = exit === null ? "stopped before it finished" : exit === 0 ? "finished" : `ended with code ${exit}`;
  const name = oneLine(run?.botName || "Bot", 64);
  const lines = [
    "---",
    "kind: bot-session",
    `bot: ${JSON.stringify(scrubSecrets(name))}`,
    `harness: ${oneLine(run?.harness || "claude-code", 40)}`,
    `model: ${oneLine(run?.model || "", 60)}`,
    `started: ${new Date(started).toISOString()}`,
    `ended: ${new Date(ended).toISOString()}`,
    // Bytes, so runs can be compared across a folder of sessions (SUPA-241).
    ...(memory && Number.isSafeInteger(bytes.peak) ? [`memory_peak: ${bytes.peak}`] : []),
    ...(memory && Number.isSafeInteger(bytes.helperPeak) ? [`helper_memory_peak: ${bytes.helperPeak}`] : []),
    "---",
    "",
    `# ${scrubSecrets(name)} run, ${new Date(started).toISOString().slice(0, 16).replace("T", " ")} UTC`,
    "",
    `Ran ${minutes} min on ${oneLine(run?.model || "its model", 60)} and ${outcome}. What it was asked, what it said, and the tools it called. Its reasoning is not kept, and secrets and phone numbers are taken out.`,
    "",
    ...(helpers ? [`Helpers peaked at ${helpers.peak} of ${helpers.limit} running together. ${helpers.started} started and ${helpers.failed} failed.${helpers.models ? " By model: " + Object.entries(helpers.models).map(([model, count]) => `${model} ${count}`).join(", ") + "." : ""}`, ""] : []),
    ...(run.sessionDiagnostics && helpers?.details?.length ? ["## Helpers", "", "```csv", ...csvRows([["helper", "model", "claims", "minutes", "tool calls", "result"], ...helpers.details.map(d => [d.group, d.model, d.claims?.join("; ") || "-", d.minutes, d.toolCalls, d.status])]), "```", ""] : []),
    ...(run.sessionDiagnostics && (helpers?.toolFailures?.length || run.events?.some(e => e?.who === "tool" && e.error === true)) ? ["## Failed tools", "", "```csv", ...csvRows([["tool", "path or id", "error"], ...(helpers?.toolFailures ?? []).map(e => [e.name, e.path, e.errorMessage]), ...(run.events ?? []).filter(e => e?.who === "tool" && e.error === true).map(e => [e.name, e.path, e.errorMessage])]), "```", ""] : []),
    ...(trialReasons.has(run.diagnostics?.trialReason) ? ["Worktree check stopped: " + run.diagnostics.trialReason, ""] : []),
    ...(memory ? [memory, ""] : []),
    ...(helpers?.failures?.length ? ["## Helper failures", "", ...helpers.failures.map((failure) => "- " + scrubSecrets(oneLine(helperFailureLine(failure), 800))), ""] : []),
    ...errorLines(run),
    "## Asked",
    "",
  ];
  const asks = (Array.isArray(run?.asks) ? run.asks : []).map(askLine).filter((line) => line !== null);
  if (asks.length === 0) lines.push("Nothing was waiting when the run started; mail that came during it shows below.");
  for (const ask of asks) lines.push(`- ${ask}`);
  lines.push("", "## Run", "");
  const events = cleanEvents(run?.events);
  if (events.length === 0) lines.push("The run left no visible output.");
  let body = lines.join("\n");
  let cutShort = Array.isArray(run?.events) && run.events.length > MAX_EVENTS;
  for (const event of events) {
    const who = event.helper ? "Helper" : name;
    const piece =
      event.who === "bot"
        ? `**${who}:**\n\n${quote(event.text)}\n`
        : `- ${event.helper ? "Helper used" : "Used"} \`${event.name.replace(/`/g, "'")}\`${event.error ? " (failed)" : ""}${event.result === "" ? "" : `: ${event.result}`}`;
    if (body.length + piece.length + 2 > MAX_TRANSCRIPT_CHARS) {
      cutShort = true;
      break;
    }
    body += `\n${piece}`;
  }
  if (cutShort) body += "\n\n_The rest of this run is left out: the transcript reached its size limit._";
  return `${body.trimEnd()}\n`;
}

module.exports = {
  MAX_TRANSCRIPT_CHARS,
  MAX_REPLY_CHARS,
  MAX_RESULT_CHARS,
  MAX_EVENTS,
  scrubSecrets,
  stampOf,
  sessionPathOf,
  cleanEvents,
  transcriptMarkdown,
};
