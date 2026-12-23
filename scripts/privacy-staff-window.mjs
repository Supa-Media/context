#!/usr/bin/env node
/**
 * Of the gateway's `none_kept` binding opens in one stretch, how many were on a workspace that
 * `files.privacy-from-object` judged by the object's rules while it was on for staff (SUPA-93 step 1: 2026-12-23
 * 18:43Z to 20:44Z). Those opens asked `/gateway/binding` holding the object's rules (`apps/mcp/src/sessionStore.js`),
 * so they are the only ones the flag could change; `functions/privacyStaffWindow:judged` says for each workspace whether
 * the flag was on for it (on its object, every member staff).
 *
 * The workspace ids stay in this process: they are read from Workers Observability, handed to the Convex query, and
 * dropped. The run page of this public repository is read by anyone, so only counts are printed. Read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... CONVEX_DEPLOY_KEY=... FROM=2026-12-23T18:43:00Z MINUTES=121 node scripts/privacy-staff-window.mjs
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { windowOf } from "./mail-read-timings.mjs";

const PAGE = 500;
const PAGES = 40;
const ID = /^[a-z0-9]{10,64}$/;
export const WORDS = Object.freeze(["staff_judged", "not_all_staff", "members_out_of_range", "not_object", "unknown"]);

function sourceOf(event) {
  if (typeof event?.source !== "string") return event?.source;
  try {
    return JSON.parse(event.source);
  } catch {
    return null;
  }
}

/** The workspace of one `none_kept` control-plane open, or null for any other line. */
export function workspaceOf(event) {
  const source = sourceOf(event);
  if (source?.event !== "workspace_binding_opened" || source.source !== "control_plane" || source.reason !== "none_kept") return null;
  return typeof source.workspaceId === "string" && ID.test(source.workspaceId) ? source.workspaceId : null;
}

/** Opens per workspace, and whether every page was read. */
export async function readOpens({ from, to, accountId, token, fetchImpl = fetch }) {
  const opens = new Map();
  let offset;
  for (let page = 0; page < PAGES; page += 1) {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        queryId: "privacy-staff-window",
        timeframe: { from, to },
        view: "events",
        limit: PAGE,
        ...(offset ? { offset } : {}),
        parameters: {
          filters: [
            { key: "$metadata.service", operation: "eq", type: "string", value: "context-mcp" },
            { key: "event", operation: "eq", type: "string", value: "workspace_binding_opened" },
            { key: "source", operation: "eq", type: "string", value: "control_plane" },
            { key: "reason", operation: "eq", type: "string", value: "none_kept" },
          ],
        },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(`Observability refused the query (${response.status})`);
    const events = data.result?.events?.events ?? [];
    for (const event of events) {
      const workspace = workspaceOf(event);
      if (workspace !== null) opens.set(workspace, (opens.get(workspace) ?? 0) + 1);
    }
    offset = events.at(-1)?.$metadata?.id;
    if (events.length < PAGE || !offset) return { opens, whole: true };
  }
  return { opens, whole: false };
}

/** The table: workspaces and opens per word, then the totals. Counts only. */
export function table(opens, answer) {
  if (!Array.isArray(answer?.words) || answer.words.length !== opens.size) throw new Error("the query answered a different number of workspaces");
  const ids = [...opens.keys()];
  const rows = WORDS.map((word) => {
    const at = ids.filter((_, i) => answer.words[i] === word);
    return `| ${word} | ${at.length} | ${at.reduce((n, id) => n + opens.get(id), 0)} |`;
  });
  const total = [...opens.values()].reduce((n, k) => n + k, 0);
  const flagRow = typeof answer.flagRow === "string" && /^[a-z]{1,16}$/.test(answer.flagRow) ? answer.flagRow : answer.flagRow === null ? "none" : "other";
  return [`Console row for the flag: ${flagRow}`, "", "| flag on for it then | workspaces | opens |", "| --- | ---: | ---: |", ...rows, `| all | ${ids.length} | ${total} |`].join("\n");
}

function judged(workspaceIds, env) {
  if (workspaceIds.length === 0) return { flagRow: null, words: [] };
  // The ids are an argument to the CLI, never printed; its stderr is not passed through, since it can echo arguments.
  const out = execFileSync("npx", ["--yes", "convex@1.31.3", "run", "functions/privacyStaffWindow:judged", JSON.stringify({ workspaceIds })], {
    env: { ...process.env, CONVEX_DEPLOY_KEY: env.CONVEX_DEPLOY_KEY },
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 16 * 1024 * 1024,
  }).toString();
  return JSON.parse(out.slice(out.indexOf("{")));
}

async function main(env) {
  const stretch = windowOf(env.FROM, Number(env.MINUTES));
  const { opens, whole } = await readOpens({ ...stretch, accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  let answer;
  try {
    answer = judged([...opens.keys()], env);
  } catch {
    throw new Error("the Convex query failed (its output is not printed: it can carry the ids)");
  }
  const out = `### none_kept binding opens, by whether files.privacy-from-object was on for their workspace${whole ? "" : " (cut short: too many lines)"}\n\n${table(opens, answer)}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`privacy-staff-window: ${error.message}`);
    process.exitCode = 1;
  });
}
