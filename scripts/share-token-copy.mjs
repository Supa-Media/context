#!/usr/bin/env node
/**
 * The share-token copy into workspace objects, as a `scripts/` job (projects/off-convex/share-tokens-out.md, step 2;
 * the follow-up to context#695, which landed the object-side half and dropped the Convex copy because the Convex scope
 * guard refuses new Convex entries outside sign-in).
 *
 * No new Convex function. The job reads `noteShares` from a Convex snapshot export (`npx convex export --path
 * <file>.zip`, an existing read-only Convex entry that runs no function) and sends each workspace's whole set of live
 * shares, with only the sha256 of each token, to that workspace's object through the gateway's existing door
 * (`POST /internal/workspace-store`, `ws.shares.replace`). The door needs a ticket, minted through the existing
 * internal mutation `functions/texStoreTickets:mint` (the same one `consoleWorkspaceClient` uses). The object writes
 * the gateway's hash index (`share:<sha256>`) for each old link itself.
 *
 *   node scripts/share-token-copy.mjs --export <snapshot.zip | folder | noteShares/documents.jsonl>            # dry run
 *   node scripts/share-token-copy.mjs --export <...> --apply [--workspace <id>]                               # sends
 *
 * A dry run (the default) contacts nothing and prints counts only: workspaces, live shares to send, and what was left
 * out by reason. `--apply` sends and prints counts and outcomes only. Neither ever prints a token, a hash or a
 * recipient. `--apply` also needs GATEWAY_SECRET, STORAGE_MOVER_ORIGIN and a Convex deployment the CLI can reach
 * (CONVEX_DEPLOYMENT or CONVEX_DEPLOY_KEY); running it against prod needs Seyi's yes.
 *
 * Only a live share is copied: a revoked or expired one is left out, so the copy's whole set is the live set and a
 * revoke reaches the object as the row's absence. A share with no `entryNoteId` is left out and counted: its link keeps
 * resolving through Convex, which still answers every link until the readers switch (step 4). Nothing reads the
 * object's rows to answer a link yet, and `shares.tokens-in-objects` stays off.
 *
 * The copy's epoch (`at`) is the time the export was taken, not the time the job runs: the object keeps a copy only if
 * no newer copy is held (`held > at` refuses), so ordering by apply time would let an older export applied later win
 * and bring back a share deleted after the snapshot (an account or workspace teardown). It comes from `--at <ms|ISO>`
 * or from the export file's own modification time, and an export older than `--max-age-hours` (default 24) is refused.
 *
 * Handling the export: `noteShares.token` is the raw token on legacy rows, so a Convex snapshot export is a dump of
 * live share tokens (and of the sign-in tables). Export it to a path outside this repo, readable only by you
 * (`umask 077`, then `chmod 600`), delete it after the run, and never commit, upload or attach it. The job refuses an
 * export inside the repo unless git ignores it, and warns when the export is readable by others.
 *
 * Exit codes: 0 only when every chosen workspace was kept (or the run was a dry run). Any `refused`, `no_gateway`,
 * `over_cap`, `older`, or any kept row the object could not index (`unindexed` > 0) exits 1, so a scheduler cannot
 * report a partial copy as clean. Only counts are printed, never ids.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

/** The most live shares one workspace's copy carries (`shareTokens.js` `MAX_SHARE_ROWS`); past it the copy is refused whole. */
export const SHARES_CAP = 5000;
const DOOR_PATH = "/internal/workspace-store";
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** An export older than this is refused unless `--max-age-hours` says otherwise. */
export const DEFAULT_MAX_AGE_HOURS = 24;
const LEGACY_TOKEN = /^[0-9a-f]{64}$/;
const OBJECT_TOKEN = /^cst1\.[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{43}$/;

const sha256Hex = (text) => createHash("sha256").update(text, "utf8").digest("hex");

/** Live: active and not expired (`lib/shares/standing.ts` `isLive`). */
export const isLive = (share, now) => share.status === "active" && (share.expiresAt === undefined || share.expiresAt > now);

/** The object's row for `share` (`lib/shares/objectCopy.ts` in #695 before it was dropped), or why it is left out. */
export function shareObjectRow(share, now) {
  if (!isLive(share, now)) return { skipped: "not_live" };
  if (share.entryNoteId === undefined || share.entryNoteId === "") return { skipped: "no_note_id" };
  const format = LEGACY_TOKEN.test(share.token) ? "legacy" : OBJECT_TOKEN.test(share.token) ? "object" : null;
  if (format === null) return { skipped: "token_shape" };
  const addressed = share.recipientKind === "name" || share.recipientKind === "email";
  return {
    row: {
      tokenHash: sha256Hex(share.token),
      format,
      shareId: String(share._id),
      entryNoteId: share.entryNoteId,
      entryKind: share.entryKind ?? "note",
      recipientKind: share.recipientKind,
      recipient: addressed ? share.recipient : "",
      recipientHeldSince: share.recipientHeldSince ?? null,
      sharedBy: String(share.createdBy),
      createdAt: share.createdAt,
      expiresAt: share.expiresAt ?? null,
    },
  };
}

/** Read `noteShares/documents.jsonl` from a snapshot zip, an extracted snapshot folder, or the jsonl file itself. */
export function readShareDocuments(path) {
  let text;
  if (statSync(path).isDirectory()) text = readFileSync(join(path, "noteShares", "documents.jsonl"), "utf8");
  else if (path.endsWith(".zip")) text = execFileSync("unzip", ["-p", path, "noteShares/documents.jsonl"], { encoding: "utf8", maxBuffer: 1 << 30 });
  else text = readFileSync(path, "utf8");
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
}

/** Group the export's shares by workspace and build each workspace's rows. */
export function planCopy(shares, now) {
  const byWorkspace = new Map();
  for (const share of shares) {
    const id = String(share.workspaceId);
    if (!byWorkspace.has(id)) byWorkspace.set(id, []);
    byWorkspace.get(id).push(share);
  }
  const workspaces = [];
  const skipped = {};
  let rows = 0;
  for (const [workspaceId, list] of byWorkspace) {
    const out = [];
    for (const share of list) {
      const answer = shareObjectRow(share, now);
      if ("row" in answer) out.push(answer.row);
      else skipped[answer.skipped] = (skipped[answer.skipped] ?? 0) + 1;
    }
    if (out.length > SHARES_CAP) {
      workspaces.push({ workspaceId, rows: [], over: true });
      continue;
    }
    rows += out.length;
    workspaces.push({ workspaceId, rows: out, over: false });
  }
  return { workspaces, counts: { sharesInExport: shares.length, workspaces: byWorkspace.size, rowsToSend: rows, skipped } };
}

function parseArgs(argv) {
  const args = { apply: false, export: null, workspace: null, at: null, maxAgeHours: DEFAULT_MAX_AGE_HOURS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--dry-run") args.apply = false;
    else if (a === "--export") args.export = argv[++i];
    else if (a === "--workspace") args.workspace = argv[++i];
    else if (a === "--at") args.at = argv[++i];
    else if (a === "--max-age-hours") args.maxAgeHours = Number(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.export) throw new Error("--export <snapshot.zip | folder | documents.jsonl> is required");
  if (!Number.isFinite(args.maxAgeHours) || args.maxAgeHours <= 0) throw new Error("--max-age-hours must be a positive number");
  return args;
}

/** `--at` as epoch ms (a number or an ISO time), or null. */
export function parseAt(value) {
  if (value === null || value === undefined) return null;
  const ms = /^\d+$/.test(String(value)) ? Number(value) : Date.parse(String(value));
  if (!Number.isFinite(ms) || ms <= 0) throw new Error("--at must be epoch milliseconds or an ISO time");
  return ms;
}

const inside = (root, path) => {
  const rel = relative(root, resolve(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

function gitIgnores(path) {
  try {
    execFileSync("git", ["-C", REPO_ROOT, "check-ignore", "-q", resolve(path)], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * The export's read time: `--at` when given, else the export file's modification time (when the snapshot was written,
 * as long as it was not copied or touched since; pass `--at` if unsure).
 */
export function exportReadAt(path, explicit, now) {
  const at = explicit ?? Math.floor(statSync(path).mtimeMs);
  if (at > now + 60_000) throw new Error("the export's read time is in the future; check --at or the file's time");
  return at;
}

function convexRun(name, payload) {
  execFileSync("npx", ["convex", "run", name, JSON.stringify(payload)], { cwd: REPO_ROOT, stdio: ["ignore", "ignore", "inherit"] });
}

/**
 * Send one workspace's whole live set with epoch `at`. Answers `{ outcome, unindexed }`; `outcome` is `kept`,
 * `older` (the object holds a newer copy), `refused` or `no_gateway`.
 */
async function sendWorkspace(workspaceId, rows, at, env, deps) {
  const origin = env.STORAGE_MOVER_ORIGIN?.replace(/\/$/, "");
  const secret = env.GATEWAY_SECRET;
  if (!origin || !secret) return { outcome: "no_gateway", unindexed: 0 };
  const ticket = randomBytes(32).toString("hex");
  deps.mint("functions/texStoreTickets:mint", { hashedTicket: sha256Hex(ticket), workspaceId, owners: [`person:${workspaceId}`], now: Date.now() });
  const response = await deps.fetch(`${origin}${DOOR_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "x-workspace-ticket": ticket,
      "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.shares.replace" })),
      "x-door-caller": "shareCopyScript",
      "content-type": "application/json",
    },
    body: JSON.stringify({ rows, at }),
  });
  if (!response.ok) return { outcome: "refused", unindexed: 0 };
  const answer = await response.json().catch(() => null);
  if (answer === null || typeof answer.error === "string" || answer.served === false) return { outcome: "refused", unindexed: 0 };
  if (answer.kept !== true) return { outcome: "older", unindexed: 0 };
  return { outcome: "kept", unindexed: Number.isInteger(answer.unindexed) ? answer.unindexed : 0 };
}

export async function main(argv = process.argv.slice(2), env = process.env, deps = {}) {
  const io = { mint: deps.mint ?? convexRun, fetch: deps.fetch ?? fetch, now: deps.now ?? Date.now, warn: deps.warn ?? ((m) => console.error(m)) };
  const args = parseArgs(argv);
  if (!existsSync(args.export)) throw new Error(`no such export: ${args.export}`);
  if (inside(REPO_ROOT, args.export) && !gitIgnores(args.export)) {
    throw new Error("the export is inside the repo and git does not ignore it; a snapshot export holds live share tokens, keep it outside the repo");
  }
  if ((statSync(args.export).mode & 0o077) !== 0) {
    io.warn("warning: the export is readable by other users; chmod 600 it (it holds live share tokens) and delete it after the run");
  }
  const now = io.now();
  const at = exportReadAt(args.export, parseAt(args.at), now);
  const ageHours = (now - at) / 3_600_000;
  if (ageHours > args.maxAgeHours) {
    throw new Error(`the export is ${ageHours.toFixed(1)} h old, older than ${args.maxAgeHours} h; take a fresh export (a stale one can bring back deleted shares)`);
  }
  // Liveness is judged at the export's read time: that is the set the snapshot held.
  const plan = planCopy(readShareDocuments(args.export), at);
  const chosen = args.workspace ? plan.workspaces.filter((w) => w.workspaceId === args.workspace) : plan.workspaces;
  const timing = { exportReadAt: new Date(at).toISOString(), exportAgeHours: Number(ageHours.toFixed(2)) };
  if (!args.apply) {
    console.log(JSON.stringify({ mode: "dry_run", ...plan.counts, workspacesChosen: chosen.length, ...timing }));
    return 0;
  }
  const outcomes = {};
  let unindexed = 0;
  for (const workspace of chosen) {
    const answer = workspace.over ? { outcome: "over_cap", unindexed: 0 } : await sendWorkspace(workspace.workspaceId, workspace.rows, at, env, io);
    outcomes[answer.outcome] = (outcomes[answer.outcome] ?? 0) + 1;
    unindexed += answer.unindexed;
  }
  const clean = chosen.length > 0 && Object.keys(outcomes).every((k) => k === "kept") && unindexed === 0;
  console.log(JSON.stringify({ mode: "apply", ...plan.counts, workspacesChosen: chosen.length, ...timing, outcomes, unindexed }));
  return clean ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(String(error?.message ?? error));
    process.exit(1);
  });
}
