/**
 * A chat's turn or a helper on the person's own computer, asked for by whatever drives it in the cloud
 * (docs/decisions/app-and-console/node-runs.md). Behind `bots.own-computers`: with it off, `notOn` and nothing else.
 *
 * - `POST /agent/machine/assign` with `kind: "turn"` `{ workspaceId, machineId, turnId, attempt, tool, permission,
 *   brief, system?, resumeSession?, deadline? }` or `kind: "helper"` `{ ..., jobId, part, folder? }` → `{ ok, runId,
 *   deadline, powers, grant, already? }`. `grant` is the run token's SHA-256, never the token. A start with the same key
 *   answers the run that is there; a higher attempt ends every earlier run and its grant before the new grant exists.
 * - `POST /agent/machine/status` `{ workspaceId, runId }` → `{ ok, answered, online, state, idleMs? }`: the runner
 *   itself, asked now.
 *
 * Both only ever on a computer the asking person owns: a turn carries what their chat knows, so a lent one is refused
 * whatever its rules say. A bot's own helper is not taken here: no field of a body makes work a bot's.
 */

import { sha256Hex } from "../controlPlane.js";
import { flagOn } from "../flags.js";
import { json } from "../http/responses.js";
import { TEXTS_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { isNode } from "../workspaceStore/nodeRuns.js";
import { backgroundedBrief } from "./jobBackground.js";
import { bodyOf, call, grantFrame, ID, invalid, mintRunId, ownRun, partDeadline, refused, RUN_ID } from "./jobCalls.js";
import { readComputerJobSettings } from "./jobSettings.js";
import { jobChatOf, reachedWorkspace } from "./reach.js";

const OWN_COMPUTERS_FLAG = "bots.own-computers";
const TOOLS = new Set(["claude", "codex"]);
const MAX_PARTS = 200;
const MAX_TURN_ID = 256;

export { isNode };

/** The key one start is known by, or null when the body has none. A turn's id may be any words, so it is hashed. */
async function keyOf(body) {
  const part = body.kind === "turn" ? body.attempt : body.part;
  if (!Number.isSafeInteger(part) || part < 1 || part > MAX_PARTS) return null;
  if (body.kind === "helper") return typeof body.jobId === "string" && ID.test(body.jobId) ? { jobId: body.jobId, part } : null;
  if (typeof body.turnId !== "string" || body.turnId === "" || body.turnId.length > MAX_TURN_ID) return null;
  return { jobId: `turn_${(await sha256Hex(body.turnId)).slice(0, 48)}`, part };
}

/** Takes a run's grant back; false when the control plane did not say it did. */
export const grantEnded = async (controlPlane, runId) => (await controlPlane.texMachineRunRevoke(runId).catch(() => null)) !== null;

const started = (answer) => json({ ok: true, runId: answer.runId, deadline: answer.deadline, powers: answer.powers, grant: answer.grant, ...(answer.already === true ? { already: true } : {}) });

export async function assignNode(body, { env, session, controlPlane, origin, now, store }) {
  if (!flagOn(session, OWN_COMPUTERS_FLAG)) return refused("notOn");
  if (typeof body.machineId !== "string" || !ID.test(body.machineId)) return invalid("machineId");
  if (body.bot !== undefined) return invalid("bot");
  if (!TOOLS.has(body.tool)) return refused("tool");
  if (body.system !== undefined && (typeof body.system !== "string" || body.system === "")) return invalid("system");
  const key = await keyOf(body);
  if (key === null) return invalid(body.kind === "turn" ? "turnId, attempt" : "jobId, part");
  // A group's grant acts for whoever tagged Tex there, on computers lent to the chat: never theirs alone.
  if (session.actorClientId !== TEXTS_CLIENT_ID) return refused("not_owner");
  const covered = await reachedWorkspace(session, controlPlane, body.workspaceId, body.machineId);
  if (covered === null) return refused("unknown_machine");
  const { workspaceId } = covered;
  const machine = await call(env, workspaceId, "ws.machine.get", { id: body.machineId });
  if (machine?.ok !== true) return refused("unknown_machine");
  if (machine.machine.ownerId !== session.actorUserId) return refused("not_owner");

  const run = { kind: body.kind, ...key, askerId: session.actorUserId };
  const claimed = await call(env, workspaceId, "ws.machine.claim", run);
  if (claimed?.ok !== true) return refused(claimed?.code ?? "server_error");
  if (claimed.already === true) return started(claimed);
  // An earlier attempt may still be at work somewhere: nothing new starts while its grant could act.
  const ended = await Promise.all(claimed.earlier.map((runId) => grantEnded(controlPlane, runId)));
  if (ended.includes(false)) return refused("supersede_failed");

  const deadline = partDeadline(body.deadline, now());
  const runId = mintRunId();
  const runGrant = await controlPlane.texMachineRunGrant({ parentToken: session.accessToken, machineId: body.machineId, runId, jobId: key.jobId, expiresAt: deadline });
  if (runGrant === null) return refused("grant");
  const answer = await call(env, workspaceId, "ws.machine.assign", {
    ...run,
    runId,
    machineId: body.machineId,
    title: body.title,
    tool: body.tool,
    ...(body.kind === "helper" ? { folder: body.folder, repo: body.repo } : {}),
    permission: body.permission,
    // With a system prompt of its own the brief is only what is new; without one the tool is told who it works for.
    brief: body.system === undefined && typeof body.brief === "string" && body.brief.trim() !== "" ? backgroundedBrief(session, body.brief, { machineName: machine.machine.name, fromOwner: true }) : body.brief,
    system: body.system,
    doneWhen: body.doneWhen,
    resumeSession: body.resumeSession,
    deadline,
    settings: store ? await readComputerJobSettings(store, session) : {},
    chatName: body.chatName,
    chat: jobChatOf(session),
    grant: grantFrame(runGrant, deadline, origin),
    grantHash: await sha256Hex(runGrant.accessToken),
  }).catch(() => null);
  if (answer?.ok === true && answer.already !== true) return started(answer);
  // Refused, or another start of the same part got there first: this grant is nobody's.
  await grantEnded(controlPlane, runId);
  if (answer?.ok === true) return started(answer);
  // No answer at all: it may have started, without a grant that works. Stopped, so it is not left at it.
  if (answer === null) await call(env, workspaceId, "ws.machine.cancel", { runId, reason: "stopped" }).catch(() => null);
  return json({ ok: false, code: answer?.code ?? "server_error", ...(answer?.until ? { until: answer.until } : {}) });
}

export async function statusRoute(request, env, session, controlPlane) {
  if (!flagOn(session, OWN_COMPUTERS_FLAG)) return refused("notOn");
  const body = await bodyOf(request);
  if (body === null) return invalid("body");
  const covered = await reachedWorkspace(session, controlPlane, body.workspaceId);
  if (covered === null || typeof body.runId !== "string" || !RUN_ID.test(body.runId)) return refused("unknown_run");
  const held = await ownRun(env, session, covered.workspaceId, body.runId);
  if (held === null || !isNode(held.run.kind)) return refused("unknown_run");
  const answer = await call(env, covered.workspaceId, "ws.machine.status", { runId: body.runId });
  return answer?.ok === true ? json(answer) : refused(answer?.code ?? "server_error");
}

/** What a read of a turn or a helper says beyond a job's: whether the work may be done again hangs on these. */
export const nodeFacts = (run) => (isNode(run.kind) ? { kind: run.kind, lastProgressAt: run.progressAt ?? null, ran: run.ran ?? [], stepsMissed: run.missed === true } : {});
