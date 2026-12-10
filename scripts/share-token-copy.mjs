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
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The most live shares one workspace's copy carries (`shareTokens.js` `MAX_SHARE_ROWS`); past it the copy is refused whole. */
export const SHARES_CAP = 5000;
const DOOR_PATH = "/internal/workspace-store";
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
  const args = { apply: false, export: null, workspace: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--dry-run") args.apply = false;
    else if (a === "--export") args.export = argv[++i];
    else if (a === "--workspace") args.workspace = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.export) throw new Error("--export <snapshot.zip | folder | documents.jsonl> is required");
  return args;
}

function convexRun(name, payload) {
  execFileSync("npx", ["convex", "run", name, JSON.stringify(payload)], { stdio: ["ignore", "ignore", "inherit"] });
}

async function sendWorkspace(workspaceId, rows, at, env) {
  const origin = env.STORAGE_MOVER_ORIGIN?.replace(/\/$/, "");
  const secret = env.GATEWAY_SECRET;
  if (!origin || !secret) return "no_gateway";
  const ticket = randomBytes(32).toString("hex");
  convexRun("functions/texStoreTickets:mint", { hashedTicket: sha256Hex(ticket), workspaceId, owners: [`person:${workspaceId}`], now: Date.now() });
  const response = await fetch(`${origin}${DOOR_PATH}`, {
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
  if (!response.ok) return "refused";
  const answer = await response.json().catch(() => null);
  if (answer === null || typeof answer.error === "string") return "refused";
  return answer.kept === true ? "kept" : "older";
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  if (!existsSync(args.export)) throw new Error(`no such export: ${args.export}`);
  const now = Date.now();
  const plan = planCopy(readShareDocuments(args.export), now);
  const chosen = args.workspace ? plan.workspaces.filter((w) => w.workspaceId === args.workspace) : plan.workspaces;
  if (!args.apply) {
    console.log(JSON.stringify({ mode: "dry_run", ...plan.counts, workspacesChosen: chosen.length }));
    return 0;
  }
  const outcomes = {};
  for (const workspace of chosen) {
    const outcome = workspace.over ? "over_cap" : await sendWorkspace(workspace.workspaceId, workspace.rows, now, env);
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  }
  console.log(JSON.stringify({ mode: "apply", ...plan.counts, workspacesChosen: chosen.length, outcomes }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(String(error?.message ?? error));
    process.exit(1);
  });
}
