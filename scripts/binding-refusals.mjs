#!/usr/bin/env node
/**
 * How production's gateway opened workspace bindings, and refused them, for one stretch of time (SUPA-93 step 1).
 * Built for the staff-window check: `files.privacy-from-object` was on for staff from 2026-12-23 18:43Z (#1345) to
 * 20:44Z (#1373), and the question is whether that window refused a binding, or opened one on a path it did not open
 * before or after it.
 *
 * It reads two lines the gateway logs (`apps/mcp/src/sessionStore.js`) from Workers Observability:
 * - `storage_unavailable` `{reason}`: every refused store open, the flag's own refusals included (`object rules not
 *   held`, `privacy rules not held`);
 * - `workspace_binding_opened` with `source: control_plane`: every open the object could not serve alone, by the
 *   object's reason, and, where the object's call failed, why (`failure`). Only these asked `/gateway/binding`, so only these could be answered from the object's rules.
 *
 * Counts only, per step: the run page of this public repository is read by anyone, so no workspace, person, path or
 * free text is printed. A reason is printed only as short words and numbers of at most three digits, with no other
 * character (an id or a path never passes); anything else is counted as `other`. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... FROM=2026-12-23T16:43:00Z MINUTES=360 STEP=30 node scripts/binding-refusals.mjs
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { windowOf } from "./mail-read-timings.mjs";

const PAGE = 500;
const PAGES = 40;

/** Minutes in each row. */
export function stepOf(minutes) {
  if (![10, 30, 60].includes(minutes)) throw new Error("STEP must be 10, 30 or 60");
  return minutes * 60_000;
}

/** A reason as printable words, or `other`: words of letters, or numbers of at most three digits, joined by `_` or `:`. */
export function reasonOf(value) {
  if (typeof value !== "string") return "none";
  if (!/^[A-Za-z0-9 _:]*$/.test(value)) return "other";
  const words = value.toLowerCase().replace(/[^a-z0-9:]+/g, "_").replace(/^_+|_+$/g, "");
  if (words.length === 0 || words.length > 48) return "other";
  return words.split(/[_:]/).every((word) => /^[a-z]{1,24}$/.test(word) || /^\d{1,3}$/.test(word)) ? words : "other";
}

function sourceOf(event) {
  if (typeof event?.source !== "string") return event?.source;
  try {
    return JSON.parse(event.source);
  } catch {
    return null;
  }
}

/** One line as `{ at, kind, reason }`, or null where it is neither line. */
export function lineOf(event) {
  const source = sourceOf(event);
  const at = typeof event?.timestamp === "number" && Number.isFinite(event.timestamp) ? event.timestamp : null;
  if (at === null || !source || typeof source !== "object") return null;
  if (source.event === "storage_unavailable") return { at, kind: "refused", reason: reasonOf(source.reason) };
  if (source.event === "workspace_binding_opened" && source.source === "control_plane") {
    // Why the object's call failed, where the gateway says (`objectBinding.js` `failureOf`): `object_unavailable:overloaded`.
    const failure = typeof source.failure === "string" ? reasonOf(source.failure) : null;
    return { at, kind: "asked", reason: failure === null ? reasonOf(source.reason) : `${reasonOf(source.reason)}:${failure}` };
  }
  return null;
}

/** The lines as a table: one row per step and kind and reason, then the whole stretch's totals. */
export function table(lines, { from, to }, step) {
  const rows = [];
  const count = (some) => {
    const by = new Map();
    for (const line of some) by.set(`${line.kind} | ${line.reason}`, (by.get(`${line.kind} | ${line.reason}`) ?? 0) + 1);
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
  };
  for (let start = from; start < to; start += step) {
    const some = lines.filter((line) => line.at >= start && line.at < start + step);
    const label = new Date(start).toISOString().slice(11, 16);
    if (some.length === 0) rows.push(`| ${label} | - | - | 0 |`);
    for (const [key, n] of count(some)) rows.push(`| ${label} | ${key} | ${n} |`);
  }
  for (const [key, n] of count(lines)) rows.push(`| all | ${key} | ${n} |`);
  return ["| from (UTC) | kind | reason | lines |", "| --- | --- | --- | ---: |", ...rows].join("\n");
}

/** Every line of one event in the stretch, through `filters` beside the service's. */
export async function readLines({ from, to, accountId, token, filters, fetchImpl = fetch }) {
  const lines = [];
  let offset;
  for (let page = 0; page < PAGES; page += 1) {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        queryId: "binding-refusals",
        timeframe: { from, to },
        view: "events",
        limit: PAGE,
        ...(offset ? { offset } : {}),
        parameters: { filters: [{ key: "$metadata.service", operation: "eq", type: "string", value: "context-mcp" }, ...filters] },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(`Observability refused the query (${response.status})`);
    const events = data.result?.events?.events ?? [];
    for (const event of events) {
      const line = lineOf(event);
      if (line !== null) lines.push(line);
    }
    offset = events.at(-1)?.$metadata?.id;
    if (events.length < PAGE || !offset) return { lines, whole: true };
  }
  return { lines, whole: false };
}

const eq = (key, value) => ({ key, operation: "eq", type: "string", value });

async function main(env) {
  const stretch = windowOf(env.FROM, Number(env.MINUTES));
  const ask = { ...stretch, accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN };
  const refused = await readLines({ ...ask, filters: [eq("event", "storage_unavailable")] });
  const asked = await readLines({ ...ask, filters: [eq("event", "workspace_binding_opened"), eq("source", "control_plane")] });
  const whole = refused.whole && asked.whole;
  const out = `### Binding opens asked of the control plane, and refusals, at the gateway${whole ? "" : " (cut short: too many lines)"}\n\n${table([...refused.lines, ...asked.lines], stretch, stepOf(Number(env.STEP || 30)))}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`binding-refusals: ${error.message}`);
    process.exitCode = 1;
  });
}
