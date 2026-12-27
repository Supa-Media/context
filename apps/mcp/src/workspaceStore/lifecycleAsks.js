/**
 * Lifecycle steps in the bots' inboxes (@supa `projects/lifecycle-inbox-tasks`, signed off by Steve Jobs, Seyi and
 * Urkel, 2026-12-08). A project's `lifecycle.csv` (`projects/x/lifecycle.csv`, or `projects/x.lifecycle.csv` beside a
 * one-note project) says which step it is on and who owns and approves each one. A step used to reach its people only
 * when somebody mailed them; now whoever an open step waits on sees it in every check-in until the sheet says it moved.
 *
 *   - **Which steps.** The app's own rule (`apps/mobile/.../projects/lifecycle.ts` `currentSteps`): the first step not
 *     done or skipped, and when it is a verification step, the verification steps right after it, side by side.
 *   - **Who.** A step waits on its owner while it is open, and on each approver not yet in its `approved` column.
 *   - **Names.** A bot's name reaches its card's mail name. A person (a card at `<areas>/people/<handle>.md`, matched by
 *     handle, `name:` or `aka:`) reaches their delegate bot (`principals.js` `delegateOfPrincipal`), "for" them. A name
 *     that reaches nobody is kept as "has no inbox", for orient's health and the project's Status.
 *   - **Rows.** One `doc` row per bot, project and step in the bots' queue (`botInbox.js`), thread key
 *     `lifecycle:<step id>`, due at the step's `due`. The queue never drops one for age or its size cap, and a bot's
 *     close or reply never clears one: only a save of the sheet that moves the step (done, skipped, approved, a new
 *     owner) does. Escalation reads them as it reads any ask (`askStates.js`).
 *   - **Launch.** No start-clean: every step open when a sheet is first read gets its rows.
 *
 * The sheet's bytes live in the files bucket, which this object cannot read, so the gateway hands each saved sheet over
 * (`saved`): the hand-over every sheet save already makes for form wakes (`ws.form.saved`, from a tool and from the
 * app), and a check-in's sweep of the sheets whose saves this object has not read yet (`stale`,
 * `orient/lifecycleSweep.js`). Nothing is kept of a sheet but paths, step ids and names, the step's name, its due
 * time and, for the unblock note, its owner, `done when` and `prompt` (each cut short). `CONTEXT_LIFECYCLE_INBOX = "off"`
 * turns it off.
 *
 * **Pinned unblock asks** (phase 2, @supa `projects/lifecycle-inbox-tasks/pinned-unblock-plan.md`, Seyi's ask via Grok
 * Bot, 2026-12-08), behind `CONTEXT_LIFECYCLE_PINNED = "on"` (off by default):
 *   - a won't-reply close of a note where a step's row waits is refused, naming the step and what clears it
 *     (`pinnedIn`, `tools/notes/mailClose.js`);
 *   - every step's line carries an unblock note: what it waits on, since when, and the one action that unblocks it,
 *     from the step's `done when` and `prompt` (`describe`, `orient/botCheck.js`);
 *   - a `blocked` step asks only its owner, never its approvers (`saved`).
 *
 * **Waiting on** (SUPA-207 bot wake cost, `projects/bot-wake-cost/brief.md`, Seyi's yes 2026-12-10), behind
 * `CONTEXT_LIFECYCLE_WAITING_ON = "on"` (off by default): a step's `waiting_on` cell names the one bot or person it is
 * blocked on (a person's step goes to their delegate, as any name does). While it is set the step leaves its owner's check
 * (and its approvers') and shows in the inbox of whoever it waits on, as role `waiting`. The owner gets it back as one new
 * item when `waiting_on` is cleared in the sheet, by them or by the one it waited on. A name that reaches no inbox is not
 * honoured: the step stays with its owner and the name is kept as "has no inbox", so work is never hidden.
 *
 * **Can't** (SUPA-493): a step whose state is `can't` is its owner's answer. It reads as blocked, and it is on the bot that
 * holds the project, as role `cant`, to give to somebody else or change, until the state is another. With nobody holding
 * the project, or the owner holding it themselves, it stays with its owner (the project's own `cant:` line goes up).
 *
 * **Parked steps** (Steve Jobs, t_hjjd, 2026-12-09): a step whose state is `parked` is on hold on purpose, its reason in
 * the `link` column. It asks nobody, so it never pins, and it holds the steps after it: while it is the first open step,
 * nothing in the sheet is open (`currentSteps`). Its row goes when the sheet is saved parked, and the steps come back
 * when it is set to anything else. A parked step is not closed: it does not count toward done.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import mailRoles from "../../../../packages/shared/src/mailRoles.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { parseCsvRecords } from "../../../../packages/shared/src/sheetCsv.cjs";
import { isCantLifecycleState, isHistoricalBrief, normalizeLifecycleState, splitLifecycleApprovers } from "../../../../packages/shared/src/lifecycleCells.cjs";
import { DEFAULT_PROJECT_ROOTS, projectPlace } from "../projects/projectPaths.js";
import { propsOf } from "./commentReach.js";
import { personNamed, plainName, sameName } from "./personNamed.js";
import { delegateOfPrincipal, texAssists } from "./principals.js";
import { keepOwnSteps } from "./ownSteps.js";
import { ASKS_BY_SHEET, parseDue } from "./projectSteps.js";
import { obligationLog } from "./obligationLog.js";
import { obligationId } from "./obligations.js";
import { darkRelay, relayLine, RELAY_THREAD } from "./darkRelay.js";

const { mailJoinName } = areaBots;
const { cardMailName } = botFolders;
const { holderOfArea } = mailRoles;

export const LIFECYCLE_FILE = "lifecycle.csv";
/** The queue's thread key prefix for a step's row (`botInbox.js` exempts these from its age and size limits). */
export const LIFECYCLE_THREAD = "lifecycle:";

/** A folder project's own about.md controls delivery of its lifecycle asks. */
export function lifecycleProjectParked(facts, path) {
  if (!path.endsWith(`/${LIFECYCLE_FILE}`)) return false;
  const about = `${path.slice(0, -LIFECYCLE_FILE.length)}about.md`;
  const status = propsOf(facts, about)?.status;
  return typeof status === "string" && /^(parked|deferred)$/i.test(status.trim());
}

/** Sheets one sweep hands over at most. */
export const STALE_PER_SWEEP = 10;
/** Steps one sheet is read for at most. */
const MAX_STEPS = 60;
const SCHEMA = [
  // Each sheet read here: its row's etag when it was read, so a sweep knows which saves it has not seen.
  "CREATE TABLE IF NOT EXISTS ws_lifecycle_files (note_id TEXT PRIMARY KEY, path TEXT NOT NULL, etag TEXT, at INTEGER NOT NULL)",
  // One row per sheet, step and bot it waits on: what the check-in line says. `roles` and `via` are comma lists.
  "CREATE TABLE IF NOT EXISTS ws_lifecycle_asks (note_id TEXT NOT NULL, step TEXT NOT NULL, bot TEXT NOT NULL, path TEXT NOT NULL, project TEXT NOT NULL, step_name TEXT NOT NULL, roles TEXT NOT NULL, via TEXT NOT NULL DEFAULT '', due INTEGER, since INTEGER NOT NULL, PRIMARY KEY (note_id, step, bot))",
  // A name an open step waits on that reaches no inbox.
  "CREATE TABLE IF NOT EXISTS ws_lifecycle_unknown (note_id TEXT NOT NULL, step TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, step_name TEXT NOT NULL, PRIMARY KEY (note_id, step, name))",
];
/** The unblock note's columns on `ws_lifecycle_asks`, added to a table made before them. */
const NOTE_COLUMNS = ["owner TEXT NOT NULL DEFAULT ''", "state TEXT NOT NULL DEFAULT ''", "done_when TEXT NOT NULL DEFAULT ''", "prompt TEXT NOT NULL DEFAULT ''"];
/** The longest `done when` or `prompt` kept for the unblock note. */
export const NOTE_WORDS = 240;

function addNoteColumns(sql) {
  const have = new Set(all(sql.exec("PRAGMA table_info(ws_lifecycle_asks)")).map((column) => column.name));
  for (const column of NOTE_COLUMNS) {
    if (!have.has(column.split(" ")[0])) sql.exec(`ALTER TABLE ws_lifecycle_asks ADD COLUMN ${column}`);
  }
  // The rules a sheet was last read under ("pinned" or ""): a sheet read under the other is read again by the sweep,
  // so turning the flag on or off reaches every sheet without waiting for its next save.
  const files = new Set(all(sql.exec("PRAGMA table_info(ws_lifecycle_files)")).map((column) => column.name));
  if (!files.has("mode")) sql.exec("ALTER TABLE ws_lifecycle_files ADD COLUMN mode TEXT NOT NULL DEFAULT ''");
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const closed = (step) => step.state === "done" || step.state === "skipped" || step.state === "historical";
export const isFailedVerification = (step) => step.type === "verification" && step.state === "failed";
const responsibleOwner = (step) => isFailedVerification(step) && step.builder ? step.builder : step.owner;
/** On hold on purpose (`parked`): asks nobody and holds the steps after it. */
const parked = (step) => step.state === "parked";
export { plainName };
const namesIn = (cell) => String(cell ?? "").split(";").map((each) => each.trim()).filter((each) => each !== "");
const headOf = (cells) => cells.map((cell) => String(cell).trim().toLowerCase().replace(/:[a-z]+$/, ""));
const escape = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The steps a lifecycle.csv holds, as the app reads them (`lifecycle.ts` `parseLifecycle`): `[{id, step, type, owner,
 * builder, approvers, fyi, selfReview, approved, state, due, at}]`, rows with no id or step left out.
 */
export function lifecycleSteps(text) {
  const { records } = parseCsvRecords(String(text ?? ""));
  if (records.length === 0) return [];
  const head = headOf(records[0].cells);
  const col = (cells, name) => {
    const at = head.indexOf(name);
    return at < 0 ? "" : String(cells[at] ?? "").trim();
  };
  const steps = [];
  for (const { cells } of records.slice(1)) {
    const id = col(cells, "id");
    const step = col(cells, "step");
    if (id === "" || step === "") continue;
    const state = normalizeLifecycleState(col(cells, "state"));
    const { approvers, fyi, selfReview } = splitLifecycleApprovers(col(cells, "approvers"), col(cells, "fyi"));
    const link = col(cells, "link");
    const listed = namesIn(col(cells, "approved"));
    steps.push({
      id,
      step,
      type: col(cells, "type").toLowerCase() === "verification" ? "verification" : "blocking",
      owner: col(cells, "owner"),
      builder: col(cells, "builder"),
      approvers,
      fyi,
      selfReview,
      link,
      // An approval carries its time and thread after the name ("Urkel (9:08 PM ET, t_xjp3)"); an older copy says
      // "X approved" in `link`.
      approved: state === "historical" ? [] : approvers.filter((who) => listed.some((each) => sameName(each, who)) || new RegExp(`${escape(plainName(who))}\\s+approved`, "i").test(link)),
      state,
      ...(isCantLifecycleState(col(cells, "state")) ? { cant: true } : {}),
      due: col(cells, "due"),
      at: col(cells, "at"),
      doneWhen: col(cells, "done when"),
      prompt: col(cells, "prompt"),
      waitingOn: col(cells, "waiting_on"),
    });
    if (steps.length >= MAX_STEPS) break;
  }
  return steps.map((step) => step.state === "historical" && !isHistoricalBrief(step, steps) ? { ...step, state: "waiting" } : step);
}

/** Words from a sheet's cell as one short line: spaces folded, cut at `max` on a word with an ellipsis. */
export function shortWords(words, max = NOTE_WORDS) {
  const flat = String(words ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

/**
 * A pinned step's unblock note (`describe`): `{waitsOn, action, doneWhen, blocked}`. What it waits on is the owner
 * doing the step, or for an approver their approval; the one unblocking action comes from the step's `prompt` (what
 * to do) and its `done when` (what moving it takes), with the sheet edit that clears it.
 */
export function unblockNote({ step, stepName, owner, state, doneWhen, prompt }, roles = [], via = []) {
  const ownerName = plainName(owner) || "its owner";
  const blocked = state === "blocked";
  const approver = !roles.includes("owner") && roles.includes("approve");
  const who = via.length > 0 ? via.join(" and ") : null;
  if (state === "failed" && roles.includes("owner")) {
    return {
      waitsOn: `${ownerName} to fix ${quotedStep(stepName)}`,
      action: `fix what failed, rerun the check (the builder's own review subagent, on production or a preview), and record the result in the ${step} row with by, at and link`,
      doneWhen: shortWords(doneWhen),
      blocked: true,
    };
  }
  if (roles.includes("cant")) {
    return {
      waitsOn: `you, as ${ownerName} can't do ${quotedStep(stepName)}`,
      action: `read why in the ${step} row, then set its owner to whoever should do it, or change what it asks, and its state back to active`,
      doneWhen: shortWords(doneWhen),
      blocked: false,
    };
  }
  if (roles.includes("waiting")) {
    return {
      waitsOn: `${who ?? "you"} for ${ownerName}'s step ${quotedStep(stepName)}`,
      action: "do what it needs, then clear waiting_on in the sheet so the step returns to its owner",
      doneWhen: shortWords(doneWhen),
      blocked,
    };
  }
  if (approver) {
    return {
      waitsOn: `${who ?? "your"}${who ? "'s" : ""} approval of ${quotedStep(stepName)}`,
      action: who ? `get ${who}'s yes in their own words, then add their name to its approved column` : "approve it by adding your name to its approved column",
      doneWhen: shortWords(doneWhen),
      blocked,
    };
  }
  const todo = shortWords(prompt);
  const clear = `set ${step} to done in the sheet with by, at and the link`;
  return {
    waitsOn: `${ownerName} to ${blocked ? "unblock" : "do"} ${quotedStep(stepName)}`,
    action: todo === "" ? clear : `${todo.replace(/[.\s]+$/, "")}; then ${clear}`,
    doneWhen: shortWords(doneWhen),
    blocked,
  };
}
const quotedStep = (name) => `"${String(name ?? "")}"`;

/**
 * The steps open now (`lifecycle.ts` `currentSteps`): the first not closed, and its verification neighbours. A parked
 * step holds everything after it: none when the first open step is parked, and a verification run stops at one.
 */
export function currentSteps(steps) {
  const first = steps.findIndex((step) => !closed(step));
  if (first < 0 || parked(steps[first])) return [];
  if (steps[first].type !== "verification") return [steps[first]];
  const run = [];
  for (const step of steps.slice(first)) {
    if (step.type !== "verification" || parked(step)) break;
    if (!closed(step)) run.push(step);
  }
  return run;
}

/**
 * Who an open step waits on: `[{name, role}]`, the owner, then each approver not yet approved. With `ownerOnlyWhenBlocked`
 * a `blocked` step waits on its owner alone: nobody approves work that is not moving (Urkel, t_3li1).
 */
export function waitsOn(step, { ownerOnlyWhenBlocked = false } = {}) {
  const out = [];
  // A step may name several owners, separated by ";" as approvers are ("Steve Jobs (scope); Urkel (screens)").
  for (const who of namesIn(responsibleOwner(step))) {
    if (plainName(who) !== "") out.push({ name: plainName(who), role: "owner" });
  }
  if (isFailedVerification(step) || (ownerOnlyWhenBlocked && step.state === "blocked")) return out;
  for (const who of step.approvers) {
    if (step.approved.includes(who) || plainName(who) === "") continue;
    out.push({ name: plainName(who), role: "approve" });
  }
  return out;
}

/**
 * The project a lifecycle sheet is for, `{project, path}`, or null: `<project folder>/lifecycle.csv` beside the folder's
 * front note, or `<name>.lifecycle.csv` beside a one-note project. A folder's shared `projects/lifecycle.csv` is a
 * template, never a project's, as are sheets under `archive/` or a `_` folder.
 */
const isLifecycleSheetPath = (path) => path.endsWith(`/${LIFECYCLE_FILE}`) || path.endsWith(`.${LIFECYCLE_FILE}`);

export function projectOfLifecycle(path, roots = DEFAULT_PROJECT_ROOTS) {
  if (typeof path !== "string" || path.toLowerCase().startsWith("archive/")) return null;
  const slash = path.lastIndexOf("/");
  const folder = slash < 0 ? "" : path.slice(0, slash);
  const name = path.slice(slash + 1);
  if (name === LIFECYCLE_FILE) {
    if (folder === "") return null;
    const place = projectPlace(`${folder}/about.md`, roots);
    return place !== null && place.kind !== "note" ? { project: folder.split("/").pop(), path } : null;
  }
  if (name.endsWith(`.${LIFECYCLE_FILE}`)) {
    const note = `${path.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`;
    const place = projectPlace(note, roots);
    return place !== null && place.kind === "note" ? { project: name.slice(0, -(LIFECYCLE_FILE.length + 1)), path } : null;
  }
  return null;
}

/**
 * `{saved, stale, describe, unknown}` over the object's SQL.
 *
 * @param {any} sql
 * @param {{rows: any, facts: any, inbox: () => any, bots: () => any, areasRoot: () => string | null,
 *   projectsRoot?: () => string | null, enabled?: () => boolean, changed?: (path: string) => void, now?: () => number}} deps
 */
export function lifecycleAsksWatch(sql, { rows, facts, inbox, bots, areasRoot, projectsRoot = () => null, enabled = () => true, pinned = () => false, waitingOn = () => false, holderOf = () => null, dark = null, changed = () => {}, now = Date.now }) {
  for (const statement of [...SCHEMA, ASKS_BY_SHEET]) sql.exec(statement);
  addNoteColumns(sql);
  // `dark` (`{seats, lastCheck, enabled}`) turns on the relay of an ask to a dark seat to its manager (`darkRelay.js`).
  const relay = dark === null ? null : darkRelay(sql, { seats: dark.seats, lastCheck: dark.lastCheck, enabled: () => enabled() && dark.enabled?.() !== false, managerBot: (seat) => inboxOf(seat.actor)?.bot ?? null, inbox, now });
  const pinnedOn = () => enabled() && pinned() === true;
  const waitingOnOn = () => enabled() && waitingOn() === true;
  // The rules a sheet is read under, so turning either flag on or off re-reads every sheet (`stale`). `v3`: a due
  // that names its zone is read in it, so due times stored five hours late are corrected.
  const modeNow = () => `routing-v3:${pinnedOn() ? "pinned" : ""}${waitingOnOn() ? "+waiting" : ""}`;

  const roots = () => {
    const root = projectsRoot();
    return typeof root === "string" && root !== "" ? [...new Set([root, ...DEFAULT_PROJECT_ROOTS])] : DEFAULT_PROJECT_ROOTS;
  };

  /** The mail name of the bot a name reaches, or null for a person, Tex or nobody. */
  function botOf(name) {
    const directory = bots();
    const card = directory?.cardOfMail?.(mailJoinName(name)) ?? directory?.cardOf?.(name) ?? null;
    if (card === null) return null;
    const mail = cardMailName(card);
    return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
  }

  const personOf = (name) => personNamed({ facts, rows, areasRoot }, name);

  /** The note a sheet's project is: its folder's `about.md`, or the one note beside the sheet. */
  const aboutOf = (sheetPath) => (sheetPath.endsWith(`/${LIFECYCLE_FILE}`) ? `${sheetPath.slice(0, -LIFECYCLE_FILE.length)}about.md` : `${sheetPath.slice(0, -(LIFECYCLE_FILE.length + 1))}.md`);

  /** Whose inbox a name reaches: `{bot, via}` (via: the person it is for), or null. */
  function inboxOf(name) {
    const bot = botOf(name);
    if (bot !== null) return { bot, via: null };
    const person = personOf(name);
    if (person === null) return null;
    const delegate = delegateOfPrincipal({ bots: bots(), facts, areasRoot }, person);
    return delegate === null ? null : { bot: delegate, via: plainName(name) };
  }

  /** The person a name is when Tex is their assistant, so a step that waits on them is an ask on them; else null. */
  function ownStepOf(name) {
    const person = botOf(name) === null ? personOf(name) : null;
    return person !== null && texAssists({ bots: bots(), facts, areasRoot }, person) ? person : null;
  }

  /**
   * The bot holding the area a project names (`area:` on its about.md, or on its one note), as its mail name, or null.
   * Read as mail routing reads an area (`mailRoles.cjs` `holderOfArea`): a bot owner, or a person owner's area bot.
   */
  function areaHolderOf(sheetPath) {
    if (typeof sheetPath !== "string") return null;
    const said = propsOf(facts, aboutOf(sheetPath))?.area;
    const root = areasRoot();
    if (typeof said !== "string" || typeof root !== "string" || root === "") return null;
    const area = said.trim().replace(/^\/+|\/+$/g, "").replace(/\/about\.md$/i, "");
    if (area === "") return null;
    const folder = area.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? area : `${root}/${area}`;
    const props = propsOf(facts, `${folder}/about.md`);
    if (props == null || props.area === false) return null;
    const holder = holderOfArea(props);
    return holder === null ? null : botOf(holder);
  }

  /**
   * Who sent a lifecycle ask: the step's first owner with an inbox (as its bot mail name), else the holder of the
   * project's area, else Hermes (the lifecycle runner's operations seat) when its card is here, else null. Never a plain
   * owner name with no inbox: a dead letter or reply addressed to it reaches nobody (Antigravity, CTO ruling, t_52bp,
   * 2026-12-16; the area holder ahead of Hermes, Hermes t_wwg0, 2026-12-16). Never the bot the ask is for, and Workhorse
   * (the runner's own seat) when nothing else reaches (relay-and-dark-seats rule 5, Hermes t_re8e, 2026-12-21).
   */
  function senderOf(step, sheetPath = null, target = null) {
    // Never the bot the ask is for: an ask signed with its addressee's own name arrives as that bot's own message,
    // notifies nobody and dead-letters (relay-and-dark-seats rule 5, Hermes t_re8e, 2026-12-21).
    const other = (bot) => (bot === null || bot === target ? null : bot);
    const owners = namesIn(responsibleOwner(step)).map(plainName).filter((name) => name !== "");
    for (const owner of owners) {
      const reached = inboxOf(owner);
      if (reached !== null && other(reached.bot) !== null) return reached.bot;
    }
    return other(areaHolderOf(sheetPath)) ?? other(botOf("hermes")) ?? other(botOf("workhorse")) ?? null;
  }

  /** When the step started waiting: the previous closed step's `at`, else when this object first saw it open. */
  function sinceOf(steps, step, seen) {
    const before = steps.slice(0, steps.indexOf(step)).filter(closed).pop();
    const at = before ? parseDue(before.at) : null;
    return Number.isFinite(at) && at <= now() ? at : seen;
  }

  /**
   * A sheet's save, handed over by the gateway: its rows kept in step with the open steps it says. `{watched, open,
   * added, dropped, unknown}`; `{watched: false}` for a sheet that is no project's lifecycle.
   */
  function saved({ path, text } = {}) {
    if (!enabled()) return { watched: false, off: true };
    let project = projectOfLifecycle(typeof path === "string" ? path : "", roots());
    if (typeof text !== "string") return { watched: false };
    // A sheet already held that now sits where no project owns it (its project moved to `archive/`): its rows go, as a
    // parked project's do.
    let retired = false;
    if (project === null && typeof path === "string" && isLifecycleSheetPath(path)) {
      const gone = rows.byPath?.(path)?.noteId;
      if (typeof gone === "string" && all(sql.exec("SELECT 1 FROM ws_lifecycle_files WHERE note_id = ?", gone)).length > 0) {
        project = { project: "", path };
        retired = true;
      }
    }
    if (project === null) return { watched: false };
    const row = rows.byPath?.(project.path) ?? null;
    const noteId = typeof row?.noteId === "string" && row.noteId !== "" ? row.noteId : null;
    if (noteId === null) return { watched: false };
    const at = now();
    const projectParked = retired || lifecycleProjectParked(facts, path);
    const steps = projectParked ? [] : lifecycleSteps(text);
    const wanted = new Map();
    const unknown = [];
    const own = [];
    const nobody = (step, name) => {
      const person = ownStepOf(name);
      if (person === null) unknown.push({ step, name });
      else own.push({ step: step.id, person, due: parseDue(step.due) });
    };
    for (const step of currentSteps(steps)) {
      // Its owner's answer is that they can't: the step is the project's holder's to give to somebody else.
      const holder = step.cant ? holderOf(aboutOf(project.path)) : null;
      if (holder !== null && !namesIn(responsibleOwner(step)).some((owner) => (botOf(plainName(owner)) ?? mailJoinName(plainName(owner))) === holder)) {
        wanted.set(`${step.id}\u0000${holder}`, { step, bot: holder, roles: new Set(["cant"]), via: new Set() });
        continue;
      }
      // `waiting_on` (flagged): the step waits on that one bot or person alone, not on its owner or approvers.
      const blockedOn = waitingOnOn() ? plainName(step.waitingOn) : "";
      const externalHold = blockedOn !== "" && !namesIn(responsibleOwner(step)).some((owner) => sameName(blockedOn, owner));
      const away = externalHold ? inboxOf(blockedOn) : null;
      if (externalHold && away === null) nobody(step, blockedOn);
      if (away !== null) {
        const key = `${step.id}\u0000${away.bot}`;
        const was = { step, bot: away.bot, roles: new Set(["waiting"]), via: new Set() };
        if (away.via !== null) was.via.add(away.via);
        wanted.set(key, was);
        continue;
      }
      for (const { name, role } of waitsOn(step, { ownerOnlyWhenBlocked: pinnedOn() })) {
        const reached = inboxOf(name);
        if (reached === null) {
          nobody(step, name);
          continue;
        }
        const key = `${step.id}\u0000${reached.bot}`;
        const was = wanted.get(key) ?? { step, bot: reached.bot, roles: new Set(), via: new Set() };
        was.roles.add(role);
        if (reached.via !== null) was.via.add(reached.via);
        wanted.set(key, was);
      }
    }
    keepOwnSteps(sql, { noteId, steps: own, at });
    const queue = inbox();
    const where = { noteId, note: project.path };
    const kept = new Map(all(sql.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ?", noteId)).map((each) => [`${each.step}\u0000${each.bot}`, each]));
    // The open step survives a recipient change. A closed step leaves no row
    // here, so a later episode cannot inherit a previous episode's age.
    const opened = new Map();
    for (const row of kept.values()) {
      opened.set(row.step, Math.min(opened.get(row.step) ?? Infinity, Number(row.since)));
    }
    let dropped = 0;
    // The obligation log (SUPA-255): a step whose holder changed is reassigned to the new one, a parked project's steps
    // are cleared, and a holder whose part ended (the step moved on, or they approved) fulfilled it.
    const log = obligationLog(sql);
    const stepId = (step, bot) => obligationId("lifecycle", noteId, step, bot);
    for (const [key, each] of kept) {
      if (wanted.has(key)) continue;
      const heir = [...wanted.values()].find((next) => next.step.id === each.step && !kept.has(`${each.step}\u0000${next.bot}`));
      if (projectParked) log.cleared({ id: stepId(each.step, each.bot), at, by: "sheet", outcome: "withdrawn" });
      else if (heir) log.reassigned({ id: stepId(each.step, each.bot), toId: stepId(each.step, heir.bot), toBot: heir.bot, toPosition: null, at, by: "sheet", outcome: "moved" });
      // The step moved on, or this holder's part is done (an approver who approved): fulfilled.
      else log.fulfilled({ id: stepId(each.step, each.bot), at, by: "sheet", outcome: "moved" });
      sql.exec("DELETE FROM ws_lifecycle_asks WHERE note_id = ? AND step = ? AND bot = ?", noteId, each.step, each.bot);
      queue?.dropDoc?.(each.bot, where, `${LIFECYCLE_THREAD}${each.step}`);
      queue?.states?.settle?.(each.bot, where);
      relay?.forget(noteId, each.step, each.bot);
      dropped += 1;
    }
    // A handover can change the recipient without changing the watch's original assignment.
    const failedSteps = new Set(steps.filter(isFailedVerification).map(({ id }) => id));
    if ((projectParked || failedSteps.size > 0) && queue) {
      for (const each of all(sql.exec("SELECT bot, thread_key FROM ws_bot_asks WHERE note_key = ? AND kind = 'doc' AND thread_key LIKE 'lifecycle:%'", noteId))) {
        const step = String(each.thread_key).slice(LIFECYCLE_THREAD.length);
        if (!projectParked && (!failedSteps.has(step) || wanted.has(`${step}\u0000${each.bot}`))) continue;
        queue.dropDoc?.(each.bot, where, each.thread_key);
        queue.states?.settle?.(each.bot, where);
        dropped += 1;
      }
    }
    let added = 0;
    for (const [key, each] of wanted) {
      const held = kept.get(key);
      const due = parseDue(each.step.due);
      const dueAt = Number.isFinite(due) ? due : null;
      const roles = [...each.roles].join(",");
      const via = [...each.via].join(",");
      const thread = `${LIFECYCLE_THREAD}${each.step.id}`;
      // A managed bot may already have read this assignment while blocked. Reissue it when
      // the step becomes actionable, even if the same owner and due date remain in place.
      const newlyActionable = held !== undefined && (
        (held.state !== "active" && each.step.state === "active") ||
        (held.roles !== "waiting" && roles === "waiting") ||
        (held.roles !== "cant" && roles === "cant") ||
        (held.state !== "failed" && isFailedVerification(each.step))
      );
      const resumed = newlyActionable && queue?.states?.managed?.(each.bot);
      const queued = all(sql.exec("SELECT 1 AS hit FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", mailJoinName(each.bot), noteId, thread)).length > 0;
      if (held === undefined || !queued || resumed || (held.due ?? null) !== dueAt) {
        queue?.add?.({ bot: each.bot, noteId, note: project.path, kind: "doc", from: senderOf(each.step, project.path, each.bot), at, ask: true, addressed: "one", thread, threadKey: thread, due: dueAt });
        added += 1;
      }
      // A seat dark over 2 hours: one relay line to its position's manager, once per ask (SUPA-301, `darkRelay.js`).
      relay?.relay({ noteId, note: project.path, step: each.step.id, stepName: each.step.step, bot: each.bot, thread, from: senderOf(each.step, project.path, each.bot) });
      const since = opened.get(each.step.id) ?? sinceOf(steps, each.step, at);
      if (held === undefined) log.opened({ id: stepId(each.step.id, each.bot), kind: "lifecycle", bot: each.bot, noteId, path: project.path, at });
      sql.exec(
        "INSERT INTO ws_lifecycle_asks (note_id, step, bot, path, project, step_name, roles, via, due, since, owner, state, done_when, prompt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(note_id, step, bot) DO UPDATE SET path = excluded.path, project = excluded.project, step_name = excluded.step_name, roles = excluded.roles, via = excluded.via, due = excluded.due, since = excluded.since, owner = excluded.owner, state = excluded.state, done_when = excluded.done_when, prompt = excluded.prompt",
        noteId,
        each.step.id,
        each.bot,
        project.path,
        project.project,
        each.step.step.slice(0, 120),
        roles,
        via,
        dueAt,
        since,
        namesIn(responsibleOwner(each.step)).map(plainName).join(" and ").slice(0, 80),
        each.step.state,
        shortWords(each.step.doneWhen),
        shortWords(each.step.prompt),
      );
    }
    sql.exec("DELETE FROM ws_lifecycle_unknown WHERE note_id = ?", noteId);
    for (const { step, name } of unknown.slice(0, 20)) {
      sql.exec("INSERT OR IGNORE INTO ws_lifecycle_unknown (note_id, step, name, path, step_name) VALUES (?, ?, ?, ?, ?)", noteId, step.id, name.slice(0, 80), project.path, step.step.slice(0, 120));
    }
    sql.exec(
      "INSERT INTO ws_lifecycle_files (note_id, path, etag, at, mode) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, at = excluded.at, mode = excluded.mode",
      noteId,
      project.path,
      typeof row?.etag === "string" ? row.etag : null,
      at,
      retired ? "project-archived" : projectParked ? "project-parked" : modeNow(),
    );
    changed(project.path); // In the same run its open steps are written: the project's row reads them (`projectIndex.js`).
    if (added + dropped + unknown.length > 0) console.log(JSON.stringify({ event: "lifecycle_asks", noteId, open: wanted.size, added, dropped, unknown: unknown.length }));
    return { watched: true, open: wanted.size, added, dropped, unknown: unknown.length };
  }

  /** Retire already-materialized asks as soon as the project's about.md is parked. */
  function pauseIfParked(path, held) {
    if (!lifecycleProjectParked(facts, path)) return false;
    if (held !== undefined && held.mode !== "project-parked") saved({ path, text: "" });
    return true;
  }

  // Whether a sweep has anything to look at (`stale`): set when a sheet's row or a project's about.md changes, when the
  // routing rules change, and on every start of this object; cleared by a sweep that finds nothing waiting. A check-in
  // with nothing flagged then costs nothing (2026-12-16: the sweep read every lifecycle sheet's row on every check-in).
  let sweepDue = true;
  let sweptMode = null;
  const touchesLifecycle = (path) => typeof path === "string" && (path.endsWith("/about.md") || path.endsWith(LIFECYCLE_FILE) || path.endsWith(`.${LIFECYCLE_FILE}`));

  return {
    saved,
    treeChanged({ paths } = {}) {
      if (paths === null || (Array.isArray(paths) && paths.some(touchesLifecycle))) sweepDue = true;
      if (!enabled() || !Array.isArray(paths)) return;
      for (const path of paths) {
        if (!path.endsWith("/about.md")) continue;
        const sheet = `${path.slice(0, -"about.md".length)}${LIFECYCLE_FILE}`;
        const row = rows.byPath?.(sheet);
        if (!row?.noteId) continue;
        const held = all(sql.exec("SELECT mode FROM ws_lifecycle_files WHERE note_id = ?", row.noteId))[0];
        if (held !== undefined) pauseIfParked(sheet, held);
      }
    },
    /**
     * Lifecycle sheets whose newest save this object has not read (never read, the row's etag moved since, or read under
     * the other pinned rules), that
     * `sees` lets the reader open: paths, at most `limit`. A sheet whose row is gone takes its rows with it. Nothing is
     * read unless something flagged a sweep (`sweepDue`) or the routing rules changed since the last clean one.
     */
    stale(sees = () => true, limit = STALE_PER_SWEEP) {
      if (!enabled()) return [];
      const modeAtStart = modeNow();
      if (!sweepDue && sweptMode === modeAtStart) return [];
      let files = [];
      try {
        files = all(sql.exec("SELECT path, note_id, etag FROM ws_rows INDEXED BY ws_rows_sheets WHERE gone = 0 AND kind = 'file' AND lower(substr(path, -13)) = 'lifecycle.csv' AND (path LIKE '%/lifecycle.csv' OR path LIKE '%.lifecycle.csv') ORDER BY path LIMIT 2000"));
      } catch {
        return [];
      }
      const seen = new Map(all(sql.exec("SELECT note_id, etag, mode FROM ws_lifecycle_files")).map((each) => [each.note_id, each]));
      const mode = modeNow();
      // Once a sweep: finding the projects root lists every folder (`facts.jobs`), so once a sheet read every folder
      // once per sheet (2026-12-16: about 110k rows a sweep on @supa).
      const projectRoots = roots();
      const out = [];
      // Waiting for any reader, not only this one: the flag stays set until no sheet waits at all.
      let waiting = 0;
      for (const file of files) {
        const held = typeof file.note_id === "string" ? seen.get(file.note_id) : undefined;
        if (typeof file.note_id !== "string") continue;
        if (projectOfLifecycle(file.path, projectRoots) === null) {
          if (held !== undefined && held.mode !== "project-archived") saved({ path: file.path, text: "" });
          continue;
        }
        if (pauseIfParked(file.path, held)) continue;
        if (held !== undefined && (held.etag ?? null) === (file.etag ?? null) && (held.mode ?? "") === mode) continue;
        waiting += 1;
        if (sees(file.path) && out.length < limit) out.push(file.path);
      }
      if (waiting === 0 && files.length < 2000) {
        sweepDue = false;
        sweptMode = modeAtStart;
      }
      return out;
    },
    /** A check-in's items, each lifecycle row given what its line says: project, step, roles, for whom, since. */
    describe(bot, items) {
      const name = mailJoinName(bot ?? "");
      return items.map((item) => {
        if (item?.kind === "doc" && typeof item.thread === "string" && item.thread.startsWith(RELAY_THREAD)) {
          const [step, ...rest] = item.thread.slice(RELAY_THREAD.length).split(":");
          const dark = rest.join(":");
          const noteId = rows.byPath?.(item.note)?.noteId ?? null;
          const held = noteId === null ? undefined : all(sql.exec("SELECT project, step_name FROM ws_lifecycle_asks WHERE note_id = ? AND step = ? AND bot = ?", noteId, step, dark))[0];
          return { ...item, relay: relayLine({ bot: dark, step, stepName: held?.step_name ?? "", project: held?.project ?? "", thread: `${LIFECYCLE_THREAD}${step}`, note: item.note }) };
        }
        if (item?.kind !== "doc" || typeof item.thread !== "string" || !item.thread.startsWith(LIFECYCLE_THREAD)) return item;
        const noteId = rows.byPath?.(item.note)?.noteId ?? null;
        const step = item.thread.slice(LIFECYCLE_THREAD.length);
        // Its own row, else the one it was handed over from (`botHandover.js`).
        const held = noteId === null ? undefined : all(sql.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ? AND step = ? ORDER BY bot = ? DESC LIMIT 1", noteId, step, name))[0];
        if (held === undefined) return item;
        const roles = String(held.roles).split(",").filter(Boolean);
        const via = String(held.via).split(",").filter(Boolean);
        const lifecycle = { project: held.project, step: held.step, stepName: held.step_name, roles, via, since: Number(held.since) };
        // One its owner can't do is this bot's to give on: nothing holds it up.
        if (!roles.includes("cant") && (held.state === "blocked" || held.state === "failed" || roles.includes("waiting"))) {
          lifecycle.state = held.state;
          lifecycle.owner = held.owner;
          lifecycle.doneWhen = held.done_when;
        }
        if (pinnedOn()) {
          lifecycle.pinned = true;
          lifecycle.unblock = unblockNote({ step: held.step, stepName: held.step_name, owner: held.owner, state: held.state, doneWhen: held.done_when, prompt: held.prompt }, roles, via);
        }
        return { ...item, lifecycle };
      });
    },
    /**
     * The steps pinned for `bot` in one note, for a won't-reply close to refuse: `[{project, step, stepName, roles}]`,
     * [] when the flag is off or none waits there.
     */
    pinnedIn(bot, noteId) {
      if (!pinnedOn() || typeof noteId !== "string" || noteId === "") return [];
      const name = mailJoinName(bot ?? "");
      if (name === "") return [];
      const path = rows.byNoteId?.(noteId)?.path;
      if (typeof path === "string" && lifecycleProjectParked(facts, path)) return [];
      const queued = new Set(all(sql.exec("SELECT thread_key FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND kind = 'doc' AND thread_key LIKE 'lifecycle:%'", name, noteId)).map((row) => String(row.thread_key).slice(LIFECYCLE_THREAD.length)));
      return all(sql.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ? AND bot = ? ORDER BY step", noteId, name))
        .filter((held) => queued.has(held.step))
        .map((held) => ({ project: held.project, step: held.step, stepName: held.step_name, roles: String(held.roles).split(",").filter(Boolean) }));
    },
    /**
     * Names open steps wait on that reach no inbox, in sheets `sees` lets the reader open: `[{path, step, stepName, name}]`.
     * Checked again on every read (SUPA-201 QA, 2026-12-09): a row is written only when its sheet is saved, so one kept
     * from before `;` split owners (#549), or a name that has since been given a card, would otherwise warn wrongly until
     * the next save. A stored name is split as a cell is, and only the parts that still reach nobody are answered.
     */
    /**
     * Of `names` (owner cells, `;` lists allowed), the plain names that reach no inbox: no bot card and no person with a
     * delegate bot. The write-time owner check (`projects/lifecycleOwners.js`) refuses a step owned only by these.
     */
    unreached(names = []) {
      const found = [];
      for (const cell of Array.isArray(names) ? names.slice(0, 60) : []) {
        for (const name of namesIn(cell).map(plainName)) {
          if (name === "" || found.some((had) => sameName(had, name)) || inboxOf(name) !== null || ownStepOf(name) !== null) continue;
          found.push(name);
        }
      }
      return found;
    },
    unknown(sees = () => true) {
      if (!enabled()) return [];
      const found = [];
      for (const each of all(sql.exec("SELECT * FROM ws_lifecycle_unknown ORDER BY path, step LIMIT 200"))) {
        if (rows.byNoteId?.(each.note_id)?.path !== each.path || !sees(each.path) || lifecycleProjectParked(facts, each.path)) continue;
        for (const name of namesIn(each.name)) {
          if (inboxOf(name) !== null || ownStepOf(name) !== null) continue;
          if (found.some((had) => had.path === each.path && had.step === each.step && had.name === name)) continue;
          found.push({ path: each.path, step: each.step, stepName: each.step_name, name });
        }
      }
      return found;
    },
  };
}

/** The words orient and the Status line use for a name with no inbox. */
export const noInboxWords = (name) => `Step waits on ${name}, who has no inbox`;
