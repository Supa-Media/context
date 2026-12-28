#!/usr/bin/env node
/**
 * How long production's gateway took to answer Agent Mail's reads, in steps of ten minutes or one, for one stretch of time
 * (SUPA-292; `docs/decisions/app-and-console/agent-mail-speed.md`). It reads the `mail_notes` lines the gateway logs
 * (`apps/mcp/src/live/mailNotesRoute.js`) from Workers Observability and prints counts and milliseconds only: the run
 * page of this public repository is read by anyone, so no line, workspace, person or chat is ever printed. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... FROM=2026-12-23T03:30:00Z MINUTES=60 node scripts/mail-read-timings.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PAGE = 500;
const PAGES = 40;
/** The laps a line may carry (`live/laps.js`); any other key is dropped unread. */
const PARTS = Object.freeze(["session", "store", "rules", "object", "answer"]);
/**
 * The steps a `mail_act` line may carry, in the order a reply takes them: `ready` is what the send does before it reads
 * the note to write it, `checks` that read and everything up to the write, `after` what follows the write. A write that
 * met another's change goes round again, and both rounds are added up.
 */
export const ACT_PARTS = Object.freeze(["session", "store", "open", "query", "find", "note", "ready", "checks", "write", "write_again", "after", "row"]);
const partsOf = (source, names) => Object.fromEntries(names.map((name) => [name, number(source.parts?.[name])]).filter(([, took]) => took !== null));

/** What a read was for (`surfaceOf` in that route, whose test holds the two together); any other word is dropped unread. */
export const SURFACES = Object.freeze(["inbox", "team", "asks", "chat", "thread", "page", "closed", "search", "names", "ahead", "act"]);

/** What a person did on the page (`MAIL_ACTS` in `live/mailActRoute.js`), each with a line of its own beside its read's. */
export const ACTS = Object.freeze(["start", "group", "reply", "accept", "close", "hand", "rename", "seen", "later", "pin", "mute", "closeAsks", "answerAsk", "reopen"]);

/** One `mail_act` line as `{ act, ms, served, parts }`, or null for anything else. */
export function actOf(event) {
  const source = sourceOf(event);
  const ms = number(source?.ms);
  if (source?.event !== "mail_act" || ms === null || !ACTS.includes(source.act)) return null;
  return { act: source.act, ms, served: source.status === 200, parts: partsOf(source, ACT_PARTS) };
}

/** The stretch asked for, in ms: a start no older than a week and 10 minutes to 6 hours of it. */
export function windowOf(from, minutes, now = Date.now()) {
  const start = Date.parse(from);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/.test(from ?? "") || !Number.isFinite(start)) throw new Error("FROM is a UTC time, such as 2026-12-23T03:30:00Z");
  if (start > now || start < now - 7 * 86_400_000) throw new Error("FROM must be in the last 7 days");
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 360) throw new Error("MINUTES must be 10 to 360");
  return { from: start, to: Math.min(now, start + minutes * 60_000) };
}

/** How long each row covers, in ms: ten minutes, or one to see a minute's spike beside a deploy. */
export function stepOf(minutes) {
  if (minutes !== 10 && minutes !== 1) throw new Error("STEP must be 10 or 1");
  return minutes * 60_000;
}

const number = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

function sourceOf(event) {
  if (typeof event?.source !== "string") return event?.source;
  try {
    return JSON.parse(event.source);
  } catch {
    return null;
  }
}

/** One log line as `{ at, ms, served, surface, parts }`: numbers and one of the words above, nothing else, or null where it is not a mail read's. */
export function lineOf(event) {
  const source = sourceOf(event);
  const at = number(event?.timestamp);
  const ms = number(source?.ms);
  if (source?.event !== "mail_notes" || at === null || ms === null) return null;
  const parts = partsOf(source, PARTS);
  // `ms` starts once the store is open, and the person has waited for that too.
  return { at, ms: ms + (parts.session ?? 0) + (parts.store ?? 0), served: source.outcome === "served", surface: SURFACES.includes(source.surface) ? source.surface : null, parts };
}

const at = (sorted, share) => (sorted.length === 0 ? null : sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)]);
const spread = (times) => {
  const sorted = [...times].sort((a, b) => a - b);
  return { n: sorted.length, p50: at(sorted, 0.5), p95: at(sorted, 0.95), most: at(sorted, 1) };
};

/** The lines as a table: each step, the whole stretch, then each surface, each act and each part where the lines carry them. */
export function table(lines, { from, to }, step = stepOf(10), acts = []) {
  const rows = [];
  const add = (name, times, refused = "") => {
    const { n, p50, p95, most } = spread(times);
    rows.push(`| ${name} | ${n} | ${p50 ?? "-"} | ${p95 ?? "-"} | ${most ?? "-"} | ${times.filter((ms) => ms > 1000).length} | ${refused} |`);
  };
  const refusals = (some) => some.filter((line) => !line.served).length;
  for (let start = from; start < to; start += step) {
    const some = lines.filter((line) => line.at >= start && line.at < start + step);
    add(new Date(start).toISOString().slice(11, 16), some.map((line) => line.ms), refusals(some));
  }
  add("all", lines.map((line) => line.ms), refusals(lines));
  for (const name of SURFACES) {
    const some = lines.filter((line) => line.surface === name);
    if (some.length > 0) add(name, some.map((line) => line.ms), refusals(some));
  }
  for (const name of ACTS) {
    const some = acts.filter((line) => line.act === name);
    if (some.length === 0) continue;
    add(`act: ${name}`, some.map((line) => line.ms), refusals(some));
    for (const part of ACT_PARTS) {
      const times = some.flatMap((line) => (line.parts[part] === undefined ? [] : [line.parts[part]]));
      if (times.length > 0) add(`act: ${name}, ${part}`, times);
    }
  }
  for (const name of PARTS) {
    const times = lines.flatMap((line) => (line.parts[name] === undefined ? [] : [line.parts[name]]));
    if (times.length > 0) add(`part: ${name}`, times);
  }
  return ["| from (UTC) | reads | p50 ms | p95 ms | slowest ms | over 1 s | refused |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |", ...rows].join("\n");
}

export async function readLines({ from, to, accountId, token, fetchImpl = fetch, key = "event", event: name = "mail_notes", read = lineOf }) {
  const lines = [];
  let offset;
  for (let page = 0; page < PAGES; page += 1) {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        queryId: "mail-read-timings",
        timeframe: { from, to },
        view: "events",
        limit: PAGE,
        ...(offset ? { offset } : {}),
        parameters: {
          filters: [
            { key: "$metadata.service", operation: "eq", type: "string", value: "context-mcp" },
            { key, operation: "eq", type: "string", value: name },
          ],
        },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(`Observability refused the query (${response.status})`);
    const events = data.result?.events?.events ?? [];
    for (const event of events) {
      const line = read(event);
      if (line !== null) lines.push(line);
    }
    offset = events.at(-1)?.$metadata?.id;
    if (events.length < PAGE || !offset) return { lines, whole: true };
  }
  return { lines, whole: false };
}

async function main(env) {
  const stretch = windowOf(env.FROM, Number(env.MINUTES));
  const { lines, whole } = await readLines({ ...stretch, accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  const acts = await readLines({ ...stretch, accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, event: "mail_act", read: actOf });
  const out = `### Agent Mail's reads at the gateway${whole && acts.whole ? "" : " (cut short: too many lines)"}\n\n${table(lines, stretch, stepOf(Number(env.STEP || 10)), acts.lines)}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`mail-read-timings: ${error.message}`);
    process.exitCode = 1;
  });
}
