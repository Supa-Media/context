/**
 * The computers a workspace owns, kept by its workspace object (decided by the
 * owner, 2026-11-03: no object per machine;
 * docs/decisions/texting-assistant/machines.md).
 *
 * A machine is one row here: its name, its owner, its public key, the rules
 * the owner set (folders, coding tools, limits, computer use) and which chats
 * may send it work. Its runs and its daily usage are rows too, so the slot
 * counters survive the object hibernating, and everything exports with the
 * workspace. The control plane keeps only the machine's revocable grant.
 *
 * `admit` is the gateway's half of the double check: whether a job may take a
 * slot on a machine, for this asker, in this chat, now. The runner checks the
 * same rules again on the machine (`machineProtocol.schema.json`, `Rules`),
 * so neither a bug here nor a tampered runner gets past one check.
 *
 * Bots on computers (docs/decisions/app-and-console/computers.md). A machine's
 * row carries `when` ("never" | "away" | "always", default "always") and
 * `bots` ("none" | "mine" | "workspace", default "none"). What a bot's runner
 * calls:
 *
 *   machines.admit(id, { bot: { ownerId, name? }, tool, folder }, online)
 *     → null when the bot's run may start now, else `{ code }`: `botsNotAllowed`
 *       (the owner did not lend it to this bot), `needsSecrets` (asked with
 *       `dedicated: true`, and it is not a computer only for this owner's
 *       bots), `off` (`when` is never, or is
 *       away on a runner that can't tell), `offline`, `runnerTooOld` (its
 *       runner takes no bot run), `loginApproval` and `otherEnvironment`
 *       (`loginRuns.js`), then the codes every job gets (`not_ready`,
 *       `plan_limit`, `tool`, `folder`, `busy`, `limit_day`, `limit_week`,
 *       `limit_others`). `fromOwner`, `chat` and `askerId` are not read for a
 *       bot: whose run it is comes from `bot.ownerId` alone.
 *
 *   machinesForBot(machines, online, bot, want?) → [{ id, name, ownerId, tool }]
 *     `machines` is this store, `online(id)` whether a runner is connected,
 *     `bot` is `{ ownerId, name? }`, `want` is `{ machineId?: "any" | <id>,
 *     tool?: "claude" | "codex", folder?: string, onlyOwn?: boolean,
 *     dedicated?: boolean }` (any machine, the first of
 *     its tools that admits, the `@work` folder). The machines that would
 *     admit the bot now, by id; empty when none would. Any means any the
 *     bot's owner owns: a colleague's is picked only when it is named,
 *     and with `onlyOwn` (the card's `only_my_computers`) never, but for a server kept for every bot here. Across the wire it is `ws.machine.forBot` (`serveMachines.js`).
 *
 *   botMachineOrder(rows, botOwnerId, busy?) → rows, the bot owner's own first, then the least busy (pure).
 */

import protocol from "../../../../packages/shared/src/machineProtocol.cjs";
import { loginApprovals, LOGIN_VERSION } from "./loginRuns.js";
import { boxesRuns, countsTime, dedicatedTo, fitsMemory, heldByMemoryAlone, keptForAll, keptOf, mayKeep, pairedByService, pausesWhole, takesLogins, worksAsOwn } from "./machineRoom.js";

export { dedicatedTo };

const { DEFAULT_LIMITS, MAX_LONGEST_RUN_MS, MAX_SLOTS } = protocol;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_machines (id TEXT PRIMARY KEY, row TEXT NOT NULL, at INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS ws_machine_runs (run TEXT PRIMARY KEY, machine TEXT NOT NULL, job TEXT NOT NULL, chat TEXT NOT NULL, owner INTEGER NOT NULL, state TEXT NOT NULL, row TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ws_machine_runs_live ON ws_machine_runs (machine, state)`,
  // A turn's or a helper's runs, found by its job (`nodeRuns.js`).
  `CREATE INDEX IF NOT EXISTS ws_machine_runs_job ON ws_machine_runs (job)`,
  // Whose grant a caller holds is asked on every call a bot makes to the machine routes (`grantGiven`).
  `CREATE INDEX IF NOT EXISTS ws_machine_runs_grant ON ws_machine_runs (json_extract(row, '$.grantHash'))`,
  // "Ask me first": one ask per job, chat and asker on a machine, waiting for its owner's answer.
  `CREATE TABLE IF NOT EXISTS ws_machine_asks (id TEXT PRIMARY KEY, machine TEXT NOT NULL, chat TEXT NOT NULL, asker TEXT NOT NULL, job TEXT NOT NULL, state TEXT NOT NULL, row TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ws_machine_asks_for ON ws_machine_asks (machine, chat, asker, job)`,
  `CREATE TABLE IF NOT EXISTS ws_machine_usage (machine TEXT NOT NULL, day TEXT NOT NULL, owner_ms INTEGER NOT NULL DEFAULT 0, others_ms INTEGER NOT NULL DEFAULT 0, others_runs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (machine, day))`,
  // A mail-only device's recent mail, handed over again on each hello (`machineSockets.js`); the runner keeps a line once by its id.
  `CREATE TABLE IF NOT EXISTS ws_machine_mail (id TEXT NOT NULL, machine TEXT NOT NULL, frame TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (machine, id))`,
];

/**
 * How long a device's mail is handed over again on reconnect. A socket that died without closing can look open for
 * a while, and a runner reconnects within seconds of noticing; the note keeps every line for anything older.
 */
export const HELD_MAIL_MS = 10 * 60 * 1000;
/** Lines handed over again at most, newest kept: a note's mail is a small team, and the runner keeps 200. */
const HELD_MAIL_MAX = 50;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOOLS = new Set(["claude", "codex"]);
/** A run in one of these holds a slot. */
const LIVE = ["assigned", "running"];
/** Ended runs are kept this long, so a job that missed the result can still read it. */
const ENDED_KEPT_MS = 24 * 60 * 60 * 1000;
/** An owner's answer to "Ask me first" holds for the job's day; an unanswered ask is dropped after it. */
const ASK_KEPT_MS = 24 * 60 * 60 * 1000;
/** Usage days kept: a week for the weekly limit, and a margin. */
const USAGE_DAYS_KEPT = 10;

export class MachineRefused extends Error {
  constructor(code, detail) {
    super(detail ?? code);
    this.code = code;
  }
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The day a time falls on in the owner's time zone, as YYYY-MM-DD; UTC when the zone is unknown. */
export function dayOf(at, timeZone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/** The last seven days ending on `at`'s day, newest first. */
function weekOf(at, timeZone) {
  const days = new Set();
  for (let back = 0; days.size < 7 && back < 9; back += 1) days.add(dayOf(at - back * 86400000, timeZone));
  return [...days];
}

function clampInt(value, low, high, fallback) {
  return Number.isSafeInteger(value) ? Math.max(low, Math.min(high, value)) : fallback;
}

/** Limits as the owner set them, every field in range; anything missing takes the default. */
export function limitsOf(raw, slotsDefault = DEFAULT_LIMITS.slots) {
  const given = raw && typeof raw === "object" ? raw : {};
  const limits = {
    slots: clampInt(given.slots, 1, MAX_SLOTS, slotsDefault),
    dayMs: clampInt(given.dayMs, 0, 86400000, DEFAULT_LIMITS.dayMs),
    weekMs: clampInt(given.weekMs, 0, 7 * 86400000, DEFAULT_LIMITS.weekMs),
    othersDayMs: clampInt(given.othersDayMs, 0, 86400000, DEFAULT_LIMITS.othersDayMs),
    othersRunsPerDay: clampInt(given.othersRunsPerDay, 0, 1000, DEFAULT_LIMITS.othersRunsPerDay),
    longestRunMs: clampInt(given.longestRunMs, 60000, MAX_LONGEST_RUN_MS, DEFAULT_LIMITS.longestRunMs),
    pauseNearPlanLimit: typeof given.pauseNearPlanLimit === "boolean" ? given.pauseNearPlanLimit : DEFAULT_LIMITS.pauseNearPlanLimit,
    keepOneForOwner: given.keepOneForOwner === true,
  };
  if (Number.isSafeInteger(given.weekTokens) && given.weekTokens >= 0) limits.weekTokens = given.weekTokens;
  if (typeof given.timeZone === "string" && given.timeZone.length <= 64) limits.timeZone = given.timeZone;
  return limits;
}

/**
 * The folder a job names when it names none of the owner's: the runner's own work folder in its app data
 * (`apps/machine-runner/src/rules.rs` `WORK_FOLDER`; owner, 2026-11-05). A word, never a path, so it names
 * nothing of the person's; the runner resolves it, and an older runner that does not know it refuses it.
 */
export const WORK_FOLDER = "@work";

/** Folders the owner allowed: absolute paths, never `/` or a bare home folder, at most 32. */
export function foldersOf(raw) {
  if (!Array.isArray(raw)) return [];
  const kept = [];
  for (const folder of raw) {
    if (typeof folder !== "string" || folder.length === 0 || folder.length > 1024) continue;
    const absolute = folder.startsWith("/") || /^[A-Za-z]:[\\/]/.test(folder);
    if (!absolute || folder.includes("\0") || /(^|[\\/])\.\.([\\/]|$)/.test(folder)) continue;
    if (/^(\/|[A-Za-z]:[\\/]?|\/home\/[^/]+\/?|\/Users\/[^/]+\/?|\/root\/?)$/.test(folder)) continue;
    if (!kept.includes(folder)) kept.push(folder);
    if (kept.length === 32) break;
  }
  return kept;
}

/** Who may send work from one chat, normalized. The default is the owner alone ("Only me"). */
export function chatRuleOf(raw) {
  const given = raw && typeof raw === "object" ? raw : {};
  const who = given.who === "everyone" ? "everyone" : Array.isArray(given.who) ? [...new Set(given.who.filter((id) => typeof id === "string" && ID.test(id)))].slice(0, 100) : "owner";
  return {
    name: typeof given.name === "string" ? given.name.slice(0, 100) : "",
    who,
    // "Ask me first" is on unless the owner turned it off (design, "Group chats").
    askFirst: given.askFirst !== false,
    always: Array.isArray(given.always) ? [...new Set(given.always.filter((id) => typeof id === "string" && ID.test(id)))].slice(0, 100) : [],
    slots: clampInt(given.slots, 0, MAX_SLOTS, 1),
    network: given.network === true,
    helpers: given.helpers === true,
  };
}

/** When work the owner did not ask for themselves may start on a machine. */
export const WHEN = Object.freeze(["never", "away", "always"]);
/** Whose bots may run on a machine: none, its owner's own, or any bot of its workspace. */
export const BOTS = Object.freeze(["none", "mine", "workspace"]);
const whenOf = (value) => (WHEN.includes(value) ? value : "always");
const botsOf = (value) => (BOTS.includes(value) ? value : "none");
/** Whether anybody but its owner may send a computer work from a chat. */
const lentToChat = (chats) => Object.values(chats).some((rule) => rule.who !== "owner");
/** Whether a computer is lent to anybody but its owner, for a chat's work or a bot's. */
const lentOut = (machine) => machine.bots === "workspace" || lentToChat(machine.chats);
/** A stored row as read: one saved before `when` and `bots` existed reads as always and none. */
const rowOf = (row) => ({ ...row, when: whenOf(row.when), bots: botsOf(row.bots) });

/** The bot a run is for, or null: `{ ownerId, name }`, its owner a real id. Anything else is no bot at all. */
export function botOf(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.ownerId !== "string" || !ID.test(raw.ownerId)) return null;
  return { ownerId: raw.ownerId, name: typeof raw.name === "string" ? raw.name.slice(0, 100) : "" };
}

/**
 * Machine rows in the order a bot tries them: its owner's own first, then the one with the least running (`busy(id)`),
 * then by id. Without the count a computer with five slots takes five helpers while four others wait idle. Pure.
 */
export function botMachineOrder(rows, botOwnerId, busy = () => 0) {
  const mine = (row) => (row.ownerId === botOwnerId ? 0 : 1);
  return [...rows].sort((a, b) => mine(a) - mine(b) || busy(a.id) - busy(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** What `admit` is told of a bot's environment, card and logins; one not said is not asked about. */
export const loginAsk = ({ environment, version, wide, logins }) => ({ ...(environment !== undefined ? { environment } : {}), ...(version !== undefined ? { version } : {}), ...(wide !== undefined ? { wide } : {}), logins: logins === true });

/**
 * The machines that would admit a bot's run now (signature at the top of this file). With none named, only the bot
 * owner's own: a colleague who lends theirs to every bot is asked by name, never picked for somebody who said "any".
 * Reads only; `machines.admit` decides, so this can never list a machine an assignment would be refused on for a
 * rule (a slot may still be taken between the two).
 */
export function machinesForBot(machines, online, rawBot, want = {}) {
  const bot = botOf(rawBot);
  if (bot === null) return [];
  const named = want.machineId === undefined || want.machineId === null || want.machineId === "any" ? null : want.machineId;
  const picked = [];
  for (const machine of botMachineOrder(machines.list(), bot.ownerId, (id) => machines.liveRuns(id).length)) {
    if (named !== null && machine.id !== named) continue;
    if (named === null ? machine.ownerId !== bot.ownerId : want.onlyOwn === true && !worksAsOwn(machine, bot.ownerId)) continue;
    const tools = want.tool === undefined || want.tool === null ? machine.tools : [want.tool];
    const tool = tools.find((candidate) => machines.admit(machine.id, { bot, tool: candidate, folder: want.folder ?? WORK_FOLDER, dedicated: want.dedicated === true, kind: want.kind, weight: want.weight, ...loginAsk(want) }, online(machine.id) === true) === null);
    if (tool !== undefined) picked.push({ id: machine.id, name: machine.name, ownerId: machine.ownerId, tool });
  }
  return picked;
}

/** The rules the runner enforces locally, from a machine row. */
export function rulesOf(machine, at = Date.now()) {
  return {
    folders: machine.folders,
    tools: machine.tools,
    // Today's raise rides on the day's limit: the runner's copy is a ceiling, and the next rules it gets drop it.
    limits: { ...machine.limits, dayMs: dayLimitOf(machine, at), pauseNearPlanLimit: pausesWhole(machine) },
    computerUse: machine.computerUse,
    ...(machine.trustedRepos.length > 0 ? { trustedRepos: machine.trustedRepos } : {}),
    // Only to a runner that says it enforces it: an older one refuses a field it does not know, and with it the whole frame.
    ...(machine.facts?.whenRule === true ? { when: whenOf(machine.when) } : {}),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day's limit on a machine: its own, plus the owner's raise when it was given for today ("2 more hours today"). */
export function dayLimitOf(machine, at) {
  const raise = machine.raise;
  return raise && raise.day === dayOf(at, machine.limits.timeZone) ? Math.min(machine.limits.dayMs + raise.extraMs, DAY_MS) : machine.limits.dayMs;
}

const raiseOf = (raw) => (raw && typeof raw === "object" && typeof raw.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) && Number.isSafeInteger(raw.extraMs) && raw.extraMs > 0 ? { day: raw.day, extraMs: Math.min(raw.extraMs, DAY_MS) } : null);

/**
 * Where a machine's generated note was last written (`machines/machineNotes.js`): its path under `computers/`, a
 * short sum of its text, so an unchanged machine is not written again, and its owner's handle once known. Never
 * from the app's settings or a pairing: only `noted` below sets it.
 */
export function noteOf(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.path !== "string" || !/^computers\/[a-z0-9][a-z0-9-]{0,80}\.md$/.test(raw.path) || typeof raw.sum !== "string" || !/^[0-9a-f]{8,16}$/.test(raw.sum)) return null;
  return { path: raw.path, sum: raw.sum, ...(typeof raw.owner === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(raw.owner) ? { owner: raw.owner } : {}) };
}

const SIGN_IN_ID = /^si_[0-9a-f]{24}$/;
const SIGN_IN_STATES = new Set(["starting", "link", "checking", "done", "failed"]);
/** A sign-in the owner started from the app: its id, tool, where it got to, the tool's link, why it failed. Never the code. */
export function signInOf(raw) {
  if (!raw || typeof raw !== "object" || !SIGN_IN_ID.test(raw.id ?? "") || !TOOLS.has(raw.tool) || !SIGN_IN_STATES.has(raw.state) || !Number.isSafeInteger(raw.at)) return null;
  return {
    id: raw.id,
    tool: raw.tool,
    state: raw.state,
    at: raw.at,
    ...(typeof raw.url === "string" && raw.url.startsWith("https://") && raw.url.length <= 2048 ? { url: raw.url } : {}),
    ...(typeof raw.userCode === "string" && /^[A-Z0-9-]{4,16}$/.test(raw.userCode) ? { userCode: raw.userCode } : {}),
    ...(typeof raw.error === "string" && raw.error !== "" ? { error: raw.error.slice(0, 300) } : {}),
  };
}

const INSTALL_ID = /^in_[0-9a-f]{24}$/;
const INSTALL_STATES = new Set(["starting", "working", "done", "failed"]);
const INSTALL_STEPS = new Set(["finding", "downloading", "checking", "unpacking"]);
/** An install the owner started from the app: its id, tool, where it got to, how far, the version it put in, why it failed. */
export function installOf(raw) {
  if (!raw || typeof raw !== "object" || !INSTALL_ID.test(raw.id ?? "") || !TOOLS.has(raw.tool) || !INSTALL_STATES.has(raw.state) || !Number.isSafeInteger(raw.at)) return null;
  return {
    id: raw.id,
    tool: raw.tool,
    state: raw.state,
    at: raw.at,
    ...(INSTALL_STEPS.has(raw.step) ? { step: raw.step } : {}),
    ...(Number.isSafeInteger(raw.percent) && raw.percent >= 0 && raw.percent <= 100 ? { percent: raw.percent } : {}),
    ...(typeof raw.version === "string" && raw.version !== "" ? { version: raw.version.slice(0, 64) } : {}),
    ...(typeof raw.error === "string" && raw.error !== "" ? { error: raw.error.slice(0, 300) } : {}),
  };
}

function machineOf(raw, previous = null) {
  const given = raw && typeof raw === "object" ? raw : {};
  const base = previous ?? {};
  const pick = (key, fallback) => (given[key] !== undefined ? given[key] : base[key] !== undefined ? base[key] : fallback);
  const slots = pick("slotCounts", null);
  // Mail-only is the pairing's, fixed at add: a device a session paired through its Context connection (`pair_device`).
  const mailOnly = base.mailOnly === true || (previous === null && given.mailOnly === true);
  // Fixed at add too: only a runner's system service says it (`machineRoom.js` `pairedByService`).
  const service = base.service === true || (previous === null && given.service === true);
  const tools = mailOnly ? [] : (pick("tools", ["claude", "codex"]) ?? []).filter((tool) => TOOLS.has(tool));
  const chats = {};
  for (const [key, rule] of Object.entries(pick("chats", {}) ?? {}).slice(0, 50)) if (ID.test(key)) chats[key] = chatRuleOf(rule);
  return {
    id: base.id ?? given.id,
    name: String(pick("name", "Computer")).slice(0, 100),
    os: ["macos", "linux", "windows"].includes(pick("os", "linux")) ? pick("os", "linux") : "linux",
    ownerId: base.ownerId ?? given.ownerId,
    publicKey: base.publicKey ?? given.publicKey,
    folders: foldersOf(pick("folders", [])),
    tools: [...new Set(tools)],
    limits: limitsOf(pick("limits", null), slots?.recommended),
    computerUse: pick("computerUse", false) === true,
    trustedRepos: (pick("trustedRepos", []) ?? []).filter((repo) => typeof repo === "string" && repo.length <= 200).slice(0, 100),
    chats,
    goodAt: typeof pick("goodAt", null) === "string" ? pick("goodAt", null).slice(0, 1024) : null,
    facts: pick("facts", null),
    slotCounts: slots,
    // Whether the owner picked the slot count; until they do, the runner's recommended count is used.
    slotsChosen: base.slotsChosen === true || Number.isSafeInteger(given.limits?.slots),
    status: pick("status", null),
    pausedUntil: Number.isSafeInteger(pick("pausedUntil", null)) ? pick("pausedUntil", null) : null,
    seenAt: Number.isSafeInteger(pick("seenAt", null)) ? pick("seenAt", null) : null,
    // The owner's alone, from the app's settings; a pairing never brings them (`add` drops them).
    when: whenOf(pick("when", "always")),
    bots: botsOf(pick("bots", "none")),
    ...keptOf(base, service && pick("dedicated", false) === true && mayKeep(given, base) && !lentToChat(chats)),
    // Never from the app's settings: only `raise` below sets it, for one day.
    raise: raiseOf(base.raise ?? null),
    // Never from the app's settings either: only `signIn` below sets it.
    signIn: signInOf(base.signIn ?? null),
    install: installOf(base.install ?? null),
    // Never from the app's settings or a pairing: only `noted` below sets it.
    ...(noteOf(base.note) ? { note: noteOf(base.note) } : {}),
    ...(service ? { service: true } : {}),
    ...(mailOnly ? { mailOnly: true } : {}),
    // When a mail-only device leaves on its own, whatever else happens; fixed at add.
    ...(mailOnly && Number.isSafeInteger(base.expiresAt ?? given.expiresAt) ? { expiresAt: base.expiresAt ?? given.expiresAt } : {}),
  };
}

/** Settings an owner or editor may change from the app; everything else is the pairing's or the runner's. */
const SETTABLE = new Set(["name", "folders", "tools", "limits", "computerUse", "trustedRepos", "chats", "goodAt", "when", "bots", "dedicated"]);
/** Settings that are one of a few words: any other value is refused, never read as the default. */
const WORDS = { when: WHEN, bots: BOTS };
/** A mail-only device's settings: its name only. Nothing an owner sets turns one into a computer Tex sends jobs to. */
const MAIL_ONLY_SETTABLE = new Set(["name"]);
/** A mail-only device that has been offline this long leaves on its own: its session is gone. */
export const MAIL_ONLY_OFFLINE_MS = 15 * 60 * 1000;

/**
 * @param {{exec: Function}} sql
 * @param {{now?: () => number}} [deps]
 */
export function workspaceMachines(sql, deps = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  const now = deps.now ?? (() => Date.now());
  const logins = loginApprovals(sql, now, deps.savers, deps.isMember);

  const get = (id) => {
    if (typeof id !== "string" || !ID.test(id)) return null;
    const row = all(sql.exec("SELECT row FROM ws_machines WHERE id = ? AND gone = 0", id))[0];
    return row ? rowOf(JSON.parse(row.row)) : null;
  };
  const save = (machine) => {
    sql.exec("INSERT INTO ws_machines (id, row, at, gone) VALUES (?, ?, ?, 0) ON CONFLICT(id) DO UPDATE SET row = excluded.row, at = excluded.at, gone = 0", machine.id, JSON.stringify(machine), now());
    return machine;
  };
  const runOf = (row) => (row ? { ...JSON.parse(row.row), state: row.state } : null);
  const run = (runId) => (typeof runId === "string" && ID.test(runId) ? runOf(all(sql.exec("SELECT row, state FROM ws_machine_runs WHERE run = ?", runId))[0]) : null);
  const liveRuns = (machineId) => all(sql.exec(`SELECT row, state FROM ws_machine_runs WHERE machine = ? AND state IN (${LIVE.map(() => "?").join(", ")})`, machineId, ...LIVE)).map(runOf);
  const usage = (machineId, days) => {
    const rows = all(sql.exec(`SELECT day, owner_ms, others_ms, others_runs FROM ws_machine_usage WHERE machine = ? AND day IN (${days.map(() => "?").join(", ")})`, machineId, ...days));
    return rows.reduce((sum, row) => ({ ownerMs: sum.ownerMs + row.owner_ms, othersMs: sum.othersMs + row.others_ms, othersRuns: sum.othersRuns + row.others_runs }), { ownerMs: 0, othersMs: 0, othersRuns: 0 });
  };
  const addUsage = (machineId, timeZone, fields) => {
    const day = dayOf(now(), timeZone);
    sql.exec(
      "INSERT INTO ws_machine_usage (machine, day, owner_ms, others_ms, others_runs) VALUES (?, ?, ?, ?, ?) ON CONFLICT(machine, day) DO UPDATE SET owner_ms = owner_ms + excluded.owner_ms, others_ms = others_ms + excluded.others_ms, others_runs = others_runs + excluded.others_runs",
      machineId, day, fields.ownerMs ?? 0, fields.othersMs ?? 0, fields.othersRuns ?? 0,
    );
  };

  return {
    now,
    get,
    /** The person's yes to a bot's logins, and the requests already answered (`loginRuns.js`). */
    logins,
    run,
    liveRuns,
    /** Every run kept for a job, whoever asked for it and on whichever computer. */
    /** Whether a run here, live or ended, was handed the grant with this hash: written before the runner is sent it. */
    grantGiven: (hash) => all(sql.exec("SELECT 1 AS yes FROM ws_machine_runs WHERE json_extract(row, '$.grantHash') = ? LIMIT 1", hash)).length > 0,
    /** The bot's own turn the run holding this grant is, `{bot, id, tools}`; null for any other run, and once it has ended. */
    turnGiven(hash, execution = false) {
      const [held] = all(sql.exec("SELECT row FROM ws_machine_runs WHERE json_extract(row, '$.grantHash') = ? AND state != 'ended' LIMIT 1", hash));
      if (execution && !held && !this.grantGiven(hash)) return { cloud: true };
      const { bot, turn, kind, runId, startedAt, grantOwner, resumed } = held === undefined ? {} : JSON.parse(held.row);
      if (execution) return kind === "helper" && bot ? { bot, runId, startedAt, owner: grantOwner, turn: !!turn, resumed: !!resumed } : null;
      return turn === undefined ? null : { bot, id: turn.id, tools: turn.tools };
    },
    runsOfJob: (jobId) => (typeof jobId === "string" && ID.test(jobId) ? all(sql.exec("SELECT row, state FROM ws_machine_runs WHERE job = ?", jobId)).map(runOf) : []),
    list: () => all(sql.exec("SELECT row FROM ws_machines WHERE gone = 0 ORDER BY id")).map((row) => rowOf(JSON.parse(row.row))),

    /** A machine the control plane just paired or registered. Its owner, key and id never change afterwards. */
    add(fields) {
      if (!fields || !ID.test(fields.id ?? "") || !ID.test(fields.ownerId ?? "") || !/^[A-Za-z0-9_-]{43}$/.test(fields.publicKey ?? "")) {
        throw new MachineRefused("bad_machine");
      }
      const existing = get(fields.id);
      if (existing && (existing.ownerId !== fields.ownerId || existing.publicKey !== fields.publicKey)) throw new MachineRefused("bad_machine", "a machine's owner and key never change");
      // Lending is its owner's own choice in the app, never the pairing's: a pairing that names them changes nothing.
      const { when: _when, bots: _bots, dedicated: _dedicated, ...paired } = fields;
      // A new machine counts as seen when it is added, so one that never connects still leaves on time.
      return save(machineOf(existing ? paired : { ...paired, seenAt: now() }, existing));
    },

    /** The owner's settings from the app. Unknown keys are refused, not ignored. */
    set(id, patch) {
      const machine = get(id);
      if (!machine) throw new MachineRefused("unknown_machine");
      const settable = machine.mailOnly === true ? MAIL_ONLY_SETTABLE : SETTABLE;
      for (const key of Object.keys(patch ?? {})) {
        if (!settable.has(key)) throw new MachineRefused("bad_setting", key);
        if (Object.hasOwn(WORDS, key) && !WORDS[key].includes(patch[key])) throw new MachineRefused("bad_setting", key);
      }
      if (patch?.dedicated !== undefined && typeof patch.dedicated !== "boolean") throw new MachineRefused("bad_setting", "dedicated");
      const next = machineOf(patch, machine);
      // Refused, never quietly dropped: it is lent to somebody, and that ends first, or its service never paired it.
      if (patch?.dedicated === true && next.dedicated !== true) throw new MachineRefused(pairedByService(machine) ? "lent" : "runnerTooOld", "dedicated");
      // Nobody else's work joins a run that may use its owner's logins, and none that is already there sees one start:
      // lending waits for what runs here, whether or not the mark was taken off first.
      const live = liveRuns(id);
      if (lentOut(next) && (patch.bots !== undefined || patch.chats !== undefined) && live.some((held) => held.logins || machine.dedicated === true)) throw new MachineRefused("in_use", "lending");
      if (next.dedicated === true && !keptForAll(next) && (machine.dedicated !== true || keptForAll(machine)) && live.some((held) => held.fromOwner !== true || held.askerId !== machine.ownerId)) throw new MachineRefused("in_use", "dedicated");
      return save(next);
    },

    /** The owner's "more time today": added to today's limit, gone tomorrow. `minutes` from 1 to a day. */
    raise(id, minutes) {
      const machine = get(id);
      if (!machine) throw new MachineRefused("unknown_machine");
      if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 24 * 60) throw new MachineRefused("bad_setting", "minutes");
      const day = dayOf(now(), machine.limits.timeZone);
      const already = machine.raise?.day === day ? machine.raise.extraMs : 0;
      return save({ ...machine, raise: { day, extraMs: Math.min(already + minutes * 60_000, DAY_MS) } });
    },

    /** Where a sign-in from the app has got to (`serveMachines.js`, `machineSockets.js`). */
    signIn(id, next) {
      const machine = get(id);
      if (!machine) return null;
      return save({ ...machine, signIn: signInOf({ ...next, at: now() }) });
    },

    /** Where an install from the app has got to (`serveMachines.js`, `machineSockets.js`). */
    install(id, next) {
      const machine = get(id);
      if (!machine) return null;
      return save({ ...machine, install: installOf({ ...next, at: now() }) });
    },

    /**
     * Where a machine's generated note now is (`machines/machineNotes.js`), or null once it was put away. Also for a
     * machine already disconnected, whose note is put away after it. Changes nothing else, and not the row's clock.
     */
    noted(id, note) {
      if (typeof id !== "string" || !ID.test(id)) return false;
      const held = all(sql.exec("SELECT row FROM ws_machines WHERE id = ?", id))[0];
      if (!held) return false;
      const { note: _was, ...row } = JSON.parse(held.row);
      const next = noteOf(note);
      sql.exec("UPDATE ws_machines SET row = ? WHERE id = ?", JSON.stringify(next ? { ...row, note: next } : row), id);
      return true;
    },

    /** Disconnected machines whose note is still in the workspace, `[{ id, path }]`: each is put away at the next change. */
    goneNotes() {
      // full-scan-ok: one row for each computer the workspace ever paired, capped at 200.
      return all(sql.exec("SELECT id, row FROM ws_machines WHERE gone = 1 ORDER BY at DESC LIMIT 200")).flatMap((held) => {
        const note = noteOf(JSON.parse(held.row).note);
        return note ? [{ id: held.id, path: note.path }] : [];
      });
    },

    /** What the runner reported: facts, slot counts, status. */
    seen(id, fields) {
      const machine = get(id);
      if (!machine) return null;
      const next = { ...machine, seenAt: now() };
      if (fields.facts) next.facts = fields.facts;
      // The runner's own report is the truth: a Mac added before the register path kept the OS read "Linux" (2026-11-05).
      if (["macos", "linux", "windows"].includes(fields.facts?.os)) next.os = fields.facts.os;
      if (fields.slotCounts) {
        // The first report sizes the slots at the recommended count; a later one only caps them at the most.
        if (!machine.slotsChosen) next.limits = { ...machine.limits, slots: fields.slotCounts.recommended };
        next.limits = { ...next.limits, slots: Math.min(next.limits.slots, fields.slotCounts.most) };
        next.slotCounts = fields.slotCounts;
      }
      if (fields.status) next.status = fields.status;
      if (fields.pausedUntil !== undefined) next.pausedUntil = fields.pausedUntil;
      return save(next);
    },

    /** Disconnected: the row is kept as a tombstone, its live runs end. */
    remove(id) {
      const ended = liveRuns(id);
      for (const held of ended) this.end(held.runId, { outcome: "cancelled", error: "machine removed" });
      sql.exec("UPDATE ws_machines SET gone = 1, at = ? WHERE id = ?", now(), id);
      sql.exec("DELETE FROM ws_machine_mail WHERE machine = ?", id);
      return ended;
    },

    /** Keeps a line sent to a mail-only device, so a reconnect hands it over again; nothing for a full machine. */
    holdMail(id, frame) {
      const machine = get(id);
      if (machine?.mailOnly !== true || typeof frame?.messageId !== "string") return false;
      sql.exec("INSERT INTO ws_machine_mail (id, machine, frame, at) VALUES (?, ?, ?, ?) ON CONFLICT(machine, id) DO NOTHING", frame.messageId, id, JSON.stringify(frame), now());
      sql.exec("DELETE FROM ws_machine_mail WHERE machine = ? AND (at < ? OR id NOT IN (SELECT id FROM ws_machine_mail WHERE machine = ? ORDER BY at DESC LIMIT ?))", id, now() - HELD_MAIL_MS, id, HELD_MAIL_MAX);
      return true;
    },

    /** A device's mail from the last `HELD_MAIL_MS`, oldest first. */
    heldMail(id) {
      return all(sql.exec("SELECT frame FROM ws_machine_mail WHERE machine = ? AND at >= ? ORDER BY at ASC, rowid ASC", id, now() - HELD_MAIL_MS)).map((row) => JSON.parse(row.frame));
    },

    /**
     * Whether a job may take a slot now. Null when it may; otherwise the code that held.
     * `ask` is `{chat, fromOwner, askerId, tool, folder, approved?}`; `online` whether the runner is connected.
     * A bot's run is `{bot: {ownerId, name?}, tool, folder}`: no chat's rule governs it, only `bots` and `when`,
     * and it is the owner's own work only when the bot's owner is the machine's owner, whatever else `ask` says.
     */
    admit(id, ask, online) {
      const machine = get(id);
      if (!machine) return { code: "unknown_machine" };
      // A mail-only device gets mail and never a job, whoever asks (owner, 2026-11-04).
      if (machine.mailOnly === true) return { code: "mail_only" };
      const isBot = ask.bot !== undefined && ask.bot !== null;
      const bot = isBot ? botOf(ask.bot) : null;
      // Whose work it is, for the slots and limits: a bot's is its owner's, never what the caller says.
      const own = isBot ? bot !== null && worksAsOwn(machine, bot.ownerId) : ask.fromOwner === true;
      const rule = isBot ? null : machine.chats[ask.chat] ?? null;
      if (isBot) {
        // Lending to bots is the owner's own yes: none, their own bots, or every bot of the workspace.
        if (bot === null || machine.bots === "none" || (machine.bots === "mine" && !own)) return { code: "botsNotAllowed" };
        // A run that leans on the computer's own sign-ins, or on a longer grant, goes nowhere else (`machineRunGate.js`).
        if (ask.dedicated === true && !dedicatedTo(machine, bot.ownerId)) return { code: "needsSecrets" };
        // Logins are used on a Linux computer kept for this person's bots and nowhere else, whatever was asked.
        if (ask.logins === true && (!takesLogins(machine, bot.ownerId) || !LOGIN_VERSION.test(ask.version ?? "") || typeof ask.environment !== "string")) return { code: "needsSecrets" };
        // On a kept computer a bot runs only as its owner approved it, card and environment both, logins or none:
        // somebody else's edit of either starts nothing there (one approval for all of their bots stops at such an edit too). A server that boxes each run starts nothing where no `version` was said; a look may come before it is known.
        if ((ask.version !== undefined || (ask.starting === true && boxesRuns(machine))) && machine.dedicated === true && !logins.covers(machine, bot, ask)) return { code: "loginApproval" };
        // One environment to a computer, but where each run has its own box: a bot of another is not beside one whose logins are in use.
        if (!keptForAll(machine) && ask.environment !== undefined && machine.loginEnvironment !== undefined && machine.loginEnvironment !== ask.environment) return { code: "otherEnvironment" };
      } else if (!own) {
        if (!rule) return { code: "rule" };
        if (rule.who === "owner" || (Array.isArray(rule.who) && !rule.who.includes(ask.askerId))) return { code: "rule" };
      }
      // "Never" stops everything, the owner's own ask too. "When I'm away" is the runner's to know: one that can't
      // tell reads as never for a bot and for anybody else's job, because an unenforced "away" is a lie.
      if (machine.when === "never") return { code: "off" };
      if (machine.when === "away" && (isBot || !own) && machine.facts?.whenRule !== true) return { code: "off" };
      if (!isBot && !own && rule.askFirst && !rule.always.includes(ask.askerId) && ask.approved !== true) return { code: "ask_first" };
      if (!online) return { code: "offline" };
      if (isBot && (!pairedByService(machine) || machine.facts?.botRuns !== true || (ask.logins === true && machine.facts?.loginForwarder !== true))) return { code: "runnerTooOld" };
      if (machine.status && machine.status.ready === false) return { code: "not_ready" };
      if (pausesWhole(machine) && machine.pausedUntil !== null && machine.pausedUntil > now()) return { code: "plan_limit", until: machine.pausedUntil };
      if (!machine.tools.includes(ask.tool)) return { code: "tool" };
      // Somebody else's bot is held to a folder of its own, which only Claude Code can be (`machine-runner/src/confine.rs`).
      if (isBot && !own && ask.tool !== "claude") return { code: "tool" };
      if (ask.folder !== WORK_FOLDER && !machine.folders.includes(ask.folder)) return { code: "folder" };
      const live = liveRuns(id);
      const { limits } = machine;
      const byMemory = heldByMemoryAlone(machine);
      if (!byMemory && live.length >= limits.slots) return { code: "busy" };
      if (!fitsMemory(machine, live, ask)) return { code: "busy" };
      // What another environment's bot, or anybody else, started there before ends first.
      if (ask.logins === true && !keptForAll(machine) && live.some((held) => held.fromOwner !== true || (held.environment !== undefined && held.environment !== ask.environment))) return { code: "busy" };
      if (!own) {
        if (limits.keepOneForOwner && live.length >= limits.slots - 1) return { code: "busy" };
        if (!isBot && live.filter((held) => held.chat === ask.chat && !held.fromOwner).length >= rule.slots) return { code: "busy" };
      }
      const today = usage(id, [dayOf(now(), limits.timeZone)]);
      if (countsTime(machine, "dayMs") && today.ownerMs + today.othersMs >= dayLimitOf(machine, now())) return { code: "limit_day" };
      const week = usage(id, weekOf(now(), limits.timeZone));
      if (countsTime(machine, "weekMs") && week.ownerMs + week.othersMs >= limits.weekMs) return { code: "limit_week" };
      if (!own && (today.othersMs >= limits.othersDayMs || today.othersRuns >= limits.othersRunsPerDay)) return { code: "limit_others" };
      return null;
    },

    /** What a run started now on behalf of `ask` may have: others' runs never get computer use, and get network and helpers only if the chat allows. */
    powers(id, ask) {
      const machine = get(id);
      // A bot's run: never the screen, the network it needs to reach its mail, and its own subagents only on its owner's own computer.
      if (ask.bot) return { computerUse: false, network: true, helpers: worksAsOwn(machine, botOf(ask.bot)?.ownerId) };
      const rule = machine?.chats[ask.chat] ?? chatRuleOf(null);
      return ask.fromOwner
        ? { computerUse: machine?.computerUse === true && ask.computerUse === true, network: true, helpers: true }
        : { computerUse: false, network: rule.network, helpers: rule.helpers };
    },

    /** Records a run that took a slot. Throws when the run id is taken. */
    start(fields) {
      if (run(fields.runId)) throw new MachineRefused("run_taken");
      const machine = get(fields.machineId);
      if (fields.logins && machine && !keptForAll(machine)) save({ ...machine, loginEnvironment: fields.logins.environment });
      const row = { ...fields, startedAt: now(), lastStep: 0, wallMs: 0, steps: [] };
      sql.exec("INSERT INTO ws_machine_runs (run, machine, job, chat, owner, state, row, at) VALUES (?, ?, ?, ?, ?, 'assigned', ?, ?)", fields.runId, fields.machineId, fields.jobId, fields.chat, fields.fromOwner ? 1 : 0, JSON.stringify(row), now());
      if (!fields.fromOwner) addUsage(fields.machineId, machine?.limits.timeZone, { othersRuns: 1 });
      return row;
    },

    /** Changes a live run's row; the state only moves forward. */
    update(runId, patch, state) {
      const held = run(runId);
      if (!held || held.state === "ended") return null;
      const { state: _state, ...row } = { ...held, ...patch };
      // A settled model call updates the cache window. Leave the live-runs index alone when the state stays put.
      if (state == null || state === held.state) sql.exec("UPDATE ws_machine_runs SET row = ?, at = ? WHERE run = ?", JSON.stringify(row), now(), runId);
      else sql.exec("UPDATE ws_machine_runs SET row = ?, state = ?, at = ? WHERE run = ?", JSON.stringify(row), state, now(), runId);
      return { ...row, state: state ?? held.state };
    },

    /** A run ended: its time is counted against the machine, once. */
    end(runId, result) {
      const held = run(runId);
      if (!held || held.state === "ended") return null;
      const machine = get(held.machineId);
      const wallMs = Number.isSafeInteger(result.wallMs) ? Math.max(0, result.wallMs) : Math.max(0, now() - held.startedAt);
      addUsage(held.machineId, machine?.limits.timeZone, held.fromOwner ? { ownerMs: wallMs } : { othersMs: wallMs });
      return this.update(runId, { result: { ...result, wallMs }, endedAt: now(), wallMs }, "ended");
    },

    /** How much each machine has used today and this week, for the machine page. `dayCounts` false: no day's limit pauses it. */
    used(id) {
      const machine = get(id);
      if (!machine) return null;
      const today = usage(id, [dayOf(now(), machine.limits.timeZone)]);
      const week = usage(id, weekOf(now(), machine.limits.timeZone));
      return { todayMs: today.ownerMs + today.othersMs, othersTodayMs: today.othersMs, othersRunsToday: today.othersRuns, weekMs: week.ownerMs + week.othersMs, dayCounts: countsTime(machine, "dayMs") };
    },

    /**
     * "Ask me first": the ask for this job, chat and asker on a machine, made now if there is none.
     * `{id, state}`, its state `pending`, `yes` or `no` until the owner answers otherwise.
     */
    ask(machineId, fields) {
      const found = all(sql.exec("SELECT id, state, row, at FROM ws_machine_asks WHERE machine = ? AND chat = ? AND asker = ? AND job = ? AND at > ? ORDER BY at DESC LIMIT 1", machineId, fields.chat, fields.askerId, fields.jobId, now() - ASK_KEPT_MS))[0];
      if (found) return { ...JSON.parse(found.row), id: found.id, state: found.state };
      const id = `ask_${Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      const row = { machineId, chat: fields.chat, askerId: fields.askerId, jobId: fields.jobId, title: typeof fields.title === "string" ? fields.title.slice(0, 200) : null, chatName: typeof fields.chatName === "string" ? fields.chatName.slice(0, 100) : null, askedAt: now() };
      sql.exec("INSERT INTO ws_machine_asks (id, machine, chat, asker, job, state, row, at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)", id, machineId, fields.chat, fields.askerId, fields.jobId, JSON.stringify(row), now());
      return { ...row, id, state: "pending" };
    },

    /** Whether the owner said yes to this job, chat and asker on a machine, within the day. */
    approved(machineId, fields) {
      return all(sql.exec("SELECT 1 AS yes FROM ws_machine_asks WHERE machine = ? AND chat = ? AND asker = ? AND job = ? AND state = 'yes' AND at > ? LIMIT 1", machineId, fields.chat, fields.askerId, fields.jobId, now() - ASK_KEPT_MS)).length > 0;
    },

    /** The owner's answer to one ask on their machine; null when there is no such ask waiting. */
    answer(machineId, askId, yes) {
      if (typeof askId !== "string" || !ID.test(askId)) return null;
      const found = all(sql.exec("SELECT row, state FROM ws_machine_asks WHERE id = ? AND machine = ? AND at > ?", askId, machineId, now() - ASK_KEPT_MS))[0];
      if (!found || found.state !== "pending") return null;
      const state = yes === true ? "yes" : "no";
      sql.exec("UPDATE ws_machine_asks SET state = ? WHERE id = ?", state, askId);
      return { ...JSON.parse(found.row), id: askId, state };
    },

    /** The asks on a machine still waiting for its owner, newest first. */
    pendingAsks(machineId) {
      return all(sql.exec("SELECT id, row FROM ws_machine_asks WHERE machine = ? AND state = 'pending' AND at > ? ORDER BY at DESC LIMIT 20", machineId, now() - ASK_KEPT_MS)).map((found) => ({ ...JSON.parse(found.row), id: found.id }));
    },

    /**
     * Mail-only devices whose time is up, or that have been offline `MAIL_ONLY_OFFLINE_MS` (their session is gone):
     * the ids to remove. `online(id)` says whether a device's runner is connected now; `seenAt` is when it was last
     * heard from or went offline.
     */
    leaving(online) {
      const at = now();
      return this.list()
        .filter((machine) => machine.mailOnly === true)
        .filter((machine) => (Number.isSafeInteger(machine.expiresAt) && machine.expiresAt <= at) || (!online(machine.id) && at - (machine.seenAt ?? at) >= MAIL_ONLY_OFFLINE_MS))
        .map((machine) => machine.id);
    },

    /** Old ended runs and old usage days, dropped. */
    sweep() {
      sql.exec("DELETE FROM ws_machine_asks WHERE at < ?", now() - ASK_KEPT_MS);
      sql.exec("DELETE FROM ws_machine_runs WHERE state = 'ended' AND at < ?", now() - ENDED_KEPT_MS);
      sql.exec("DELETE FROM ws_machine_usage WHERE day < ?", dayOf(now() - USAGE_DAYS_KEPT * 86400000, "UTC"));
      sql.exec("DELETE FROM ws_machine_mail WHERE at < ?", now() - HELD_MAIL_MS);
    },
  };
}
