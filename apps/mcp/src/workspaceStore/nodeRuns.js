/**
 * A turn or a helper on a person's own computer (`Assign.kind: "turn" | "helper"`): what the workspace object does
 * for one that it does not do for a job or a bot's run (docs/decisions/app-and-console/node-runs.md).
 *
 * - Whose: a turn, and a helper with no bot behind it, only on a computer its own person owns. A bot's helper keeps
 *   every rule its bot has (`machines.js` `admit`).
 * - Once: a run is known by its asker, its bot, `jobId` and `part`. The same key answers the run that is there; a
 *   higher part ends every earlier one first; a lower one is refused.
 * - Heard: a message is answered for by the runner, and one id is never sent on once it was taken.
 */

import protocol from "../../../../packages/shared/src/machineProtocol.cjs";
import { botOf } from "./machines.js";
import { pairedByService } from "./machineRoom.js";

const { invalid } = protocol;

export const isNode = (kind) => kind === "turn" || kind === "helper";

const FACT = { turn: "turnRuns", helper: "helperRuns" };
/** Whether a computer's runner was paired by its service, says it takes this kind, and can answer for it. */
export const takesNode = (machine, kind) => pairedByService(machine) && takes(machine.facts, kind);
const takes = (facts, kind) => facts?.[FACT[kind]] === true && facts.messageAcks === true && facts.runChecks === true;

/** How long a caller waits for the runner to say what became of a message, and for it to answer for a run. */
export const DELIVER_WAIT_MS = 10_000;
export const STATUS_WAIT_MS = 5_000;
/** Messages remembered on one run, and different steps; past the second, `ran` is not whole and says so. */
const MAIL_KEPT = 200;
const RAN_KEPT = 200;

const refused = (code) => Response.json({ ok: false, code });

/** Answers a runner owes: who waits for one, and the answer when it comes. In memory, as the waiting call is. */
export function runnerAnswers() {
  const waiting = new Map();
  return {
    /** `{answer, drop}`: the answer to `key`, or null once `ms` is up or it is dropped. */
    wait(key, ms) {
      let done;
      const answer = new Promise((resolve) => (done = resolve));
      const drop = () => finish(null);
      const timer = setTimeout(drop, ms);
      const finish = (value) => {
        clearTimeout(timer);
        waiting.get(key)?.delete(finish);
        if (waiting.get(key)?.size === 0) waiting.delete(key);
        done(value);
      };
      if (!waiting.has(key)) waiting.set(key, new Set());
      waiting.get(key).add(finish);
      return { answer, drop };
    },
    give(key, value) {
      for (const finish of [...(waiting.get(key) ?? [])]) finish(value);
    },
  };
}
export const mailKey = (runId, messageId) => `mail ${runId} ${messageId}`;
export const checkKey = (runId, askId) => `check ${runId} ${askId}`;

/** Whose run it is: its bot's owner and that bot, or the person who asked. */
function whoseOf(fields) {
  const bot = botOf(fields.bot);
  return { askerId: bot?.ownerId ?? fields.askerId, bot: bot?.name ?? null };
}

/**
 * The job id the runner is told. It ends an older part by this id and names a stranger's folder after it
 * (`machine-runner/src/confine.rs`), so it is made from whose run it is: no caller picks an id that is somebody else's
 * helper, or another bot's folder.
 */
export async function runnerJobId(fields) {
  const { askerId, bot } = whoseOf(fields);
  const whose = JSON.stringify([fields.kind, askerId, bot, fields.jobId]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(whose)));
  return `${fields.kind}_${Array.from(hash.slice(0, 24), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Never started: the runner would not take it, or it was never sent. The same part may be asked for again. */
const neverRan = (run) => run.state === "ended" && (typeof run.result?.refused === "string" || run.result?.unsent === true);

function attempts(machines, fields) {
  const { askerId, bot } = whoseOf(fields);
  const runs = machines.runsOfJob(fields.jobId).filter((run) => run.kind === fields.kind && run.askerId === askerId && (run.bot ?? null) === bot);
  return { same: runs.find((run) => run.part === fields.part && !neverRan(run)) ?? null, later: runs.some((run) => run.part > fields.part), earlier: runs.filter((run) => run.part < fields.part) };
}

/** Why this start is not a new run: a later part took over, or the run is already there. Null when it is one. */
export function notNew(machines, fields) {
  const { same, later } = attempts(machines, fields);
  if (later) return refused("superseded");
  return same === null ? null : Response.json({ ok: true, already: true, runId: same.runId, machineId: same.machineId, deadline: same.deadline, powers: same.powers, grant: same.grantHash });
}

/**
 * `ws.machine.claim`, before a grant is made for a start: the run already there, or every earlier part ended here and
 * named with what its grant is ended by, so the caller takes them back before the new one exists.
 */
export function claim(store, fields) {
  if (!isNode(fields.kind) || !Number.isSafeInteger(fields.part)) return refused("bad_assign");
  const there = notNew(store.machines, fields);
  if (there !== null) return there;
  const now = store.machines.now();
  const earlier = attempts(store.machines, fields).earlier.filter((run) => run.state !== "ended" || run.deadline > now);
  for (const run of earlier) {
    if (run.state === "ended") continue;
    // Best effort: a computer that is offline drops it on its next hello, and its grant is gone either way.
    store.machineSockets.send(run.machineId, { type: "cancel", runId: run.runId, reason: "superseded" });
    store.machines.end(run.runId, { outcome: "cancelled", error: "superseded" });
  }
  return Response.json({ ok: true, earlier: earlier.map(({ runId, kind, bot, grantHash, grantOwner }) => ({ runId, kind, bot, grantHash, grantOwner })) });
}

/** A message or an interrupt into a live turn or helper, answered only once its runner said what became of it. */
export async function tell(store, run, frame) {
  const { machines, machineSockets } = store;
  if (run.state === "ended") return refused("gone");
  const message = { ...frame, runId: run.runId, ack: true };
  if (invalid("ServerMessage", message) !== null) return refused("bad_message");
  const mail = run.mail ?? {};
  const known = Object.hasOwn(mail, message.messageId) ? mail[message.messageId] : null;
  if (known === "written" || known === "queued") return Response.json({ ok: true, state: known });
  if (known === "gone") return refused("gone");
  if (known === null && Object.keys(mail).length >= MAIL_KEPT) return refused("busy");
  // Kept before it goes: an answer for a message nobody sent changes nothing.
  machines.update(run.runId, { mail: { ...mail, [message.messageId]: "sent" } });
  const waiting = machineSockets.answers.wait(mailKey(run.runId, message.messageId), DELIVER_WAIT_MS);
  if (!machineSockets.send(run.machineId, message)) {
    waiting.drop();
    return refused("offline");
  }
  const state = await waiting.answer;
  if (state === null) return refused("no_answer");
  return state === "gone" ? refused("gone") : Response.json({ ok: true, state });
}

/** The runner's own word on one message: kept on the run, and the answer whoever sent it waits for. */
export function delivered(machines, answers, machineId, message) {
  const run = machines.run(message.runId);
  if (!run || run.machineId !== machineId || !Object.hasOwn(run.mail ?? {}, message.messageId)) return;
  machines.update(run.runId, { mail: { ...run.mail, [message.messageId]: message.state } });
  answers.give(mailKey(message.runId, message.messageId), message.state);
}

/**
 * `ws.machine.status`: the runner itself, asked after one run. `answered` is false when it could not be asked or did
 * not say; `state` is then only what was last known. A runner that no longer has the run ends it as lost
 * (`machineSockets.js` `runState`).
 */
export async function status(store, fields) {
  const { machines, machineSockets } = store;
  const run = machines.run(fields.runId);
  if (!run) return refused("unknown_run");
  const online = machineSockets.online(run.machineId);
  const now = () => machines.run(run.runId)?.state ?? "ended";
  if (run.state === "ended") return Response.json({ ok: true, answered: true, online, state: "ended" });
  if (!online || machines.get(run.machineId)?.facts?.runChecks !== true) return Response.json({ ok: true, answered: false, online, state: run.state });
  const askId = crypto.randomUUID();
  const waiting = machineSockets.answers.wait(checkKey(run.runId, askId), STATUS_WAIT_MS);
  if (!machineSockets.send(run.machineId, { type: "checkRun", runId: run.runId, askId })) waiting.drop();
  const said = await waiting.answer;
  if (said === null) return Response.json({ ok: true, answered: false, online: machineSockets.online(run.machineId), state: now() });
  return Response.json({ ok: true, answered: true, online: true, state: said.state === "running" ? now() : "ended", ...(Number.isSafeInteger(said.idleMs) ? { idleMs: said.idleMs } : {}) });
}

/**
 * What a step or a word adds to a turn's or a helper's row: when it last moved, every different step it took, and
 * whether one was missed. The caller decides from these whether the work may be done again, so a gap in the runner's
 * numbering is never passed over. Nothing for any other run.
 */
export function progress(run, now, { seq = null, step = null } = {}) {
  if (!isNode(run?.kind)) return {};
  const ran = run.ran ?? [];
  const fresh = step !== null && !ran.some((held) => held.tool === step.tool && held.action === step.action);
  const missed = run.missed === true || (seq !== null && seq > (run.lastStep ?? 0) + 1) || (fresh && ran.length >= RAN_KEPT);
  return { progressAt: now, ...(fresh && ran.length < RAN_KEPT ? { ran: [...ran, { tool: step.tool, action: step.action }] } : {}), ...(missed ? { missed: true } : {}) };
}

/**
 * What a result says failed, put on the turn's or the helper's row: the steps by number, and every tool and action no
 * call of which worked. Only what the row already holds is marked, so a runner can't add a call it never made here.
 * Failed is not "did nothing": a time-out is marked like a refusal, so nobody may repeat a call because of it.
 */
export function failures(run, { failedSteps = [], failedCalls = [] }) {
  if (!isNode(run?.kind)) return {};
  const marked = (list, failed) => list.map((held) => (failed(held) ? { ...held, failed: true } : held));
  return {
    ...(failedSteps.length > 0 ? { steps: marked(run.steps ?? [], (step) => failedSteps.includes(step.seq)) } : {}),
    ...(failedCalls.length > 0 ? { ran: marked(run.ran ?? [], (held) => failedCalls.some((call) => call.tool === held.tool && (call.action ?? null) === held.action)) } : {}),
  };
}

/** Steps the runner counted that never came: on a reconnect, and at the end. */
export const skipped = (run, lastStep) => (isNode(run?.kind) && Number.isSafeInteger(lastStep) && lastStep > (run.lastStep ?? 0) ? { missed: true } : {});
