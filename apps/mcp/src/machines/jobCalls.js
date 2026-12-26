/** What every `/agent/machine/*` route shares (`jobRoutes.js`, `nodeRoutes.js`): its answers, its call to the workspace object, and whose run a run is. */

import { botOfRun } from "../botRunner/texBotCard.js";
import { sha256Hex } from "../controlPlane.js";
import { json } from "../http/responses.js";
import { callTexStore } from "../texStore/wire.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { isNode } from "../workspaceStore/nodeRuns.js";
import { reachedWorkspace } from "./reach.js";

export const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const RUN_ID = /^run_[0-9a-f]{24}$/;
/** A part never asks for longer than this; the object clamps to the machine's own longest run as well. */
export const MAX_PART_MS = 30 * 60 * 1000;
/** A bot's helper on a computer kept for its owner's bots: as long as in the cloud (`computers.md`, "A server only for your bots"). */
export const KEPT_PART_MS = 2 * 60 * 60 * 1000;

export const invalid = (detail) => json({ error: "invalid_request", error_description: detail }, 400);
export const refused = (code) => json({ ok: false, code });

export function mintRunId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `run_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export async function bodyOf(request) {
  try {
    const body = await request.json();
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

export async function call(env, workspaceId, op, fields) {
  const stub = workspaceStub(env, workspaceId);
  if (stub === null) return null;
  const response = await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ workspaceId, ...fields })));
  return await response.json();
}

/** The workspace a call names, when its grant reaches the runs already there, which a computer no longer lent still finishes: a bot's own run stays in its own, whatever else its person is in. */
export async function callerWorkspace(session, controlPlane, workspaceId) {
  if (botOfRun(session) === null) return await reachedWorkspace(session, controlPlane, workspaceId, null, { started: true });
  return typeof workspaceId === "string" && workspaceId === session.workspaceId ? { workspaceId } : null;
}

/**
 * Whether a bot's grant is one a run on a computer was handed, so the caller is a helper and not the bot; null when the
 * object did not say. The two grants look alike, and each start makes a fresh one: a helper let in here could go on
 * for ever, each starting the next before its own hour is up.
 */
export async function isHelpersGrant(env, session) {
  const answer = await call(env, session.workspaceId, "ws.machine.given", { grantHash: await sha256Hex(session.accessToken) }).catch(() => null);
  return typeof answer?.given === "boolean" ? answer.given : null;
}

/** Whether a run is this caller's: a bot reaches the helpers it started and nothing else of its person's, and a person's own texts reach no bot's helper, whose grant they could not end. */
function isTheirs(session, run) {
  if (run?.askerId !== session.actorUserId) return false;
  const bot = botOfRun(session);
  return bot === null ? !(isNode(run.kind) && run.bot !== undefined) : run.kind === "helper" && run.bot === bot;
}

/** A run of this caller's, or null: anybody else's reads as no run. */
export async function ownRun(env, session, workspaceId, runId, held = null) {
  // `held`: the reader's last version and how long it may wait for the next (`workspaceStore/runWait.js`); the
  // object checks whose run it is before it waits.
  const answer = await call(env, workspaceId, "ws.machine.run", { runId, ...(held === null ? {} : { seen: held.seen, waitMs: held.waitMs, askerId: session.actorUserId }) });
  if (answer?.ok !== true || !isTheirs(session, answer.run)) return null;
  return answer;
}

/**
 * Takes a run's own grant back; false when the control plane did not say it did. A bot's helper holds a run grant of
 * that bot (`botHelpers.js`), so it is ended by its hash and the bot's other runs go on; every other run's by the run.
 */
export async function runGrantEnded(controlPlane, workspaceId, run) {
  if (!isNode(run.kind) || run.bot === undefined) return (await controlPlane.texMachineRunRevoke(run.runId).catch(() => null)) !== null;
  if (typeof run.grantHash !== "string" || typeof run.grantOwner !== "string") return false;
  const ended = await controlPlane.botRunEnd(workspaceId, { owner: run.grantOwner, bot: run.bot, grants: [run.grantHash] }).catch(() => null);
  return ended?.status === "ended" || ended?.status === "none";
}

/** When a part asked for now ends, and the grant its runner is sent. */
export const partDeadline = (asked, at, most = MAX_PART_MS) => Math.min(Number.isSafeInteger(asked) ? asked : at + most, at + most);
export const grantFrame = (runGrant, deadline, origin) => ({ token: runGrant.accessToken, expiresAt: Math.min(runGrant.expiresAt, deadline), mcpUrl: `${origin.replace(/\/+$/, "")}/mcp` });
