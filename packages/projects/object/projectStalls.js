/**
 * The project stall alert (projects/agent-mail-v2, change 10, approved by Seyi 2026-12-05 7:10 PM ET): a project with
 * no update before its next dated step alerts its owner, then that owner's principal's dead-letter owner. In areas
 * Sayo owns the alert goes to his delegate or Billy, never to Sayo except decisions: generally, a person is never sent
 * an alert, only their delegate bot, else their dead-letter owner (`principals.js`).
 *
 * Read on the workspace object's one alarm, as routines are (`areaRoutines.js`):
 *
 *   - **Which projects.** `<projects>/<name>/about.md`, one level down, whose `status:` is not resting (done, paused,
 *     backlog…; `projectTimeline.js` `isResting`).
 *   - **Stalled.** Its next dated step (`## Timeline` csv, `due` in ET) after its last update has passed. An update is
 *     any save of the note: the newest of a save seen here, the row's own time and its `updated:` front matter.
 *   - **Alert.** Once per project and step: the owner's bot, or for a person owner their delegate bot, gets an inbox
 *     item on the project note and a webhook wake (`tell`), from `context`. An hour on with still no update, the
 *     dead-letter owner of that owner's principal gets the same, once. A save of the note clears both items.
 *   - **Launch.** A step due before this watch first ran never alerts, as today's open asks are tagged legacy.
 *   - **Off.** While Projects is off here (`appsOff.js`) nothing is read or sent; who holds a project is still answered.
 *     Turned back on, a step that fell due before then never alerts, as at launch; one already alerted is
 *     alerted again, and escalates an hour after that.
 *   - **Privacy.** Nothing crosses principals: the escalation goes only to the owner's own principal's dead-letter
 *     owner, and each recipient is told only where its principal may already open the note (`sees`).
 *
 * What it keeps: paths, times and mail names. Never a note's words.
 */

import botFolders from "../../shared/src/botFolders.cjs";
import { PROJECT_META, PROJECT_SAVES } from "./lifecycleAskSchema.js";
import { PROJECT_ZONE, isResting, ownerWords, parseDue, projectSteps, stalledStep } from "../rules/projectTimeline.js";
import { actingHolder, assigneeOf, holderOf, isFinished, isPutOff, lookAgainLater, ownedProjects, partIn } from "../rules/ownedProjects.js";
import { roomNow } from "../rules/projectRoom.js";
import { askLater } from "./askLater.js";
import { projectsOff } from "./projectsOff.js";
import { projectRowsCheck } from "./projectRowsCheck.js";
import areaBots from "../../shared/src/areaBots.cjs";

const { cardMailName } = botFolders;
const { mailJoinName } = areaBots;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_project_stalls (path TEXT NOT NULL, due INTEGER NOT NULL, note_id TEXT, owner_bot TEXT, alerted_at INTEGER, dead_bot TEXT, dead_at INTEGER, cleared_at INTEGER, PRIMARY KEY (path, due))",
  PROJECT_SAVES,
  PROJECT_META,
];
/** Of no sheet, where nothing reads them. */
const NO_STEPS = Object.freeze({ nextDue: () => undefined, firstOpen: () => undefined });

/** After the owner's alert, how long a project may stay stalled before its principal's dead-letter owner is told. */
export const STALL_ESCALATE_MS = 60 * 60 * 1000;
/** Read again at least this often, as the routine list is: a safety net for a save this object never saw. */
const RESCAN_MS = 6 * 60 * 60 * 1000;
/** Projects read in one pass at most. */
const MAX_PROJECTS = 300;
/** Stall rows kept this long after their step: older ones are history nobody reads here. */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * How long a check-in's list uses the chain of owners it read. Reading it takes the whole org chart and every share, about
 * 90,000 rows on a large workspace (2026-12-26), and every bot checks in. A change of seat is asked about this much later.
 */
export const CHAIN_MS = 5 * 60 * 1000;
/** The sender an alert is from. */
export const STALL_FROM = "context";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `{noted, treeChanged, drain, wake, run, stalls}` over the object's SQL.
 *
 * @param {any} db
 * @param {{rows: any, noteText: (noteId: string) => string | null, facts: any, people: any, bots: () => any, inbox: () => any, sees: (handle: string, path: string) => boolean | null,
 *   tell: (message: object) => void, projectsRoot: () => string | null, raisedNow?: () => (noteId: string | undefined, holder: string) => {to: string, ask: string} | null, arm?: () => void,
 *   steps?: () => {nextDue: (sheet: string) => any, firstOpen: (sheet: string) => any},
 *   shared?: (bot: string, sees: (path: string) => boolean, roomFor: (bots: string[]) => any[], at: number) => any[],
 *   defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function projectStallWatch(db, { rows, steps = () => NO_STEPS, noteText, facts, people, bots, inbox, sees, tell, projectsRoot, ladderNow = () => () => [], seats = () => [], raisedNow = () => () => null, shared = () => [], arm = () => {}, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) db.exec(statement);
  const meta0 = all(db.exec("SELECT v FROM ws_project_meta WHERE k = 'since'"))[0]?.v ?? null;
  // Steps due before this watch first ran are history, as today's open asks are legacy: they never alert, so launch
  // wakes nobody for what was late before it.
  if (meta0 === null) db.exec("INSERT INTO ws_project_meta (k, v) VALUES ('since', ?)", String(now()));
  const since = Number(meta0 ?? all(db.exec("SELECT v FROM ws_project_meta WHERE k = 'since'"))[0]?.v ?? 0);
  const apps = db.switches({ now });
  const meta = (key) => all(db.exec("SELECT v FROM ws_project_meta WHERE k = ?", key))[0]?.v ?? null;
  const setMeta = (key, value) => db.exec("INSERT INTO ws_project_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, String(value));
  const later = askLater(db, "stall");
  const pending = new Set();
  let scheduled = false;
  let chain = { at: -Infinity, ladder: null, seats: null };
  /** Who a project goes up to, and the chart's seats, read when first asked for and kept `CHAIN_MS`. */
  const chainAt = (at) => (at >= chain.at && at - chain.at < CHAIN_MS ? chain : (chain = { at, ladder: null, seats: null }));
  const ladderAt = (at) => (props, path) => (chainAt(at).ladder ??= ladderNow())(props, path);

  /** `<projects>/<name>/about.md` → true. */
  function isProjectAbout(path, root) {
    if (typeof path !== "string" || typeof root !== "string" || root === "" || !path.startsWith(`${root}/`)) return false;
    const rest = path.slice(root.length + 1).split("/");
    return rest.length === 2 && rest[1] === "about.md" && rest[0] !== "backlog";
  }

  /**
   * The owned-project list also counts projects under projects/backlog/ (Linus, 2026-12-17, SUPA-250: tex-old-picture-replies
   * sat "in progress" in the backlog and never showed as owned work). Stall alerts keep skipping the backlog.
   */
  function isOwnedProjectAbout(path, root) {
    if (isProjectAbout(path, root)) return true;
    if (typeof path !== "string" || typeof root !== "string" || root === "" || !path.startsWith(root + "/")) return false;
    const rest = path.slice(root.length + 1).split("/");
    if (rest[0] !== "backlog" || rest.at(-1) !== "about.md") return false;
    return (rest.length === 3 || rest.length === 4) && rest.slice(1, -1).every((part) => part !== "" && !part.startsWith("_"));
  }

  const textOf = (noteId) => (noteId ? noteText(noteId) : null);
  const propsAt = (path) => {
    try {
      const found = facts.props({ paths: [path] }, () => true).props?.[0];
      if (!found || found.sealed) return null;
      return JSON.parse(found.props ?? "null")?.properties ?? {};
    } catch {
      return null;
    }
  };
  /** `propsAt` for many notes, asked at once (at most `MAX_PROJECTS`): a Map by path, or null where the ask failed and each is asked by itself. */
  const propsTogether = (paths) => {
    try {
      const found = new Map();
      for (const each of facts.props({ paths }, () => true).props ?? []) {
        if (!each.sealed) found.set(each.path, JSON.parse(each.props ?? "null")?.properties ?? {});
      }
      return found;
    } catch {
      return null;
    }
  };
  /** The mail name of the bot `name` is, or null. */
  function botMail(name) {
    const directory = bots();
    const card = directory?.cardOfMail?.(name) ?? directory?.cardOf?.(name) ?? null;
    if (card === null) return null;
    const mail = cardMailName(card);
    return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
  }

  /** Whether `bot`'s principal may already open `path`: nobody is told of a note their person cannot read. */
  function mayRead(bot, path) {
    const principal = people.behind(bot);
    return principal !== null && sees(principal, path) === true;
  }

  /**
   * Who is alerted first, and whose principal the escalation stays inside: `{bot, principal}`, either null. A bot owner
   * is its own first recipient; a person owner is reached through their delegate bot, never directly.
   */
  function ownerRoute(ownerSaid) {
    const words = ownerWords(ownerSaid);
    if (words === null) return { bot: null, principal: null };
    if (words.startsWith("@")) {
      const principal = people.behind(words);
      return { bot: principal === null ? null : people.botOf(principal), principal };
    }
    const bot = botMail(words);
    return { bot, principal: bot === null ? null : people.behind(bot) };
  }

  /** The newest update of a project note: a save seen here, its row's time, or its `updated:` words. */
  function updatedAt(row, props) {
    const saved = Number(all(db.exec("SELECT at FROM ws_project_saves WHERE note_id = ?", row.noteId ?? ""))[0]?.at ?? 0);
    const said = parseDue(typeof props?.updated === "string" ? props.updated : "", PROJECT_ZONE) ?? 0;
    return Math.max(saved, Number(row.uploaded ?? 0), Number(row.at ?? 0), said);
  }

  /**
   * The soonest due open lifecycle step of the project whose front note is `aboutPath`: `{due, step}` or null. Read from
   * the steps the lifecycle watch keeps for the bots they wait on (`lifecycleAsks.js`), which only holds current steps.
   */
  function lifecycleDue(aboutPath) {
    try {
      const sheet = `${aboutPath.slice(0, aboutPath.lastIndexOf("/"))}/lifecycle.csv`;
      const row = steps().nextDue(sheet);
      return row && Number.isFinite(Number(row.due)) ? { due: Number(row.due), step: typeof row.step_name === "string" ? row.step_name : null } : null;
    } catch {
      // No lifecycle watch in this object yet: no lifecycle dues.
      return null;
    }
  }

  /** The open lifecycle step of the project whose front note is `aboutPath`, with its owner: `{name, owner}` or null. */
  function openStep(aboutPath) {
    try {
      const sheet = `${aboutPath.slice(0, aboutPath.lastIndexOf("/"))}/lifecycle.csv`;
      const row = steps().firstOpen(sheet);
      return row ? { name: String(row.step_name), owner: String(row.owner ?? "") } : null;
    } catch {
      return null;
    }
  }

  const checkRows = projectRowsCheck({ facts, textOf, updatedAt, lifecycleDue });

  /** The project notes a check-in lists, at most `MAX_PROJECTS`. */
  const listedNow = (root) => rows.filesUnder(`${root}/`).filter((row) => isOwnedProjectAbout(row.path, root)).slice(0, MAX_PROJECTS);

  /**
   * The unfinished projects, from the projects table (`projectRows.js`, SUPA-474), no note opened, for a check-in's list,
   * the stall alerts and the limits on one nobody moves:
   * `{projects, propsAt, nextOf, updatedAt}`, or null when the table can't answer for certain and the notes are read
   * instead. A row's front matter is as written, so what reads a note's reads it the same. A sub-project is not listed,
   * as it never was, and a step of a sheet the reader may not see is not in its row. With `mine`, a row it turns down is
   * not read (`projectRows.js`).
   */
  function fromTable(root, sees, isListed = isOwnedProjectAbout, mine = null) {
    let found;
    try {
      found = facts.projectRows?.({ open: true, page: (path) => isListed(path, root), mine }, sees) ?? null;
    } catch {
      return null;
    }
    if (found === null) return null;
    const byPath = new Map(found.filter((row) => isListed(row.path, root)).slice(0, MAX_PROJECTS).map((row) => [row.path, row]));
    return {
      projects: [...byPath.values()].map((row) => ({ path: row.path, noteId: row.note })),
      propsAt: (path) => byPath.get(path) ?? null,
      nextOf: ({ path }) => (byPath.get(path).step_due === null ? null : { due: byPath.get(path).step_due, step: byPath.get(path).next_step }),
      updatedAt: ({ path }) => byPath.get(path).updated_at,
    };
  }

  /** One alert, as an inbox item on the project note and a wake. */
  function alert(bot, row, area, at) {
    inbox()?.add?.({ bot, noteId: row.noteId, note: row.path, kind: "mail", area, from: STALL_FROM, at, ask: true, addressed: "one" });
    tell({ bot, area: area ?? "", note: row.path, from: STALL_FROM });
    console.log(JSON.stringify({ event: "project_stall_alert", bot, noteId: row.noteId ?? null }));
  }

  /** Every project read, alerted and escalated as due; answers the next time anything here falls due. */
  function scan(at) {
    // With every bot paused nobody can do a step, so none is late.
    if (!apps.isOn("projects") || !apps.isOn("bots")) return null;
    const back = Math.max(since, apps.onSince("projects"), apps.onSince("bots"));
    // full-scan-ok: stall rows are dropped a month after their step, so there are few.
    const alerted = new Set(all(db.exec("SELECT path FROM ws_project_stalls WHERE cleared_at IS NULL AND dead_at IS NULL")).map((each) => each.path));
    const root = projectsRoot();
    setMeta("scanned", at);
    setMeta("stale", "0");
    if (root === null || typeof rows?.filesUnder !== "function") return null;
    let next = null;
    const soonest = (time) => {
      if (Number.isFinite(time) && time > at && (next === null || time < next)) next = time;
    };
    // Which projects and their front matter come from the projects table; only one still going is opened, for its steps.
    const table = fromTable(root, () => true, isProjectAbout);
    const projects = (table?.projects ?? listedNow(root)).filter((row) => isProjectAbout(row.path, root));
    const readProps = table?.propsAt ?? propsAt;
    const lastUpdate = table?.updatedAt ?? updatedAt;
    for (const row of projects) {
      const props = readProps(row.path);
      if (props === null || isResting(props.status) || isFinished(props.status)) continue;
      const text = textOf(row.noteId);
      if (text === null) continue;
      const steps = projectSteps(text);
      if (steps.length === 0) continue;
      const updated = Math.max(lastUpdate(row, props), alerted.has(row.path) ? since : back);
      const step = stalledStep(steps, updated, at);
      if (step === null) {
        for (const each of steps) if (each.due > updated) soonest(each.due);
        continue;
      }
      const area = typeof props.area === "string" && props.area.trim() !== "" ? props.area.trim() : null;
      const kept = all(db.exec("SELECT * FROM ws_project_stalls WHERE path = ? AND due = ?", row.path, step.due))[0] ?? null;
      const route = ownerRoute(props.owner);
      if (kept === null) {
        const bot = route.bot !== null && mayRead(route.bot, row.path) ? route.bot : null;
        db.exec("INSERT INTO ws_project_stalls (path, due, note_id, owner_bot, alerted_at) VALUES (?, ?, ?, ?, ?)", row.path, step.due, row.noteId, bot, at);
        if (bot !== null) alert(bot, row, area, at);
        soonest(at + STALL_ESCALATE_MS);
        continue;
      }
      if (kept.cleared_at !== null || kept.dead_at !== null) continue;
      // An hour its bot could answer in: one told just before Bots went off has it again.
      const escalateAt = Math.max(Number(kept.alerted_at), apps.onSince("bots")) + STALL_ESCALATE_MS;
      if (escalateAt > at) {
        soonest(escalateAt);
        continue;
      }
      const dead = route.principal === null ? null : people.standInOf(route.principal);
      const told = dead !== null && dead !== kept.owner_bot && mayRead(dead, row.path) ? dead : null;
      db.exec("UPDATE ws_project_stalls SET dead_bot = ?, dead_at = ? WHERE path = ? AND due = ?", told, at, row.path, step.due);
      if (told !== null) alert(told, row, area, at);
    }
    db.exec("DELETE FROM ws_project_stalls WHERE due < ?", at - KEPT_MS);
    if (next !== null) setMeta("next", next);
    else db.exec("DELETE FROM ws_project_meta WHERE k = 'next'");
    return next;
  }

  /** A project note was saved: its open alerts are answered, and the list is read again. */
  function saved(noteId, at) {
    const row = rows.byNoteId?.(noteId);
    const root = projectsRoot();
    if (!isProjectAbout(row?.path, root)) return false;
    db.exec("INSERT INTO ws_project_saves (note_id, at) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET at = MAX(at, excluded.at)", noteId, at);
    for (const open of all(db.exec("SELECT * FROM ws_project_stalls WHERE note_id = ? AND cleared_at IS NULL", noteId))) {
      db.exec("UPDATE ws_project_stalls SET cleared_at = ? WHERE path = ? AND due = ?", at, open.path, open.due);
      for (const bot of [open.owner_bot, open.dead_bot]) if (typeof bot === "string" && bot !== "") inbox()?.clear?.(bot, { noteId, note: row.path }, at);
    }
    return true;
  }

  function drain() {
    scheduled = false;
    const ids = [...pending];
    pending.clear();
    let any = false;
    for (const noteId of ids) {
      try {
        if (saved(noteId, now())) any = true;
      } catch {
        // A stall's clock never fails a save; the six-hourly read catches up.
      }
    }
    if (any) {
      setMeta("stale", "1");
      arm();
    }
  }

  return {
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      pending.add(match[1]);
      if (!scheduled) {
        scheduled = true;
        defer(drain);
      }
    },
    /** A move or rename under the projects folder: read the list again at the next alarm. */
    treeChanged(change) {
      const root = projectsRoot();
      const paths = Array.isArray(change?.paths) ? change.paths : null;
      if (root === null) return;
      if (paths !== null && !paths.some((path) => typeof path === "string" && path.startsWith(`${root}/`))) return;
      setMeta("stale", "1");
    },
    /** When the alarm should next run for stalls, or null when Projects is off or there is no projects folder. */
    wake() {
      if (!apps.isOn("projects") || !apps.isOn("bots") || projectsRoot() === null) return null;
      if (meta("stale") === "1") return now();
      const rescan = Number(meta("scanned") ?? 0) + RESCAN_MS;
      const next = meta("next");
      return next === null ? rescan : Math.min(Number(next), rescan);
    },
    drain,
    /** Projects is off: an alert still waiting with a bot is taken back, and sent again by `askAgain`. */
    letGo() {
      // full-scan-ok: stall rows are dropped a month after their step, so there are few.
      for (const open of all(db.exec("SELECT path, note_id FROM ws_project_stalls WHERE cleared_at IS NULL AND note_id IS NOT NULL"))) {
        const at = { noteId: open.note_id, note: open.path };
        for (const { bot } of all(db.exec("SELECT bot FROM ws_bot_asks WHERE note_key = ? AND thread_key = '' AND kind = 'mail' AND sender = ?", open.note_id, STALL_FROM))) {
          if (inbox()?.takeBack?.(bot, at, STALL_FROM).closed > 0) later.add(open.note_id);
        }
      }
    },
    /** On again: whoever had the alert last gets it back, with its hour to answer, unless the project moved meanwhile. */
    askAgain() {
      for (const noteId of later.take()) {
        // full-scan-ok: as in `letGo`, and only for an alert taken back, once as Projects comes on.
        const open = all(db.exec("SELECT path, due, owner_bot, dead_bot FROM ws_project_stalls WHERE note_id = ? AND cleared_at IS NULL ORDER BY alerted_at DESC LIMIT 1", noteId))[0];
        const path = rows.byNoteId?.(noteId)?.path;
        const bot = open?.dead_bot ?? open?.owner_bot;
        if (typeof path !== "string" || typeof bot !== "string") continue;
        if (!mayRead(bot, path)) {
          // Who may open it can't be told yet: kept for the next start. An hour on it goes up as ever.
          const principal = people.behind(bot);
          if (principal !== null && sees(principal, path) === null) later.add(noteId);
          continue;
        }
        const area = propsAt(path)?.area;
        db.exec("UPDATE ws_project_stalls SET alerted_at = ? WHERE path = ? AND due = ?", now(), open.path, open.due);
        alert(bot, { noteId, path }, typeof area === "string" && area.trim() !== "" ? area.trim() : null, now());
      }
    },
    /** Projects was turned on or off here: nothing else may be due, so the alarm is set again from `wake`. */
    switched() {
      projectsOff(db, { now }).switched(apps.isOn("projects"));
      arm();
    },
    /**
     * The unfinished projects `bot` (its mail name) owns or builds, in notes `sees` lets the reader open, for its
     * check-in (`ownedProjects.js`): `[{path, status, priority, role, due, step}]`.
     */
    owned(bot, sees, at = now()) {
      const root = projectsRoot();
      if (root === null || typeof rows?.filesUnder !== "function") return [];
      const mail = mailJoinName(bot);
      if (mail === "") return [];
      const raised = raisedNow();
      const who = {
        // A name is the bot when its card's mail name is the bot's, or, with no card, when the name folds to it.
        isBot: (name) => (botMail(name) ?? mailJoinName(name)) === mail,
        raisedFor: (noteId, name) => raised(noteId, botMail(name) ?? mailJoinName(name)),
        isKnown: (name) => botMail(name) !== null,
        ladder: ladderAt(at),
      };
      // Only this bot's own rows are read whole: it owns, builds or holds a few of them, and every bot checks in.
      // The first look at a row says enough for whose it is, and for how much room each bot has.
      const looked = new Map();
      const table = fromTable(root, sees, isOwnedProjectAbout, (row) => {
        if (!sees(row.path)) return false;
        looked.set(row.path, row);
        return partIn(row, { path: row.path, noteId: row.note }, mail, who) !== null;
      });
      const listed = table === null ? listedNow(root) : table.projects;
      const readProps = table?.propsAt ?? propsAt;
      /** How much room each bot has, or each of `only`: every project counts, not only this bot's. */
      const roomFor = (only = null) => {
        const paths = table === null ? listed.map((row) => row.path).filter(sees) : [];
        const together = table === null ? propsTogether(paths) : null;
        for (const { path } of table === null ? [] : listed) looked.set(path, readProps(path));
        const projects = table !== null ? [...looked.values()] : paths.map((path) => (together === null ? readProps(path) : together.get(path) ?? null));
        const directory = bots();
        return roomNow({ projects, seats: (chainAt(at).seats ??= seats()), mailOf: botMail, cardOf: (name) => directory?.cardOfMail?.(name) ?? directory?.cardOf?.(name) ?? null, only });
      };
      const owned = ownedProjects(
        {
          projects: () => listed,
          propsAt: readProps,
          more: table === null ? readProps : propsAt,
          ...(table === null ? {} : { nextOf: table.nextOf }),
          textOf,
          ...who,
          openStep,
          roomFor: () => roomFor(),
          updatedAt: table?.updatedAt ?? updatedAt,
          lifecycleDue,
        },
        mail,
        sees,
        at,
      );
      // Counts only: how many projects were read whole, from where, and how many are this bot's, for the check-in's own health.
      console.log(JSON.stringify({ event: "owned_projects", bot: mail, root, from: table === null ? "notes" : "table", projects: listed.length, owned: owned.length }));
      // The projects table set beside the notes themselves, now and then (`projectRowsCheck.js`, SUPA-474).
      checkRows(() => listedNow(root), (most) => propsTogether(most.map((row) => row.path)), at);
      // What waits on an overloaded bot, for this one to hand to a free one (`shareWork.js`).
      return [...owned, ...shared(mail, sees, roomFor, at)];
    },
    /** The bot that holds the project at `path` now, by its mail name, or null: a person's, a finished one's, or nobody's. */
    heldBy(path) {
      const props = propsAt(path);
      const name = props === null || isFinished(props.status) ? null : assigneeOf(props) ?? actingHolder(props, (each) => botMail(each) !== null);
      return name === null ? null : botMail(name);
    },
    /**
     * Every project that is somebody's turn, whoever that is, for the limits on one nobody moves (`projectLimits.js`):
     * `[{noteId, path, holder, triage, waiting}]`. `holder` is a bot's mail name, else the name folded; `waiting` one
     * nobody has started. A finished, put-off or not-yet-to-be-looked-at project is not listed.
     */
    held(at = now()) {
      const root = projectsRoot();
      if (root === null || typeof rows?.filesUnder !== "function") return [];
      const table = fromTable(root, () => true);
      const listed = table === null ? listedNow(root) : table.projects;
      const together = table === null ? propsTogether(listed.map((row) => row.path)) : null;
      const readProps = table?.propsAt ?? (together === null ? propsAt : (path) => together.get(path) ?? null);
      const how = { isKnown: (name) => botMail(name) !== null, ladder: ladderNow() };
      const found = [];
      for (const { path, noteId } of listed) {
        const props = readProps(path);
        if (!noteId || props === null || isPutOff(props.status) || lookAgainLater(props, at)) continue;
        const holder = holderOf(props, path, how);
        if (holder !== null) found.push({ noteId, path, holder: botMail(holder.name) ?? mailJoinName(holder.name), triage: holder.triage, waiting: isResting(props.status) });
      }
      return found;
    },
    /** When anything in the project's folder was last saved: somebody is on it, though its `about.md` stands as it was. */
    touchedAt(aboutPath) {
      const files = rows?.filesUnder?.(aboutPath.slice(0, aboutPath.lastIndexOf("/") + 1)) ?? [];
      return files.reduce((last, row) => Math.max(last, Number(row.at ?? 0)), 0);
    },
    /**
     * The one holder of the project a note (a lifecycle sheet) sits in, as `bot` reads it: `{assignee, holds}`, or null
     * when the project has no `assignee:` line (`ownedProjects.js` One holder). The nearest `about.md` up the tree, below
     * the projects root, is the project.
     */
    holder(bot, path) {
      const root = projectsRoot();
      if (root === null || typeof path !== "string" || !path.startsWith(`${root}/`)) return null;
      const mail = mailJoinName(bot);
      if (mail === "") return null;
      const parts = path.slice(root.length + 1).split("/").slice(0, -1);
      for (let depth = parts.length; depth > 0; depth--) {
        const props = propsAt(`${root}/${parts.slice(0, depth).join("/")}/about.md`);
        if (props === null) continue;
        const assignee = assigneeOf(props);
        if (assignee === null) return null;
        return { assignee, holds: (botMail(assignee) ?? mailJoinName(assignee)) === mail };
      }
      return null;
    },
    /** Read the projects now: alerts and escalations due are sent. */
    run(at = now()) {
      return scan(at);
    },
    /** What is kept, for tests and the staff page: `[{path, due, ownerBot, alertedAt, deadBot, deadAt, clearedAt}]`. */
    stalls() {
      return all(db.exec("SELECT * FROM ws_project_stalls ORDER BY due")).map((row) => ({
        path: row.path,
        due: Number(row.due),
        ownerBot: row.owner_bot ?? null,
        alertedAt: row.alerted_at ?? null,
        deadBot: row.dead_bot ?? null,
        deadAt: row.dead_at ?? null,
        clearedAt: row.cleared_at ?? null,
      }));
    },
  };
}
