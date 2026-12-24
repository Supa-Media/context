#!/usr/bin/env node
/**
 * Of the gateway's `none_kept` binding opens in one stretch, how many were on a workspace that
 * `files.privacy-from-object` judged by the object's rules while it was on for staff (SUPA-93 step 1: 2026-12-23
 * 18:43Z to 20:44Z). Those opens asked `/gateway/binding` holding the object's rules (`apps/mcp/src/sessionStore.js`),
 * so they are the only ones the flag could change. `judge` says for each workspace whether the flag was on for it then
 * (on its object, every member staff), from the deployment's existing tables read with `convex data`: no Convex
 * function is added for it (scripts/check-convex-scope.mjs).
 *
 * The workspace ids, member rows and addresses stay in this process: they are read, joined, and dropped. The run page
 * of this public repository is read by anyone, so only counts are printed, and the CLI's stderr is never passed
 * through. Read-only.
 *
 *   cd apps/convex && CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... CONVEX_DEPLOY_KEY=... FROM=2026-12-23T18:43:00Z MINUTES=121 node ../../scripts/privacy-staff-window.mjs
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { windowOf } from "./mail-read-timings.mjs";

const PAGE = 500;
const PAGES = 40;
const ID = /^[a-z0-9]{10,64}$/;
export const WORDS = Object.freeze(["staff_judged", "not_all_staff", "members_out_of_range", "not_object", "unknown"]);
const FLAG = "files.privacy-from-object";
/** `PRIVACY_FROM_OBJECT_MAX_MEMBERS` in `apps/convex/functions/nodesPrivacy.ts`. */
const MAX_MEMBERS = 25;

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
  if (!Array.isArray(answer?.words) || answer.words.length !== opens.size) throw new Error("the reads answered a different number of workspaces");
  const ids = [...opens.keys()];
  const rows = WORDS.map((word) => {
    const at = ids.filter((_, i) => answer.words[i] === word);
    return `| ${word} | ${at.length} | ${at.reduce((n, id) => n + opens.get(id), 0)} |`;
  });
  const total = [...opens.values()].reduce((n, k) => n + k, 0);
  const flagRow = typeof answer.flagRow === "string" && /^[a-z]{1,16}$/.test(answer.flagRow) ? answer.flagRow : answer.flagRow === null ? "none" : "other";
  const named = Number.isInteger(answer.named) ? answer.named : 0;
  const groups = Number.isInteger(answer.groups) ? answer.groups : 0;
  return [
    `Console row for the flag: ${flagRow}; people named on it: ${named}; groups named on it: ${groups}`,
    "",
    "| flag on for it then | workspaces | opens |",
    "| --- | ---: | ---: |",
    ...rows,
    `| all | ${ids.length} | ${total} |`,
    "",
    `Of the staff_judged workspaces, with a share link to a named reader live in the window: ${Number.isInteger(answer.namedShares) ? answer.namedShares : "not read"}`,
    `Notes there whose only grants come from share links now (upper bound on rows that could read wider): ${Number.isInteger(answer.shareOnly) ? answer.shareOnly : "not read"}`,
  ].join("\n");
}

/** `parseAdminEmails` (`apps/convex/functions/lib/admin.ts`): split on commas and whitespace, trimmed, lowercased. */
export function parseAdminEmails(raw) {
  if (typeof raw !== "string") return new Set();
  return new Set(raw.split(/[\s,]+/).map((entry) => entry.trim().toLowerCase()).filter((entry) => entry.length > 0));
}

/**
 * For each workspace, whether the flag was on for it with `staff: true` in code (#1345 to #1373): what
 * `privacyFromObject` (`nodesPrivacy.ts`) asks of `flagOnForEveryMember` (`lib/featureFlags.ts`). On its object
 * (`workspaceObjectHomes`), 1 to `MAX_MEMBERS` members, and every member on: verified and on `ADMIN_EMAILS`
 * (`userIsStaff`), or named on the flag. A console row of `off` turns it off for staff too; `everyone` turns it on
 * for every member. Groups named on the flag are counted in the table, not followed, so a nonzero group count means
 * `not_all_staff` may be short by those members.
 */
export function judge(workspaceIds, { homes, members, users, flagRows, flagPeople, flagGroups, adminEmails, shares = [], grants = null, from = 0 }) {
  const flagRow = flagRows.find((row) => row.flagId === FLAG) ?? null;
  const named = new Set(flagPeople.filter((row) => row.flagId === FLAG).map((row) => row.userId));
  const groups = flagGroups.filter((row) => row.flagId === FLAG).length;
  const home = new Map(homes.map((row) => [row.workspaceId, row.home]));
  const byWorkspace = new Map();
  for (const row of members) {
    if (!byWorkspace.has(row.workspaceId)) byWorkspace.set(row.workspaceId, []);
    byWorkspace.get(row.workspaceId).push(row.userId);
  }
  const user = new Map(users.map((row) => [row._id, row]));
  const mode = flagRow?.mode ?? "people";
  const staff = (userId) => {
    const row = user.get(userId);
    return row !== undefined && row.emailVerificationTime !== undefined && typeof row.email === "string" && adminEmails.has(row.email.trim().toLowerCase());
  };
  const words = workspaceIds.map((id) => {
    if (!home.has(id) && !byWorkspace.has(id)) return "unknown";
    if (home.get(id) !== "object") return "not_object";
    const people = byWorkspace.get(id) ?? [];
    if (people.length === 0 || people.length > MAX_MEMBERS) return "members_out_of_range";
    if (mode === "off") return "not_all_staff";
    if (mode === "everyone") return "staff_judged";
    return people.every((userId) => staff(userId) || (mode === "people" && named.has(userId))) ? "staff_judged" : "not_all_staff";
  });
  // The one way an object's rules came out other than Convex's in the window (#1395): an object access write took a
  // share link's named reader off a row Convex still kept. Only a workspace with such a link, live at some point in
  // the window, could have had it.
  const withNamed = new Set(
    shares
      .filter((row) => (row.recipientKind === "name" || row.recipientKind === "email") && (row.status === "active" || (typeof row.revokedAt === "number" && row.revokedAt >= from)))
      .map((row) => row.workspaceId),
  );
  const atRisk = new Set(workspaceIds.filter((id, i) => words[i] === "staff_judged" && withNamed.has(id)));
  const namedShares = atRisk.size;
  // Where the object could have read wider than Convex (#1395 with an inherit write): Convex kept a row whose only
  // grants came from share links, which renders token-only for members, while the object's row had no list and
  // inherited. Counted per note from `nodeAccess`, without the base (on `nodes`, too large for one read), so this is
  // an upper bound: a note counted here may have a team or private base, where the two agree or the object is narrower.
  let shareOnly = null;
  if (Array.isArray(grants)) {
    const sources = new Map();
    for (const row of grants) {
      if (!atRisk.has(row.workspaceId)) continue;
      if (!sources.has(row.nodeId)) sources.set(row.nodeId, new Set());
      sources.get(row.nodeId).add(row.source);
    }
    shareOnly = [...sources.values()].filter((set) => set.size === 1 && set.has("share")).length;
  }
  return { flagRow: flagRow?.mode ?? null, named: named.size, groups, words, namedShares, shareOnly };
}

// Convex refuses a page over 32,000 items and the CLI asks for --limit + 1 (reserved-names-occupancy.yml), so a
// read that returns LIMIT rows may be cut short, and the job refuses rather than count from part of a table.
const LIMIT = 31999;

/** One table's rows, as `convex data` JSON lines. Run from apps/convex. Its stderr is never printed. */
function tableRows(name, run) {
  const out = run(["convex", "data", name, "--limit", String(LIMIT), "--format", "jsonLines"]);
  const rows = out.split("\n").filter((text) => text.startsWith("{")).map((text) => JSON.parse(text));
  if (rows.length >= LIMIT) throw new Error(`${name} holds more rows than one read returns`);
  return rows;
}

function npx(args, env) {
  return execFileSync("npx", args, {
    env: { ...process.env, CONVEX_DEPLOY_KEY: env.CONVEX_DEPLOY_KEY },
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 512 * 1024 * 1024,
  }).toString();
}

/** Every read the judgement needs, from the deployment's existing tables and env. Nothing is added to Convex. */
export function readConvex(env, run = (args) => npx(args, env)) {
  const read = (name) => {
    try {
      return tableRows(name, run);
    } catch (error) {
      throw new Error(`reading ${name} failed${/more rows/.test(error.message) ? ": too many rows for one read" : ""}`);
    }
  };
  let raw;
  try {
    raw = run(["convex", "env", "get", "ADMIN_EMAILS"]);
  } catch {
    throw new Error("reading ADMIN_EMAILS failed");
  }
  return {
    homes: read("workspaceObjectHomes"),
    members: read("workspaceMembers"),
    users: read("users"),
    flagRows: read("featureFlags"),
    flagPeople: read("featureFlagPeople"),
    flagGroups: read("featureFlagGroups"),
    shares: read("noteShares"),
    grants: read("nodeAccess"),
    adminEmails: parseAdminEmails(raw),
  };
}

async function main(env) {
  const stretch = windowOf(env.FROM, Number(env.MINUTES));
  const { opens, whole } = await readOpens({ ...stretch, accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  const answer = judge([...opens.keys()], { ...readConvex(env), from: stretch.from });
  const out = `### none_kept binding opens, by whether files.privacy-from-object was on for their workspace${whole ? "" : " (cut short: too many lines)"}\n\nMembership and homes as read now, not as they were in the window.\n\n${table(opens, answer)}\n`;
  console.log(out);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(`privacy-staff-window: ${error.message}`);
    process.exitCode = 1;
  });
}
