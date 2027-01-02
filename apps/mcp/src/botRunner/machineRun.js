/**
 * A bot whose card says `runs_on: computer`, run on a computer its people lend (SUPA-316;
 * docs/decisions/app-and-console/computers.md, "A bot run on a machine" and "When no computer can take it").
 *
 * This is the workspace object's side. `deliver.js` hands an item for such a bot here instead of to the bot runner
 * Worker or a webhook, and this keeps **one pending row per bot** in the object's SQLite: the bot, its owner's handle,
 * the item's kind and note path, whether it is urgent, and times. Never a line of mail: the mail stays in the bot's
 * mailbox, so nothing is lost if a row is.
 *
 * A row is tried when it is due (the card's `batch_minutes`, at once for a person's line), and again when a machine
 * connects, reports its status or finishes a run, and on the object's alarm. There is no queue inside a machine. A try
 * first asks the object's own machine rows whether any computer would admit the bot (`machinesForBot`), so a bot
 * waiting on an offline laptop mints no grant; only then does it go through the gate (`machineRunGate.js`), which
 * mints the bot's run grant, re-reads the card as its person, refuses a bot that needs secrets, and comes back to
 * `place` here to pick the machine and send the assignment (`kind: "bot"`, the `@work` folder, never computer use).
 *
 * When the run's result arrives the row is cleared (or kept, if more arrived meanwhile), the transcript is written
 * beside the bot's card and the run's grant is ended (`finishComputerRun`), and only then is the next run tried.
 *
 * Machine events for a bot's run come here and never reach Tex (`routeMachineEvent`).
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botPresence from "../../../../packages/shared/src/botPresence.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { callTexStore } from "../texStore/wire.js";
import { workspaceStub } from "../workspaceStore/api.js";
import { dedicatedTo, loginAsk, machinesForBot, WORK_FOLDER } from "../workspaceStore/machines.js";
import { isNode } from "../workspaceStore/nodeRuns.js";
import { MACHINE_OPS, serveMachineCall } from "../workspaceStore/serveMachines.js";
import { asksLeft, asksOn, asksTaken, askOf, stoppedAsks, withAsk } from "./askThreads.js";

const { cardOwner } = botFolders;
const { ANY_COMPUTER, runSettings, runsOnComputer, COMPUTER_HARNESSES } = botRunner;

/** The workspace object's call for a computer bot: its status, a stop, a wake (`serve` below). */
export const BOT_COMPUTER_OP = "ws.bot.computer";

const SCHEMA = [
  // One row per bot with an item waiting or a run going. Kinds, a note's path and times: never mail text, never a grant.
  // `asks` is which mail threads its people wait in, by note and thread id (`askThreads.js`), for the chat's "Working".
  // `grant_hash` names the running run's own grant, so its end ends that one and no other run's; it opens nothing.
  `CREATE TABLE IF NOT EXISTS ws_bot_computer (bot TEXT PRIMARY KEY, owner TEXT NOT NULL, owner_id TEXT, kind TEXT NOT NULL, note TEXT, urgent INTEGER NOT NULL DEFAULT 0, items INTEGER NOT NULL DEFAULT 1, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, due_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', state_at INTEGER NOT NULL DEFAULT 0, again INTEGER NOT NULL DEFAULT 0, run TEXT, machine TEXT, reason TEXT, reason_at INTEGER, try_at INTEGER NOT NULL DEFAULT 0, hold INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, grant_hash TEXT, cut INTEGER NOT NULL DEFAULT 0, asks TEXT NOT NULL DEFAULT '[]')`,
  `CREATE INDEX IF NOT EXISTS ws_bot_computer_run ON ws_bot_computer (run)`,
  // How each bot's last run on a computer ended, for its status.
  `CREATE TABLE IF NOT EXISTS ws_bot_computer_last (bot TEXT PRIMARY KEY, at INTEGER NOT NULL, outcome TEXT NOT NULL, machine TEXT, machine_name TEXT)`,
];

const MINUTE = 60_000;
/** A row nothing took in this long is dropped: the mail is still in the bot's mailbox, and its next item makes a new row. */
export const PENDING_KEPT_MS = 7 * 24 * 60 * MINUTE;
/** A start or a finish that never came back (the object restarted under it) is given up on after this. */
const STUCK_MS = 3 * MINUTE;
/** What a machine says that may let a waiting bot start: it connected, it is ready, or a slot is free. */
const MOVED = new Set(["online", "status", "result", "refused"]);
/** While a run goes, the alarm looks at it this often, for a result that never arrived. */
const WATCH_MS = 5 * MINUTE;
/** A run still going says so to Agent Mail this often, well inside the time one word stands (`botStates.js`). */
const SIGN_AGAIN_MS = 5 * MINUTE;
/** Past a run's cap by this much with no result, it is cancelled here. */
const OVERRUN_MS = 2 * 60 * MINUTE + 10 * MINUTE;
/** A run cut off when its computer went away is done again this many times in a row: one that takes the computer down with it must not go on doing so. */
export const REDO_MAX = 2;
/** A connected computer reports every minute; one this quiet lost its power or its network, and its socket has not noticed yet. */
const QUIET_MS = 3 * MINUTE;
/** Why a running row will not be done again: its person stopped it, and the computer may go before it answers. */
const STOPPED = "stopped";
/** A bot that waited this long for a computer says so ("Waiting for a computer"). */
export const WAITING_SAID_MS = 10 * MINUTE;
/** How long a refusal holds a row before the next try: a minute, doubling to these. */
const SOFT_MAX_MS = 5 * MINUTE;
const HARD_MAX_MS = 30 * MINUTE;

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Refusals no machine event can lift: the card, its environment or its person must change first. */
const HARD = new Set(["needsSecrets", "paused", "onTex", "harness", "notTheirBot", "cardPrivate", "noGrant", "noSession", "environment", "vaultUnread", "notBound", "noCard", "loginApproval", "otherEnvironment"]);
/** Why no machine took it, the most hopeful first: one that is only busy says more than one that is not lent. */
const WHY_ORDER = ["busy", "limit_day", "limit_week", "limit_others", "plan_limit", "not_ready", "tool", "runnerTooOld", "offline", "off", "loginApproval", "otherEnvironment", "needsSecrets", "botsNotAllowed"];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const word = (value, max = 300) => (typeof value === "string" && value !== "" ? value.slice(0, max) : null);
const handle = (owner) => String(owner ?? "").trim().replace(/^@/, "").toLowerCase();

/** Whether this deployment runs bots on computers: it has workspace objects, and the switch is not off. */
export function computersOn(env) {
  return Boolean(env?.WORKSPACE_STORE) && env?.CONTEXT_BOT_COMPUTERS !== "off";
}

/**
 * @param {{exec: Function}} sql the object's SQL
 * @param {object} deps `machines`, `sockets` (the object's machine rows and sockets), `cardOf(mail)` (the bot
 *   directory), `workspaceId()`, `start(ask, place)` and `finish(done)` and `endGrant(where)` (`machineRunGate.js`),
 *   `arm()` (re-arm the alarm), `later(promise)` (keep the object awake for it), `retell(message)` (a bot whose card
 *   left computers is told the ordinary way), `sign(said)` (what Agent Mail shows of the bot, `workspaceStore/botStates.js`
 *   `atComputer`), `botsOn()`, `now()`.
 */
export function botComputers(sql, deps) {
  for (const statement of SCHEMA) sql.exec(statement);
  const columns = new Set(all(sql.exec("SELECT name FROM pragma_table_info('ws_bot_computer')")).map((column) => column.name));
  if (!columns.has("grant_hash")) sql.exec("ALTER TABLE ws_bot_computer ADD COLUMN grant_hash TEXT");
  // How many runs in a row were cut off by their computer going away, for the next one's words and `REDO_MAX`.
  if (!columns.has("cut")) sql.exec("ALTER TABLE ws_bot_computer ADD COLUMN cut INTEGER NOT NULL DEFAULT 0");
  if (!columns.has("asks")) sql.exec("ALTER TABLE ws_bot_computer ADD COLUMN asks TEXT NOT NULL DEFAULT '[]'");
  const now = deps.now ?? (() => Date.now());
  const { machines, sockets } = deps;
  const store = { machines, machineSockets: sockets };
  const online = (id) => sockets.online(id) === true;
  /** Whether a running row's computer is there: connected, and heard from. */
  const there = (row) => online(row.machine) && now() - Math.max(machines.get(row.machine)?.seenAt ?? 0, row.state_at) < QUIET_MS;
  const later = (work) => {
    const guarded = Promise.resolve(work).catch((error) => log({ event: "failed", reason: String(error?.name ?? "Error") }));
    deps.later?.(guarded);
    return guarded;
  };
  const arm = () => {
    try {
      deps.arm?.();
    } catch {
      // The next write or alarm arms it again.
    }
  };
  /** Bots with a start or finish under way in this instance: one at a time each. */
  const busy = new Set();

  const rowOf = (bot) => all(sql.exec("SELECT * FROM ws_bot_computer WHERE bot = ?", bot))[0] ?? null;
  // full-scan-ok: one row for each bot waiting on or running on a computer.
  const rows = () => all(sql.exec("SELECT * FROM ws_bot_computer ORDER BY first_at"));
  const setState = (bot, state, extra = {}) => {
    const fields = { state, state_at: now(), ...extra };
    const keys = Object.keys(fields);
    sql.exec(`UPDATE ws_bot_computer SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE bot = ?`, ...keys.map((key) => fields[key]), bot);
  };
  const drop = (bot) => sql.exec("DELETE FROM ws_bot_computer WHERE bot = ?", bot);
  const lastOf = (bot) => all(sql.exec("SELECT at, outcome, machine, machine_name FROM ws_bot_computer_last WHERE bot = ?", bot))[0] ?? null;

  /** When each running bot's sign was last sent, in this instance: one that starts afresh only sends it again. */
  const signed = new Map();
  /** Tells Agent Mail what the bot is on, or that its run is over. A sign that can't be kept never holds up a run. */
  const sign = (said) => {
    try {
      deps.sign?.(said);
    } catch (error) {
      log({ event: "sign_failed", bot: said.bot, reason: String(error?.name ?? "Error") });
    }
  };
  const signRunning = (row) => {
    signed.set(row.bot, now());
    sign({ bot: row.bot, since: row.state_at, on: asksOn(row.asks) });
  };
  /** A sign ends by itself, so a run still going says so again. The time is looked at first: most calls read nothing. */
  const signAgain = (row) => {
    if (now() - (signed.get(row.bot) ?? 0) >= SIGN_AGAIN_MS && there(row)) signRunning(row);
  };
  const signOver = (bot, stopped = []) => {
    signed.delete(bot);
    sign({ bot, since: null, stopped });
  };

  /** Keeps a refusal on the row and when to try again: soft (a machine event may lift it sooner) or hard. */
  const held = (row, reason, { ownerId } = {}) => {
    const hard = HARD.has(reason);
    const tries = Math.min((row.tries ?? 0) + 1, 12);
    const wait = Math.min(MINUTE * 2 ** Math.min(tries - 1, 6), hard ? HARD_MAX_MS : SOFT_MAX_MS);
    setState(row.bot, "waiting", { reason, reason_at: now(), try_at: now() + wait, hold: hard ? 1 : 0, tries, run: null, machine: null, grant_hash: null, ...(ownerId ? { owner_id: ownerId } : {}) });
    log({ event: "waiting", bot: row.bot, reason });
    arm();
  };

  /** Why no computer would admit the bot now: the named machine's own reason, or the most hopeful among its owner's. */
  const whyNone = (bot, want) => {
    const named = want.machineId && want.machineId !== "any" ? want.machineId : null;
    const candidates = machines.list().filter((machine) => machine.mailOnly !== true && (named === null ? machine.ownerId === bot.ownerId : machine.id === named));
    const codes = new Set();
    for (const machine of candidates) {
      const tool = want.tool ?? machine.tools[0];
      const refusal = machines.admit(machine.id, { bot, tool, folder: WORK_FOLDER, dedicated: want.dedicated === true, ...loginAsk(want) }, online(machine.id));
      if (refusal !== null) codes.add(refusal.code);
    }
    return WHY_ORDER.find((code) => codes.has(code)) ?? "noComputer";
  };

  /**
   * Picks the machine and sends the assignment, for the gate (`startComputerRun`): `{ok: true, runId, deadline,
   * machineId, machineName}` or `{ok: false, code}`. The machine's own rules decide (`machines.admit`, again inside
   * `ws.machine.assign`): a computer whose owner did not lend it to this bot's owner is never picked, whatever is asked.
   */
  async function place({ bot, want = {}, assign = {} }) {
    sockets.prune?.();
    const picked = machinesForBot(machines, online, bot, { machineId: want.machineId, tool: want.tool, onlyOwn: want.onlyOwn, dedicated: want.dedicated === true, ...loginAsk(want), folder: WORK_FOLDER });
    if (picked.length === 0) return { ok: false, code: whyNone(bot, want) };
    let code = "noComputer";
    for (const machine of picked) {
      // The bot's fields last: nothing in `assign` can name another machine, folder, kind or bot.
      const answer = await (await serveMachineCall(store, MACHINE_OPS.ASSIGN, { ...assign, machineId: machine.id, kind: "bot", bot, tool: machine.tool, folder: WORK_FOLDER, dedicated: want.dedicated === true, environment: want.environment ?? null, version: want.version, wide: want.wide, ...(want.logins === true ? {} : { logins: undefined }), computerUse: false })).json();
      if (answer?.ok === true) return { ok: true, runId: answer.runId, deadline: answer.deadline, machineId: machine.id, machineName: machine.name };
      if (typeof answer?.code === "string") code = answer.code;
    }
    return { ok: false, code };
  }

  /** Whether the computer `place` would pick first for `want` is one kept for this bot's person's bots. Starts nothing. */
  function onDedicated({ bot, want = {} }) {
    sockets.prune?.();
    const [first] = machinesForBot(machines, online, bot, { ...want, folder: WORK_FOLDER });
    return first !== undefined && dedicatedTo(machines.get(first.id), bot.ownerId);
  }

  /** One try at starting `bot`'s run. Cheap checks first, so nothing is minted for a bot no computer would take. */
  async function tryBot(bot, { fromEvent = false } = {}) {
    if (busy.has(bot)) return;
    const row = rowOf(bot);
    const at = now();
    // A start that never came back (the object was restarted under it) is tried again, here as on the alarm.
    if (row !== null && row.state === "starting" && at - row.state_at >= STUCK_MS) setState(bot, "waiting", { run: null, machine: null, grant_hash: null, try_at: 0, hold: 0 });
    else if (row === null || row.state !== "waiting" || row.due_at > at) return;
    else if (row.try_at > at && (row.hold === 1 || !fromEvent)) return;
    let card = null;
    try {
      card = deps.cardOf(bot);
    } catch {
      card = null;
    }
    if (card === null || card === undefined) return held(row, "noCard");
    if (!runsOnComputer(card.props)) {
      // Its card left computers while the item waited: it is told the way its card now says.
      drop(bot);
      later(Promise.resolve().then(() => deps.retell?.({ bot, type: row.kind, ...(row.note ? { note: row.note } : {}) })));
      return;
    }
    const owner = handle(cardOwner(card));
    if (owner === "") return held(row, "noCard");
    if (owner !== handle(row.owner)) {
      // It changed hands: whose it is now is the card's word, and the id kept for its last person is forgotten.
      sql.exec("UPDATE ws_bot_computer SET owner = ?, owner_id = NULL WHERE bot = ?", `@${owner}`, bot);
      row.owner = `@${owner}`;
      row.owner_id = null;
    }
    if (botPresence.isPaused(card.props)) return held(row, "paused");
    const settings = runSettings(card.props);
    if (!COMPUTER_HARNESSES.includes(settings.harness)) return held(row, "harness");
    if (settings.computer === null) return held(row, "noComputer");
    const tool = settings.harness === "codex" ? "codex" : "claude";
    const want = { machineId: settings.computer, tool, onlyOwn: settings.onlyMyComputers };
    sockets.prune?.();
    if (row.owner_id) {
      const identity = { ownerId: row.owner_id, name: bot };
      if (machinesForBot(machines, online, identity, { ...want, folder: WORK_FOLDER }).length === 0) return held(row, whyNone(identity, want));
    } else if (!machines.list().some((machine) => online(machine.id))) {
      // Whose bot it is is not known here until its first grant; with no computer connected there is nothing to ask.
      return held(row, machines.list().some((machine) => machine.mailOnly !== true) ? "offline" : "noComputer");
    }
    busy.add(bot);
    // What this run serves is taken now: an item that arrives from here on asks for another run.
    setState(bot, "starting", { again: 0, reason: "starting", reason_at: now(), asks: asksTaken(row.asks) });
    // Where the start is, as it goes: a start that stops answering says at which step.
    const mark = (stage) => {
      const held = rowOf(bot);
      if (held !== null && held.state === "starting") setState(bot, "starting", { reason: `starting_${String(stage).slice(0, 20)}` });
    };
    let answer;
    try {
      answer = await deps.start({ workspaceId: deps.workspaceId(), bot, owner: row.owner, kind: row.kind, note: row.note, urgent: row.urgent === 1, items: row.items, cut: row.cut > 0 }, place, { mark, onDedicated });
    } catch {
      answer = { ok: false, reason: "busy" };
    } finally {
      busy.delete(bot);
    }
    const after = rowOf(bot);
    if (after === null) return;
    if (answer?.ok === true) {
      setState(bot, "running", { run: answer.runId, machine: answer.machineId, grant_hash: answer.grant ?? null, reason: null, reason_at: null, try_at: 0, hold: 0, tries: 0, owner_id: answer.ownerId ?? after.owner_id });
      log({ event: "running", bot, machine: answer.machineId });
      signRunning(rowOf(bot));
      arm();
      // Bots was turned off while it started (`workspaceStore/botsSwitch.js`).
      if (deps.botsOn?.() === false) return void later(api.stop(bot));
      // A computer that answered before this row said "running" (a refusal comes back at once) is settled now.
      const sent = machines.run(answer.runId);
      if (!sent || sent.state === "ended") later(finishRun(rowOf(bot)));
      return;
    }
    // Items that came while the start was out are the same waiting row again.
    // A run can't read a private card, so the gate finds no bot of its person's: said as what puts it right.
    const reason = answer?.reason === "notTheirBot" && deps.cardPrivate?.(card) === true ? "cardPrivate" : answer?.reason;
    held(after, typeof reason === "string" ? reason : "noComputer", { ownerId: answer?.ownerId });
  }

  /** How a row's run ended. One nothing says the end of is lost: its computer went away with it. */
  const outcomeOf = (row) => {
    const said = (row.run ? machines.run(row.run) : null)?.result?.outcome;
    return typeof said === "string" ? said : "lost";
  };

  /** The run is over: the row is served, the transcript written and the grant ended, then the next run tried. */
  async function finishRun(row) {
    if (busy.has(row.bot)) return;
    busy.add(row.bot);
    const run = row.run ? machines.run(row.run) : null;
    const machineName = (row.machine ? machines.get(row.machine)?.name : null) ?? null;
    const outcome = outcomeOf(row);
    setState(row.bot, "finishing");
    sql.exec(
      "INSERT INTO ws_bot_computer_last (bot, at, outcome, machine, machine_name) VALUES (?, ?, ?, ?, ?) ON CONFLICT(bot) DO UPDATE SET at = excluded.at, outcome = excluded.outcome, machine = excluded.machine, machine_name = excluded.machine_name",
      row.bot, run?.endedAt ?? now(), outcome.slice(0, 32), row.machine ?? null, machineName,
    );
    try {
      // A run the computer refused, or never answered for, did nothing: no transcript, and its grant ends now.
      if (run?.result?.refused || run?.result?.untaken) await deps.endGrant?.({ workspaceId: deps.workspaceId(), bot: row.bot, owner: row.owner, grant: row.grant_hash });
      else await deps.finish({ workspaceId: deps.workspaceId(), bot: row.bot, owner: row.owner, kind: row.kind, note: row.note, grant: row.grant_hash, machineName, run: run ?? { startedAt: row.state_at, endedAt: now(), result: { outcome } } });
    } catch (error) {
      log({ event: "finish_failed", bot: row.bot, reason: String(error?.name ?? "Error") });
    } finally {
      busy.delete(row.bot);
    }
    settle(row.bot, run?.result?.refused ? String(run.result.refused).slice(0, 40) : null);
  }

  /**
   * After a finish: the row goes, unless more arrived meanwhile, the computer refused the run it was sent, or the
   * computer went away during it. That last one is done again at once, wherever the card allows, and told it was cut
   * off (`computerBrief`): what it was for may still be waiting in the bot's mailbox, and nothing else would wake it.
   */
  function settle(bot, refused = null) {
    const row = rowOf(bot);
    if (row === null) return;
    if (refused !== null) {
      signOver(bot);
      held(row, refused);
      // It was sent and never answered (`workspaceStore/acceptWait.js`): the next computer the card allows gets it now.
      if (refused === "offline" && row.reason !== STOPPED) {
        setState(bot, "waiting", { try_at: 0 });
        later(tryBot(bot));
      }
      return;
    }
    const outcome = outcomeOf(row);
    const lost = row.reason !== STOPPED && outcome === "lost";
    const redo = lost && row.cut < REDO_MAX;
    // Work about to be done again has not stopped, and a run that ended as it should answered or chose not to.
    signOver(bot, redo || outcome === "finished" ? [] : stoppedAsks(row.asks));
    if (row.again !== 1 && !redo) {
      drop(bot);
      return;
    }
    const at = now();
    const due = redo ? Math.min(row.due_at, at) : row.due_at;
    // What arrived meanwhile is served by the same run; the batch it waited for does not hold back the cut-off work.
    setState(bot, "waiting", { again: 0, run: null, machine: null, grant_hash: null, reason: null, reason_at: null, try_at: 0, hold: 0, tries: 0, cut: redo ? row.cut + 1 : 0, asks: redo ? row.asks : asksLeft(row.asks), due_at: due, ...(redo ? { last_at: at } : {}) });
    if (redo) log({ event: "redo", bot, cut: row.cut + 1 });
    arm();
    if (due <= at) later(tryBot(bot));
  }

  const retry = (options) => {
    const at = now();
    for (const row of rows()) {
      if (row.state === "waiting" && row.due_at <= at) later(tryBot(row.bot, options));
      else if (row.state === "running") signAgain(row);
    }
  };

  /** What the app reads (`appRoute.js`): `{state, computer, waiting, items, dueAt, last}`. */
  function status(bot) {
    const row = rowOf(bot);
    const last = lastOf(bot);
    const lastRun = last === null ? null : { at: last.at, outcome: last.outcome, computer: last.machine ? { id: last.machine, name: last.machine_name ?? "a computer" } : null };
    if (row === null) return { state: "idle", computer: null, waiting: null, items: 0, dueAt: null, last: lastRun };
    if (row.state === "running" || row.state === "finishing") {
      const machine = row.machine ? machines.get(row.machine) : null;
      // Its computer is not connected: nobody here knows whether the run goes on, so it is not called running there.
      const seen = machine?.seenAt ?? row.state_at;
      const gone = row.state === "running" && row.machine && !there(row) ? { since: seen, reason: "wentAway", long: now() - seen >= WAITING_SAID_MS } : null;
      return { state: "running", computer: row.machine ? { id: row.machine, name: machine?.name ?? "a computer" } : null, since: row.state_at, waiting: gone, items: row.items, dueAt: null, last: lastRun };
    }
    const at = now();
    // Mail still inside its batch window is not waiting on anybody; past it, or refused once, it waits for a computer.
    const overdue = row.due_at <= at && (row.reason !== null || at - row.due_at >= MINUTE);
    const waiting = overdue ? { since: row.due_at, ...(row.reason ? { reason: row.reason, reasonAt: row.reason_at } : {}), long: at - row.due_at >= WAITING_SAID_MS } : null;
    return { state: "waiting", computer: null, waiting, items: row.items, dueAt: row.due_at, last: lastRun };
  }

  /** The computer its card names, idle or not: `any` has no name, and one that has left says so with null. */
  const chosen = (id) => (id === null ? null : { id, name: id === ANY_COMPUTER ? null : (machines.get(id)?.name ?? null) });

  const api = {
    place,
    status,
    /** Whether `runId` is a bot's run this holds. */
    owns: (runId) => typeof runId === "string" && all(sql.exec("SELECT 1 AS yes FROM ws_bot_computer WHERE run = ?", runId)).length > 0,
    /** Every row, for tests and the operator's readout. */
    rows,

    /**
     * An item for a computer bot: kept, and tried now when it is due. `{ok, status}` as the control plane answers a
     * webhook call, so every caller reads it as it reads the runner's. `item` is `{type, note?, ask?}`: kind and where, and the
     * thread a person waits in.
     */
    deliver({ bot, owner, item, urgent = false, batchMinutes }) {
      const who = handle(owner);
      if (typeof bot !== "string" || !BOT.test(bot) || who === "") return { ok: false, status: 0 };
      const at = now();
      const due = urgent ? at : at + Math.max(1, Number.isFinite(batchMinutes) ? batchMinutes : 15) * MINUTE;
      const kind = word(item?.type, 20) ?? "mail";
      const note = word(item?.note);
      const row = rowOf(bot);
      const asks = withAsk(row?.asks, item?.ask);
      if (row === null) {
        sql.exec("INSERT INTO ws_bot_computer (bot, owner, kind, note, urgent, items, first_at, last_at, due_at, state, state_at, asks) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'waiting', ?, ?)", bot, `@${who}`, kind, note, urgent ? 1 : 0, at, at, due, at, asks);
      } else if (row.state === "waiting") {
        sql.exec("UPDATE ws_bot_computer SET owner = ?, kind = ?, note = ?, urgent = MAX(urgent, ?), items = items + 1, last_at = ?, due_at = MIN(due_at, ?), asks = ? WHERE bot = ?", `@${who}`, kind, note, urgent ? 1 : 0, at, due, asks, bot);
        // A person's line or a wake is tried now, whatever the last refusal said about waiting.
        if (urgent) sql.exec("UPDATE ws_bot_computer SET try_at = 0, hold = 0 WHERE bot = ?", bot);
      } else {
        // A run is starting or going: this asks for one more after it, due when this item is.
        sql.exec("UPDATE ws_bot_computer SET kind = ?, note = ?, urgent = ?, items = CASE WHEN again = 1 THEN items + 1 ELSE 1 END, first_at = CASE WHEN again = 1 THEN first_at ELSE ? END, last_at = ?, due_at = CASE WHEN again = 1 THEN MIN(due_at, ?) ELSE ? END, again = 1, asks = ? WHERE bot = ?", kind, note, urgent ? 1 : 0, at, at, due, due, asks, bot);
      }
      arm();
      if (due <= at) later(tryBot(bot, { fromEvent: true }));
      return { ok: true, status: 200 };
    },

    /** A machine connected, reported, or a run moved (`routeMachineEvent`). */
    async event(event) {
      if (typeof event?.runId === "string" && (event.kind === "result" || event.kind === "refused")) {
        const row = all(sql.exec("SELECT * FROM ws_bot_computer WHERE run = ? AND state = 'running'", event.runId))[0] ?? null;
        if (row !== null) later(finishRun(row));
      }
      // A computer came online, said it is ready, or freed a slot: whatever waits is tried again.
      if (MOVED.has(event?.kind)) retry({ fromEvent: true });
    },

    /** Stops the run going now: the machine is told to cancel, and a run on a computer that is gone ends here. */
    async stop(bot) {
      const row = rowOf(bot);
      if (row === null || row.state !== "running" || !row.run) return { ok: true, stopped: false, state: row?.state ?? "idle" };
      // Kept first: a computer that goes away before it answers ended a run nobody wants done again.
      sql.exec("UPDATE ws_bot_computer SET reason = ? WHERE bot = ?", STOPPED, bot);
      await serveMachineCall(store, MACHINE_OPS.CANCEL, { runId: row.run, reason: "stopped" });
      const run = machines.run(row.run);
      // Gone already when its end was heard and settled while the word went out.
      const left = rowOf(bot);
      if (left?.run === row.run && (!run || run.state === "ended")) await finishRun(left);
      return { ok: true, stopped: true, state: "running" };
    },

    /** Bots is on again (`workspaceStore/botsSwitch.js`): a bot that waited because it was off is tried now. */
    resume() {
      // full-scan-ok: one row for each bot that runs on a computer, when a person turns Bots on.
      sql.exec("UPDATE ws_bot_computer SET try_at = 0, hold = 0, tries = 0, last_at = ? WHERE state = 'waiting' AND reason = 'paused'", now());
      retry();
      arm();
    },

    /** The earliest this needs the alarm, or null. */
    wake() {
      let earliest = null;
      const at = now();
      for (const row of rows()) {
        const next = row.state === "waiting" ? Math.max(row.due_at, row.try_at) : row.state === "running" ? at + WATCH_MS : row.state_at + STUCK_MS;
        if (earliest === null || next < earliest) earliest = next;
      }
      return earliest;
    },

    /** The alarm's pass: what got stuck is put right, a run whose result never arrived is finished, and what is due is tried. */
    async run() {
      const at = now();
      for (const row of rows()) {
        if (busy.has(row.bot)) continue;
        if (row.state === "starting" && at - row.state_at >= STUCK_MS) setState(row.bot, "waiting", { run: null, machine: null, grant_hash: null });
        else if (row.state === "finishing" && at - row.state_at >= STUCK_MS) {
          await Promise.resolve(deps.endGrant?.({ workspaceId: deps.workspaceId(), bot: row.bot, owner: row.owner, grant: row.grant_hash })).catch(() => null);
          settle(row.bot);
        } else if (row.state === "running") {
          const run = row.run ? machines.run(row.run) : null;
          if (!run || run.state === "ended") await finishRun(row);
          else if (!there(row) && Number.isSafeInteger(run.deadline) && run.deadline <= at) {
            // Past its deadline its access is gone and its own runner has stopped it: it is not waited for any longer.
            machines.end(row.run, { outcome: "lost", error: "offline", wallMs: Math.max(0, run.deadline - run.startedAt) });
            await finishRun(row);
          }
          else if (at - row.state_at >= OVERRUN_MS) await this.stop(row.bot);
          else signAgain(row);
        } else if (row.state === "waiting" && at - row.last_at >= PENDING_KEPT_MS) drop(row.bot);
      }
      const tried = rows().filter((row) => row.state === "waiting" && row.due_at <= at).map((row) => tryBot(row.bot));
      await Promise.all(tried);
    },

    /**
     * `ws.bot.computer` `{action: "status" | "stop" | "wake" | "approved", bot, owner}`, for the app's route. Who is asking was
     * checked by the gateway (the bot's own person); the bot and its owner are checked again here against the card,
     * and a bot that is not a computer's answers as one with nothing going.
     */
    async serve(fields) {
      const bot = typeof fields?.bot === "string" && BOT.test(fields.bot) ? fields.bot : null;
      if (bot === null) return Response.json({ ok: false, code: "bad_call" });
      let card = null;
      try {
        card = deps.cardOf(bot);
      } catch {
        card = null;
      }
      const theirs = card !== null && card !== undefined && handle(cardOwner(card)) !== "" && handle(cardOwner(card)) === handle(fields.owner);
      if (!theirs) return Response.json({ ok: false, code: "unknown_bot" });
      if (fields.action === "status") {
        const wants = runSettings(card.props).computer;
        const charge = fields.includeCharge === true ? deps.flashStatus?.(card, fields.receiptOwner) : null;
        return Response.json({ ok: true, status: status(bot), wants, chosen: chosen(wants), ...(charge ? { charge } : {}) });
      }
      if (fields.action === "stop") return Response.json(await this.stop(bot));
      if (fields.action === "wake") {
        if (!runsOnComputer(card.props)) return Response.json({ ok: false, code: "not_computer" });
        return Response.json({ ok: this.deliver({ bot, owner: cardOwner(card), item: { type: "wake" }, urgent: true }).ok });
      }
      if (fields.action === "approved") {
        // Its person approved its logins (`loginApproval.js`): a run that waits for that is tried now. Nothing else starts.
        sql.exec("UPDATE ws_bot_computer SET try_at = 0, hold = 0 WHERE bot = ? AND state = 'waiting' AND reason = 'loginApproval'", bot);
        later(tryBot(bot));
        // A bot on Tex's system waits elsewhere (`workspaceStore/texBatch.js`).
        deps.approved?.(card);
        return Response.json({ ok: true });
      }
      return Response.json({ ok: false, code: "bad_call" });
    },
  };
  return api;
}

/** A person's line, an interrupt or a comment tag starts a run now; the rest waits for the batch (`deliver.js` `urgentOf`). */
const urgentItem = (message) => {
  const from = typeof message?.from === "string" ? message.from : "";
  return message?.type === "interrupt" || ((message?.type === "comment" || message?.type === undefined) && from.startsWith("@"));
};

/**
 * `deliver.js`'s computer branch: the item for a bot whose card says `runs_on: computer`, handed to the object's
 * queue. Resolves `{ok, status}` like the runner's answer. Only the item's kind and note path are kept, and the thread's
 * id where a person wrote it.
 */
export function viaComputer(computers, message, card) {
  const owner = cardOwner(card);
  if (owner === "") return null;
  // A line held by its wake bounds starts no run of its own (`mailUrgency.js`): it joins the next within a minute.
  const heldLine = message.hold === "coalesced";
  const urgent = !heldLine && (urgentItem(message) || message.urgent === true || message.type === "routine" || message.type === "wake");
  const batchMinutes = heldLine || message.type === "work" ? 1 : runSettings(card.props).batchMinutes;
  const note = typeof message.note === "string" ? message.note : undefined;
  return Promise.resolve(computers.deliver({ bot: message.bot, owner, item: { type: typeof message.type === "string" ? message.type : "mail", note, ask: askOf(message) }, urgent, batchMinutes }));
}

/**
 * Where a machine's event goes. A bot's run (`chat: "bot"` on its row, set by the object for `kind: "bot"` alone)
 * is the bots' own and **never reaches Tex**: Tex's job objects did not start it and must not be told its answer.
 * Every other event goes to Tex as before, and the bots hear of it too, because a computer that connected or freed
 * a slot may now take one that waits. A machine's `status` is news only here.
 */
export async function routeMachineEvent(event, { machines, computers, tex, onTex = null, sign = null }) {
  const run = typeof event?.runId === "string" ? machines.run(event.runId) : null;
  const botRun = run?.chat === "bot" || (typeof event?.runId === "string" && computers?.owns(event.runId) === true);
  // A turn's or a helper's caller reads its own run; the job objects these events are for do not know it.
  if (!botRun && !isNode(run?.kind) && event?.kind !== "status") await tex(event);
  await computers?.event(event);
  // A turn or a helper of a bot on Tex, for what Agent Mail shows of it. A sign that can't be kept never holds up a run.
  if (isNode(run?.kind)) {
    try {
      sign?.(run, event);
    } catch (error) {
      log({ event: "sign_failed", bot: run.bot ?? null, reason: String(error?.name ?? "Error") });
    }
  }
  // A bot on Tex's system that waits for its person's computer (`workspaceStore/texBatch.js`).
  if (MOVED.has(event?.kind)) onTex?.computerMoved();
}

/** The gateway's call to a workspace object's `ws.bot.computer`: the answer, or null when it can't be reached. */
export async function callComputers(env, workspaceId, fields) {
  try {
    const stub = workspaceStub(env, workspaceId);
    if (stub === null) return null;
    const response = await callTexStore(stub, BOT_COMPUTER_OP, {}, new TextEncoder().encode(JSON.stringify({ workspaceId, ...fields })));
    const answer = await response.json();
    return answer !== null && typeof answer === "object" ? answer : null;
  } catch {
    return null;
  }
}

/** Ids, states and reason codes only: never a path, a brief or a token. */
function log(fields) {
  try {
    console.log(JSON.stringify({ ...fields, event: "bot_computer", step: fields.event }));
  } catch {
    // Logging never breaks the queue.
  }
}

/**
 * A machine run's event, handed to the texting Worker, which passes it to the
 * job's own object. Absent the binding (a self-hosted gateway without Tex, most
 * tests) it is only kept on the run's row, where the job reads it.
 */
export async function machineEvent(env, event) {
  if (typeof env?.TEXTING?.machineEvent !== "function") return;
  await env.TEXTING.machineEvent(event);
}
