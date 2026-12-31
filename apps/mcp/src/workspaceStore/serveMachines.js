/**
 * The workspace object's machine calls (`ws.machine.*`): the gateway adds a
 * machine the control plane paired, the app's owner changes its settings, and
 * a job takes a slot, sends a run mail, interrupts or cancels it, and reads
 * what happened (docs/decisions/texting-assistant/machines.md).
 *
 * Who is asking was checked before the call arrived: the gateway checks the
 * app's session and role for settings, and only the texting Worker's job
 * objects reach the run calls. What is checked here is the machine's own
 * rules (`machines.js` `admit`), which no caller can widen: an assignment for
 * somebody the owner did not allow, past a limit, outside the folders, or on
 * a full machine is refused whatever the caller says.
 */

import protocol from "../../../../packages/shared/src/machineProtocol.cjs";
import { botOf, MachineRefused, machinesForBot, WORK_FOLDER } from "./machines.js";
import { boxesRuns, memoryOf, pairedByService, runsThere, worksAsOwn } from "./machineRoom.js";
import { machineRunners } from "./machineRunners.js";
import { priorCacheStopped, withSavedWork } from "./helperCache.js";
import { serveLogins } from "./loginRuns.js";
import { userOfHandle } from "./commentReach.js";
import { hostOn } from "./machineHost.js";
import { serveMacCall } from "./macSockets.js";
import { claim, isNode, notNew, runnerJobId, status, takesNode, tell } from "./nodeRuns.js";
import { heldRun, runVersion } from "./runWait.js";
import { addRun, cacheHours, projectDays, projectsOf, usedFor } from "./runUse.js";
import { awaySince } from "./serverWatch.js";
import { turnStart } from "./texGiven.js";

const { invalid, MAX_SERVER_FRAME_BYTES } = protocol;

export const MACHINE_OPS = Object.freeze({
  ADD: "ws.machine.add",
  LIST: "ws.machine.list",
  GET: "ws.machine.get",
  SET: "ws.machine.set",
  REMOVE: "ws.machine.remove",
  CLAIM: "ws.machine.claim",
  GIVEN: "ws.machine.given",
  TURN: "ws.machine.turn",
  ASSIGN: "ws.machine.assign",
  DELIVER: "ws.machine.deliver",
  INTERRUPT: "ws.machine.interrupt",
  CANCEL: "ws.machine.cancel",
  RUN: "ws.machine.run",
  STATUS: "ws.machine.status",
  ANSWER: "ws.machine.answer",
  RAISE: "ws.machine.raise",
  MAIL: "ws.machine.mail",
  SIGN_IN: "ws.machine.signIn",
  INSTALL: "ws.machine.install",
  HOST: "ws.machine.host",
  FOR_BOT: "ws.machine.forBot",
  RUNNERS: "ws.machine.runners",
  NOTES: "ws.machine.notes",
  LOGINS: "ws.machine.logins",
  UPTIME: "ws.machine.uptime",
  PROJECT_DAYS: "ws.machine.projectDays",
});
const OPS = new Set(Object.values(MACHINE_OPS));

const RUN_ID = /^run_[0-9a-f]{24}$/;
const refused = (code, extra = {}) => Response.json({ ok: false, code, ...extra });

function mintRunId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `run_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** What the app and the page see of a machine: everything but its key. */
function shown(store, machine) {
  const { publicKey: _key, ...rest } = machine;
  // What its runner can do, for the panel: "When I'm away" and bot runs need a runner that says so.
  return { ...rest, canAway: machine.facts?.whenRule === true, canBots: pairedByService(machine) && machine.facts?.botRuns === true, canKeepAll: boxesRuns(machine), asks: store.machines.pendingAsks(machine.id), online: store.machineSockets.online(machine.id), used: store.machines.used(machine.id), running: store.machines.liveRuns(machine.id).map((run) => ({ runId: run.runId, jobId: run.jobId, chat: run.chat, fromOwner: run.fromOwner, title: run.title ?? null, state: run.state, startedAt: run.startedAt })) };
}

/** The settings an assignment carries, or null when there are none (`machines/jobSettings.js` `computerJobSettingsOf`). */
function runSettings(settings) {
  if (!settings || typeof settings !== "object") return null;
  const kept = {};
  for (const key of ["claudeModel", "codexModel", "systemPrompt"]) if (typeof settings[key] === "string" && settings[key] !== "") kept[key] = settings[key];
  if (Number.isSafeInteger(settings.afterAnswerMs) && settings.afterAnswerMs >= 0) kept.afterAnswerMs = settings.afterAnswerMs;
  return Object.keys(kept).length > 0 ? kept : null;
}

/**
 * The websites whose login a bot's run may have Context add, as the gateway worked them out, or null. `whose` is what
 * each request is checked against (`loginRuns.js`): names, hashes and hosts, never a login.
 */
function loginsOf(fields, bot) {
  const asked = fields.logins;
  if (bot === null || asked === null || typeof asked !== "object") return null;
  const { whose, ...sent } = asked;
  const askingRun = typeof fields.askingRun === "string" && /^[0-9a-f]{64}$/.test(fields.askingRun) ? fields.askingRun : null;
  return { sent, kept: { environment: fields.environment, version: fields.version, ...(fields.wide ? { wide: fields.wide } : {}), ownerId: bot.ownerId, bot: bot.name, owner: whose.owner, grantHash: fields.grantHash ?? whose.grantHash, ...(askingRun === null ? {} : { askingRun }), hosts: sent.hosts, repos: whose.repos, ...(whose.flash ? { flash: whose.flash, flashEntry: whose.flashEntry, cardId: whose.cardId, cardEtag: whose.cardEtag } : {}), ...(whose.payer ? { payer: whose.payer } : {}) } };
}

/**
 * The run as it goes to a box: its environment, and words that say what is there (`botRunner/boxEnvironment.js`). Only
 * with its logins, and only to a runner that puts it there and holds the run to its network rule. Any other runner gets
 * the words that say those were not applied.
 */
function inBox(fields, machine, logins) {
  const { box } = fields;
  if (!box || logins === null || machine.facts?.environments !== true) return { brief: fields.brief, system: fields.system, settings: fields.settings };
  return { brief: box.brief ?? fields.brief, system: box.system ?? fields.system, settings: box.systemPrompt ? { ...fields.settings, systemPrompt: box.systemPrompt } : fields.settings, environment: box.environment };
}

function assign(store, fields) {
  const { machines, machineSockets } = store;
  const machineId = fields.machineId;
  const machine = machines.get(machineId);
  if (!machine) return refused("unknown_machine");
  if (fields.kind !== undefined && fields.kind !== "job" && fields.kind !== "bot" && !isNode(fields.kind)) return refused("bad_assign", { why: "kind" });
  // A bot's run (`kind: "bot"`, `bot: { ownerId, name }`): whose it is comes from the bot's owner, never from `fromOwner`.
  // A turn or a helper (`nodeRuns.js`): a helper may be a bot's, a turn never is.
  const node = isNode(fields.kind);
  const forBot = fields.kind === "bot" || (node && fields.bot !== undefined);
  const bot = forBot ? botOf(fields.bot) : null;
  if (forBot && (bot === null || fields.kind === "turn")) return refused("bad_assign", { why: "bot" });
  if (node && bot === null && fields.askerId !== machine.ownerId) return refused("not_owner");
  // Asked again here, at the moment it would start: two starts of one part make one run.
  const there = node ? notNew(machines, fields) : null;
  if (there !== null) return there;
  const logins = loginsOf(fields, bot);
  if (logins?.kept.flash && (!logins.kept.cardId || !logins.kept.cardEtag || !logins.kept.flashEntry || fields.wide)) return refused("bad_assign");
  const asked = bot !== null
    ? { chat: "bot", askerId: bot.ownerId, jobId: String(fields.jobId ?? "") }
    : { chat: String(fields.chat ?? ""), askerId: String(fields.askerId ?? ""), jobId: String(fields.jobId ?? "") };
  // "Ask me first" is the owner's own yes, kept here: never a caller's word that it was given.
  const ask = bot !== null
    ? { ...asked, bot, fromOwner: worksAsOwn(machine, bot.ownerId), tool: fields.tool, folder: fields.folder ?? WORK_FOLDER, dedicated: fields.dedicated === true, computerUse: false, environment: fields.environment ?? null, ...(fields.version !== undefined ? { version: fields.version } : {}), ...(fields.wide ? { wide: fields.wide } : {}), logins: logins !== null, ...(logins?.kept.flash ? { flashCard: logins.kept } : {}), starting: true }
    : node
      ? { ...asked, fromOwner: true, tool: fields.tool, folder: fields.kind === "turn" ? WORK_FOLDER : (fields.folder ?? WORK_FOLDER), computerUse: false }
      : { ...asked, fromOwner: fields.fromOwner === true, tool: fields.tool, folder: fields.folder, approved: machines.approved(machineId, asked), computerUse: fields.computerUse === true };
  // Whatever asks, a person's turn is light and work that says nothing is heavy; a bot's own turn has the turns' room (`machineRoom.js`).
  const size = { kind: fields.kind, weight: fields.weight, turn: fields.turn };
  const held = machines.admit(machineId, { ...ask, ...size }, machineSockets.online(machineId));
  if (held?.code === "ask_first") {
    const waiting = machines.ask(machineId, { ...asked, title: fields.title, chatName: fields.chatName });
    return refused(waiting.state === "no" ? "declined" : "ask_first", { askId: waiting.id });
  }
  // Counts and ids only: how often work waits, and for what, is read from here (server-boxes.md).
  if (held?.code === "busy") console.log(JSON.stringify({ event: "computer_full", machineId, jobId: asked.jobId, own: fields.turn !== undefined && fields.turn !== null, ...runsThere(machine, machines.liveRuns(machineId)) }));
  if (held !== null) return refused(held.code, held.until ? { until: held.until } : {});
  if (node && !takesNode(machine, fields.kind)) return refused("runnerTooOld");
  const powers = machines.powers(machineId, ask);
  const now = machines.now();
  // A part never runs past the machine's longest job, whatever the caller asked.
  const deadline = Math.min(Number.isSafeInteger(fields.deadline) ? fields.deadline : now + machine.limits.longestRunMs, now + machine.limits.longestRunMs);
  // Plain Claude Code for the owner and for anyone they let in (owner, 2026-11-04): the caller's permission stands.
  const permission = fields.permission;
  // The gateway mints the id first when it mints the run's grant for it (`machines/jobRoutes.js`).
  const runId = typeof fields.runId === "string" && RUN_ID.test(fields.runId) ? fields.runId : mintRunId();
  const words = inBox(fields, machine, logins);
  // A helper part after a cache-stop starts fresh with saved work: no old session, bounded recap in the brief.
  const prior = node && fields.kind === "helper" ? priorCacheStopped(machines, { jobId: fields.jobId, part: fields.part, askerId: ask.askerId, bot: bot?.name ?? null }) : null;
  const recap = prior === null ? null : withSavedWork(words.brief, prior);
  if (recap !== null) words.brief = recap.brief;
  const frame = {
    type: "assign",
    runId,
    jobId: node ? fields.runnerJobId : fields.jobId,
    part: fields.part,
    ...(typeof fields.title === "string" ? { title: fields.title.slice(0, 200) } : {}),
    tool: ask.tool,
    folder: ask.folder,
    ...(typeof fields.repo === "string" ? { repo: fields.repo } : {}),
    permission,
    brief: words.brief,
    doneWhen: fields.doneWhen ?? "",
    ...(typeof fields.advice === "string" ? { advice: fields.advice } : {}),
    ...(typeof fields.resumeSession === "string" && recap === null ? { resumeSession: fields.resumeSession } : {}),
    grant: fields.grant,
    deadline,
    fromOwner: ask.fromOwner,
    ...(typeof fields.asker === "string" ? { asker: fields.asker.slice(0, 100) } : {}),
    ...(typeof fields.chatName === "string" ? { chat: fields.chatName.slice(0, 100) } : {}),
    network: powers.network,
    helpers: powers.helpers,
    computerUse: powers.computerUse,
    // Only to a runner that says it takes them: an older one refuses a field it does not know.
    ...(machine.facts?.runSettings === true && runSettings(words.settings) ? { settings: runSettings(words.settings) } : {}),
    // Only where `admit` said yes: a computer kept for this person's bots, whose runner says it takes them.
    ...(logins !== null ? { logins: logins.sent } : {}),
    ...(words.environment ? { environment: words.environment } : {}),
    // Only to a runner that keeps a run to its size: any other refuses the field.
    ...(machine.facts?.sizedRuns === true ? { memoryMb: memoryOf(size) } : {}),
    // Only to a runner that says it takes bot runs (`admit` refused the others): an older one refuses the field.
    ...(!node && bot !== null && machine.facts?.botRuns === true ? { kind: "bot" } : {}),
    ...(node ? { kind: fields.kind, ...(bot !== null ? { forBot: true } : {}), ...(typeof words.system === "string" ? { system: words.system } : {}) } : {}),
  };
  // Never a bot's run sent as a plain job: a runner would give it a job's rules.
  if (bot !== null && !node && frame.kind !== "bot") return refused("runnerTooOld");
  const why = invalid("Assign", frame);
  if (why !== null) return refused("bad_assign", { why });
  if (node && new TextEncoder().encode(JSON.stringify(frame)).length > MAX_SERVER_FRAME_BYTES) return refused("too_large");
  const projects = bot === null ? [] : projectsFor(store, fields);
  if (recap !== null) console.log(JSON.stringify({ event: "helper_cache_resume", runId, jobId: fields.jobId, part: fields.part, priorRunId: prior.runId, calls: prior.cacheStopped.calls, percent: prior.cacheStopped.percent, steps: recap.steps, said: recap.said }));
  const run = machines.start({ runId, machineId, jobId: fields.jobId, chat: ask.chat, fromOwner: ask.fromOwner, askerId: ask.askerId, title: frame.title ?? null, part: fields.part, tool: ask.tool, deadline, session: frame.resumeSession ?? null, resumed: !!frame.resumeSession, memoryMb: memoryOf(size), ...(bot !== null ? { environment: ask.environment } : {}), ...(logins !== null ? { logins: logins.kept } : {}), ...(node ? { kind: fields.kind, powers, grantHash: fields.grantHash ?? null, ...(bot !== null ? { bot: bot.name, grantOwner: fields.grantOwner ?? null, ...(fields.turn ? { turn: fields.turn } : {}) } : {}) } : {}), ...(projects.length > 0 ? { projects } : {}) });
  if (!machineSockets.send(machineId, frame)) {
    machines.end(runId, { outcome: "lost", error: "offline", wallMs: 0, ...(node ? { unsent: true } : {}) });
    return refused("offline");
  }
  // A longer piece of work goes on in further parts, which are the same run.
  if (bot !== null && fields.part === 1) noteRun(store, run, bot.name);
  return Response.json({ ok: true, runId, deadline, powers, ...(node ? { machineId, grant: fields.grantHash ?? null } : {}) });
}

/** The projects the run is for, by id. The start stands whatever happens to the look. */
function projectsFor(store, fields) {
  try {
    return projectsOf(store.facts, fields.projects);
  } catch (error) {
    console.log(JSON.stringify({ event: "run_projects_unread", reason: String(error?.name ?? "Error") }));
    return [];
  }
}

/** Counts the run for its projects, or a bot's own turn for the bot. The start stands whatever happens to the count. */
function noteRun(store, run, name) {
  try {
    if (run.logins?.flash) return addRun(store.sql, run, store.machines.now(), run.logins.cardId);
    const card = usedFor(run).part === "turn" ? (store.areaRoutines?.bots?.cardOfMail(name) ?? null) : null;
    addRun(store.sql, run, store.machines.now(), card === null ? null : (store.rows.byPath(card.path)?.noteId ?? null));
  } catch (error) {
    console.log(JSON.stringify({ event: "project_run_uncounted", runId: run.runId, reason: String(error?.name ?? "Error") }));
  }
}

/** A bot's own turn refused for want of a place never began, so its messages wait instead of being lost (`texGiven.js`). */
function noteTurn(store, bot, code) {
  try {
    if (typeof bot?.name === "string") turnStart(store, bot.name, code);
  } catch (error) {
    // The start stands whatever happens to the note of it: a second one would be a second run.
    console.warn(JSON.stringify({ event: "turn_start_unnoted", message: String(error?.message ?? error).slice(0, 200) }));
  }
}

async function turnNoted(store, fields, answer) {
  if (!fields.turn) return answer;
  const said = await answer.clone().json();
  noteTurn(store, fields.bot, said.ok === true ? null : said.code);
  return answer;
}

/** The computers that would take a bot now, and since when all of its own have been away (`serverWatch.js`). `starting`: its own turn picks one of them to start on, so none is a refusal of it. */
function forBot(store, fields) {
  const machines = machinesForBot(store.machines, (id) => store.machineSockets.online(id), fields.bot, { machineId: fields.machineId, tool: fields.tool, folder: fields.folder, onlyOwn: fields.onlyOwn === true, dedicated: fields.dedicated === true, kind: fields.kind, weight: fields.weight, environment: fields.environment, version: fields.version, wide: fields.wide, logins: fields.logins === true });
  if (fields.starting === true && machines.length === 0) noteTurn(store, fields.bot, "busy");
  const since = awaySince(store.machines, (id) => store.machineSockets.online(id), fields.bot, fields, Date.now());
  return Response.json({ ok: true, machines, ...(since === null ? {} : { awaySince: since }) });
}

/** A frame for one live run, sent to its machine; refused when the run is not live. */
function toRun(store, runId, frame) {
  const run = store.machines.run(runId);
  if (run && isNode(run.kind) && frame.type !== "cancel") return tell(store, run, frame);
  if (!run || run.state === "ended") return refused("unknown_run");
  const message = { ...frame, runId };
  const why = invalid("ServerMessage", message);
  if (why !== null) return refused("bad_message", { why });
  return Response.json({ ok: store.machineSockets.send(run.machineId, message) });
}

/**
 * A note-mail line for a whole machine, not one run: a mailbox was joined from a session on it (`mail/deliver.js`).
 * `sent` is false when the machine is offline or gone; the line is in the note either way, which is the record.
 */
function mail(store, fields) {
  store.machineSockets.prune?.();
  const machine = store.machines.get(fields.id);
  if (!machine) return refused("unknown_machine");
  const frame = { type: "mail", ...fields.mail };
  const why = invalid("Mail", frame);
  if (why !== null) return refused("bad_message", { why });
  // Kept first: a send to a socket that died without closing looks fine, and the next hello hands it over again.
  store.machines.holdMail(machine.id, frame);
  return Response.json({ ok: true, sent: store.machineSockets.send(machine.id, frame) });
}

/** How long a sign-in from the app waits for its code, as the runner waits (`sign_in.rs` `CODE_WAIT`), and a little more. */
export const SIGN_IN_WAIT_MS = 16 * 60 * 1000;

function signInId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `si_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The owner signing a coding tool in from the app (`sign_in.rs` on the runner); who may was checked by the gateway
 * (`machines/appRoutes.js`, the computer's own owner only). Without a code: a new sign-in, sent to the runner, which
 * answers with the tool's link. With one: that code, for the sign-in waiting on it, handed straight on. The code is
 * in the frame and nowhere else: not on the machine's row, not in a refusal, not in a log.
 */
function signIn(store, fields) {
  const { machines, machineSockets } = store;
  const machine = machines.get(fields.id);
  if (!machine) return refused("unknown_machine");
  if (typeof fields.code !== "string") {
    if (!(machine.facts?.signIn ?? []).includes(fields.tool)) return refused("not_supported");
    const frame = { type: "signIn", signInId: signInId(), tool: fields.tool };
    if (invalid("ServerMessage", frame) !== null) return refused("bad_message");
    if (!machineSockets.send(machine.id, frame)) return refused("offline");
    return Response.json({ ok: true, machine: shown(store, machines.signIn(machine.id, { id: frame.signInId, tool: frame.tool, state: "starting" })) });
  }
  const held = machine.signIn;
  // A device sign-in (Codex) takes its code on the maker's page, never here.
  const waiting = held && held.id === fields.signInId && held.state === "link" && !held.userCode && machines.now() - held.at < SIGN_IN_WAIT_MS;
  if (!waiting) return refused("sign_in_ended");
  const frame = { type: "signIn", signInId: held.id, tool: held.tool, code: fields.code };
  // Its reason names the field, never the value.
  if (invalid("ServerMessage", frame) !== null) return refused("bad_code");
  if (!machineSockets.send(machine.id, frame)) return refused("offline");
  return Response.json({ ok: true, machine: shown(store, machines.signIn(machine.id, { id: held.id, tool: held.tool, state: "checking", ...(held.url ? { url: held.url } : {}) })) });
}

/** How long an install may be under way before another may start (`install.rs` `INSTALL_WAIT`, and a little more). */
export const INSTALL_WAIT_MS = 21 * 60 * 1000;

/**
 * The owner installing a coding tool from the app (`install.rs` on the runner); who may was checked by the gateway
 * (`machines/appRoutes.js`, the computer's own owner only). The frame names the tool and nothing else: the runner
 * alone decides what it downloads, checks and puts where. One install at a time.
 */
function install(store, fields) {
  const { machines, machineSockets } = store;
  const machine = machines.get(fields.id);
  if (!machine) return refused("unknown_machine");
  if (!(machine.facts?.install ?? []).includes(fields.tool)) return refused("not_supported");
  const held = machine.install;
  if (held && (held.state === "starting" || held.state === "working") && machines.now() - held.at < INSTALL_WAIT_MS) return refused("busy");
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const frame = { type: "install", installId: `in_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`, tool: fields.tool };
  if (invalid("ServerMessage", frame) !== null) return refused("bad_message");
  if (!machineSockets.send(machine.id, frame)) return refused("offline");
  return Response.json({ ok: true, machine: shown(store, machines.install(machine.id, { id: frame.installId, tool: frame.tool, state: "starting" })) });
}

/** A `ws.machine.*` call, or one for the person's own Mac (`ws.mac.*`, `macSockets.js`), or null when `op` is neither. */
export async function serveMachineCall(store, op, fields) {
  if (!OPS.has(op)) return await serveMacCall(store, op, fields);
  if (!store.machines || !store.machineSockets) return refused("not_served");
  try {
    switch (op) {
      case MACHINE_OPS.ADD:
        return Response.json({ ok: true, machine: shown(store, store.machines.add(fields.machine)) });
      case MACHINE_OPS.GIVEN:
        return Response.json({ ok: true, given: store.machines.grantGiven(String(fields.grantHash ?? "")) });
      // A bot's own turn, by the grant its run holds, while that run goes (`machines/turnTools.js`).
      case MACHINE_OPS.TURN:
        if (fields.execution === true) return Response.json({ ok: true, execution: store.machines.turnGiven(String(fields.grantHash ?? ""), true) });
        return Response.json({ ok: true, turn: store.machines.turnGiven(String(fields.grantHash ?? "")) });
      case MACHINE_OPS.LIST:
        store.machineSockets.prune?.();
        return Response.json({ ok: true, machines: store.machines.list().map((machine) => shown(store, machine)) });
      case MACHINE_OPS.MAIL:
        return mail(store, fields);
      case MACHINE_OPS.GET: {
        store.machineSockets.prune?.();
        const machine = store.machines.get(fields.id);
        return machine ? Response.json({ ok: true, machine: shown(store, machine) }) : refused("unknown_machine");
      }
      case MACHINE_OPS.SET: {
        // Whose bots may run on a computer is its own owner's choice, the workspace's owner's never: the caller
        // names who is acting (`by`), and a change to `bots` by anyone else, or by nobody named, is refused. So is
        // `dedicated`, which lets their bots use the computer's own sign-ins.
        if (fields.patch && (Object.hasOwn(fields.patch, "bots") || Object.hasOwn(fields.patch, "dedicated")) && (typeof fields.by !== "string" || store.machines.get(fields.id)?.ownerId !== fields.by)) {
          return refused(store.machines.get(fields.id) ? "not_allowed" : "unknown_machine");
        }
        const machine = store.machines.set(fields.id, fields.patch);
        store.machineSockets.rulesChanged(machine.id);
        return Response.json({ ok: true, machine: shown(store, machine) });
      }
      case MACHINE_OPS.REMOVE: {
        store.machineSockets.goodbye(fields.id, fields.reason === "replaced" ? "replaced" : "revoked");
        const ended = store.machines.remove(fields.id);
        return Response.json({ ok: true, ended: ended.map((run) => ({ runId: run.runId, jobId: run.jobId })) });
      }
      case MACHINE_OPS.ASSIGN:
        return await turnNoted(store, fields, assign(store, isNode(fields.kind) ? { ...fields, runnerJobId: await runnerJobId(fields) } : fields));
      case MACHINE_OPS.CLAIM:
        return claim(store, fields);
      case MACHINE_OPS.STATUS:
        return await status(store, fields);
      case MACHINE_OPS.DELIVER:
        return await toRun(store, fields.runId, { type: "message", messageId: fields.messageId, kind: fields.kind, from: fields.from, text: fields.text, ...(fields.app ? { app: fields.app } : {}), ...(fields.path ? { path: fields.path } : {}), ...(Number.isSafeInteger(fields.at) ? { at: fields.at } : {}) });
      case MACHINE_OPS.INTERRUPT:
        // Only Tex or the person may interrupt; the caller checked who, and this frame carries no authority of its own.
        return await toRun(store, fields.runId, { type: "interrupt", messageId: fields.messageId, from: fields.from, text: fields.text, ...(fields.path ? { path: fields.path } : {}) });
      case MACHINE_OPS.CANCEL: {
        // Its logins end here, whatever the computer does with the word it is sent (`loginRuns.js`).
        // A caller's or Tex's cancel is terminal, never the gateway cache stop's continuation.
        store.machines.update(fields.runId, { stoppedAt: store.machines.now(), cacheStopCancel: undefined });
        const answer = toRun(store, fields.runId, { type: "cancel", reason: fields.reason ?? "stopped" });
        const sent = (await answer.clone().json()).ok === true;
        // An offline machine's run ends here; an online one ends with the runner's result.
        if (!sent && store.machines.run(fields.runId)?.state !== "ended") store.machines.end(fields.runId, { outcome: "cancelled", error: "cancelled while offline" });
        // So does one its computer never answered for: nobody waits on a laptop that sleeps (`acceptWait.js`).
        if (sent) await store.machineSockets.stopping(fields.runId);
        // Stopping a turn or a helper that already ended, or ended just now, is done, not refused.
        return isNode(store.machines.run(fields.runId)?.kind) ? Response.json({ ok: true }) : answer;
      }
      case MACHINE_OPS.RAISE: {
        // "More time today" from the app; who may was checked by the gateway (`machines/appRoutes.js`).
        const machine = store.machines.raise(fields.id, fields.minutes);
        store.machineSockets.rulesChanged(machine.id);
        return Response.json({ ok: true, machine: shown(store, machine) });
      }
      case MACHINE_OPS.ANSWER: {
        // The owner's answer from the app; who is answering was checked by the gateway (`machines/appRoutes.js`).
        const answered = store.machines.answer(fields.id, fields.askId, fields.yes === true);
        if (answered === null) return refused("unknown_ask");
        if (answered.state === "yes" && fields.always === true) {
          const machine = store.machines.get(fields.id);
          const rule = machine?.chats[answered.chat];
          if (rule) {
            store.machines.set(fields.id, { chats: { ...machine.chats, [answered.chat]: { ...rule, always: [...rule.always, answered.askerId] } } });
            store.machineSockets.rulesChanged(fields.id);
          }
        }
        return Response.json({ ok: true, ask: answered });
      }
      case MACHINE_OPS.FOR_BOT:
        // The machines a bot's run could start on now: its owner's own, or the one named (`machines.js` `machinesForBot`).
        store.machineSockets.prune?.();
        return forBot(store, fields);
      case MACHINE_OPS.RUNNERS:
        // The computers a bot's card lets it use, each with what it can do (`machineRunners.js`).
        store.machineSockets.prune?.();
        return Response.json({ ok: true, runners: machineRunners(store.machines, (id) => store.machineSockets.online(id), fields.bot, { machineId: fields.machineId, environment: fields.environment, version: fields.version, wide: fields.wide, logins: fields.logins === true, loginTools: fields.loginTools, now: store.now?.() ?? Date.now() }) });
      case MACHINE_OPS.NOTES:
        // Where each computer's generated note now is, as the gateway just wrote it (`machines/machineNotes.js`), and
        // the disconnected ones whose note is still to be put away.
        for (const entry of Array.isArray(fields.record) ? fields.record.slice(0, 200) : []) store.machines.noted(entry?.id, entry?.note ?? null);
        return Response.json({ ok: true, gone: store.machines.goneNotes() });
      case MACHINE_OPS.UPTIME:
        // How much of each day the bots' server could take work, for the `source: server` sync (`serverWatch.js`).
        return Response.json({ ok: true, days: store.serverWatch.days() });
      case MACHINE_OPS.PROJECT_DAYS:
        // What each project's bot runs used each day, for the same sync (`runUse.js`).
        if (fields.hourly === true) return Response.json({ ok: true, hours: cacheHours(store.sql) });
        return Response.json({ ok: true, days: projectDays(store.sql) });
      case MACHINE_OPS.LOGINS:
        // A card names a person without the `@`, which a bot's name is read by.
        return Response.json(await serveLogins(store.machines, fields, { userOf: (name) => userOfHandle(store, store.commentPings, `@${name.replace(/^@/, "")}`) }));
      case MACHINE_OPS.SIGN_IN:
        return signIn(store, fields);
      case MACHINE_OPS.INSTALL:
        return install(store, fields);
      case MACHINE_OPS.HOST:
        return await hostOn(store, fields);
      case MACHINE_OPS.RUN: {
        // Held here until the run moves past the version its reader last saw, or the wait is up (`runWait.js`): the
        // job's reader is told of a step the moment the runner sends it, and reads no more often than that.
        const run = await heldRun(store.machines, fields);
        // The computer's name too, so the chat's history says where the work ran.
        return run ? Response.json({ ok: true, run, version: runVersion(run), online: store.machineSockets.online(run.machineId), machineName: store.machines.get(run.machineId)?.name ?? null }) : refused("unknown_run");
      }
    }
  } catch (error) {
    if (error instanceof MachineRefused) return refused(error.code);
    throw error;
  }
  return null;
}
