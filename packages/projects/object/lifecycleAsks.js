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
 *     handle, `name:` or `aka:`) reaches their inbox and any delegate bot (`people.botOf`, `apps/mcp/src/apps/objectPeople.js`), "for" them. A name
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
 * the gateway's `apps/unreadSheets.js`). Nothing is kept of a sheet but paths, step ids and names, the step's name, its due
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
 * **Can't** (SUPA-493): a step whose state is `can't` reads as blocked, and is on the bot holding the project, as role
 * `cant`, to give on, until its state is another. With no such bot, or when that is its owner, it stays with its owner.
 *
 * **Parked steps** (Steve Jobs, t_hjjd, 2026-12-09): a step whose state is `parked` is on hold on purpose, its reason in
 * the `link` column. It asks nobody, so it never pins, and it holds the steps after it: while it is the first open step,
 * nothing in the sheet is open (`currentSteps`). Its row goes when the sheet is saved parked, and the steps come back
 * when it is set to anything else. A parked step is not closed: it does not count toward done.
 */

import { isNotePath } from "../../shared/src/fileKinds.cjs";
import { askOf, stepRouting } from "./stepRouting.js";
import { keepRequests, lastRequests, saidOf, stepsAnswered } from "./stepsAnswered.js";
import { sheetsRead } from "./sheetsRead.js";
import { stepsKept } from "./stepsKept.js";
import { stepsNow } from "./stepsNow.js";
import areaBots from "../../shared/src/areaBots.cjs";
import { plainName, sameName } from "../../shared/src/plainWords.cjs";
import { currentSteps, isFailedVerification, isLifecycleSheetPath, LIFECYCLE_FILE, lifecycleSteps, namesIn, projectOfLifecycle, RELAY_THREAD, relayLine, unblockNote, waitsOn } from "../rules/lifecycleSteps.js";
import { DEFAULT_PROJECT_ROOTS } from "../rules/projectPlace.js";
import { keepOwnSteps, LIFECYCLE_THREAD, STEP_REQUESTS, stepInteraction } from "./ownSteps.js";

const { mailJoinName } = areaBots;

// How a sheet reads, which the rest of this folder takes from here.
export { LIFECYCLE_THREAD, currentSteps, isFailedVerification, LIFECYCLE_FILE, lifecycleSteps, plainName, projectOfLifecycle, unblockNote, waitsOn };

/** A folder project's own about.md controls delivery of its lifecycle asks. */
export function lifecycleProjectParked(props, path) {
  if (!path.endsWith(`/${LIFECYCLE_FILE}`)) return false;
  const about = `${path.slice(0, -LIFECYCLE_FILE.length)}about.md`;
  const status = props(about)?.status;
  return typeof status === "string" && /^(parked|deferred)$/i.test(status.trim());
}

/** Sheets one sweep hands over at most. */
export const STALE_PER_SWEEP = 10;
import { ASKS_BY_SHEET, SCHEMA, addNoteColumns } from "./lifecycleAskSchema.js";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/**
 * `{saved, stale, describe, unknown}` over the object's SQL.
 *
 * @param {any} db
 * @param {{rows: any, props: (path: string) => any, people: any, returned?: () => boolean, inbox: () => any, bots: () => any, areasRoot: () => string | null,
 *   projectsRoot?: () => string | null, enabled?: () => boolean, changed?: (path: string) => void, now?: () => number}} deps
 */
export function lifecycleAsksWatch(db, { rows, props: propsAt, people, returned = () => false, inbox, bots, areasRoot, projectsRoot = () => null, enabled = () => true, pinned = () => false, waitingOn = () => false, holderOf = () => null, dark = null, sheets = null, fromRows = () => false, changed = () => {}, now = Date.now }) {
  for (const statement of [...SCHEMA, ASKS_BY_SHEET, STEP_REQUESTS]) db.exec(statement);
  addNoteColumns(db);
  // `dark` (`{seats, lastCheck, enabled}`) turns on the relay of an ask to a dark seat to its manager (`darkRelay.js`).
  const relay = dark === null ? null : db.relay({ thread: RELAY_THREAD, seats: dark.seats, lastCheck: dark.lastCheck, enabled: () => enabled() && dark.enabled?.() !== false, managerBot: (seat) => inboxOf(seat.actor)?.bot ?? null, inbox, now });
  const routing = stepRouting({ props: propsAt, people, bots, areasRoot, holderOf, pinnedOn: () => pinnedOn(), waitingOnOn: () => waitingOnOn() });
  const { inboxOf, senderOf, sinceOf } = routing;
  const pinnedOn = () => enabled() && pinned() === true;
  const waitingOnOn = () => enabled() && waitingOn() === true;
  // Whether a sheet's rows answer in place of this app's tables, and what it kept for itself beside them does.
  const on = () => sheets !== null && enabled() && fromRows() === true;
  const read = sheetsRead({ db, on });
  // Backfill human step requests and typed runner tasks from open sheets.
  const modeNow = () => `routing-v6:${pinnedOn() ? "pinned" : ""}${waitingOnOn() ? "+waiting" : ""}`;

  const roots = () => {
    const root = projectsRoot();
    return typeof root === "string" && root !== "" ? [...new Set([root, ...DEFAULT_PROJECT_ROOTS])] : DEFAULT_PROJECT_ROOTS;
  };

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
      if (typeof gone === "string" && read.of(gone) !== undefined) {
        project = { project: "", path };
        retired = true;
      }
    }
    if (project === null) return { watched: false };
    const row = rows.byPath?.(project.path) ?? null;
    const noteId = typeof row?.noteId === "string" && row.noteId !== "" ? row.noteId : null;
    if (noteId === null) return { watched: false };
    const at = now();
    const projectParked = retired || lifecycleProjectParked(propsAt, path);
    // From its rows where they answer, so a save asks whoever they are then read to ask.
    const fromIndex = projectParked || !on() ? null : stepsHere.stepsOf(noteId, project.path);
    const steps = projectParked ? [] : fromIndex ?? routing.stepsOf(path, text.includes("assignee") && text.includes("depends_on"), (builder, position) => lifecycleSteps(text, builder, position));
    const { wanted, unknown, own } = routing.routed(project.path, steps);
    keepOwnSteps(db, { noteId, steps: own, at });
    keepRequests(db, noteId, own.map(({ step, person, role }) => ({ thread: `${LIFECYCLE_THREAD}${step.id}`, person, topic: step.step.slice(0, 120), expects: stepInteraction(step, role, person).expects })));
    const queue = inbox();
    const where = { noteId, note: project.path };
    const kept = new Map(answered.last(noteId).map((each) => [`${each.step}\u0000${each.bot}`, each]));
    // The open step survives a recipient change. A closed step leaves no row
    // here, so a later episode cannot inherit a previous episode's age.
    const opened = new Map();
    for (const row of kept.values()) {
      opened.set(row.step, Math.min(opened.get(row.step) ?? Infinity, Number(row.since)));
    }
    let dropped = 0;
    // The obligation log (SUPA-255): a step whose holder changed is reassigned to the new one, a parked project's steps
    // are cleared, and a holder whose part ended (the step moved on, or they approved) fulfilled it.
    const log = db.askLog();
    const stepId = (step, bot) => db.askId("lifecycle", noteId, step, bot);
    for (const [key, each] of kept) {
      if (wanted.has(key)) continue;
      const heir = [...wanted.values()].find((next) => next.step.id === each.step && !kept.has(`${each.step}\u0000${next.bot}`));
      if (projectParked) log.cleared({ id: stepId(each.step, each.bot), at, by: "sheet", outcome: "withdrawn" });
      else if (heir) log.reassigned({ id: stepId(each.step, each.bot), toId: stepId(each.step, heir.bot), toBot: heir.bot, toPosition: null, at, by: "sheet", outcome: "moved" });
      // The step moved on, or this holder's part is done (an approver who approved): fulfilled.
      else log.fulfilled({ id: stepId(each.step, each.bot), at, by: "sheet", outcome: "moved" });
      db.exec("DELETE FROM ws_lifecycle_asks WHERE note_id = ? AND step = ? AND bot = ?", noteId, each.step, each.bot);
      queue?.dropDoc?.(each.bot, where, `${LIFECYCLE_THREAD}${each.step}`);
      queue?.states?.settle?.(each.bot, where);
      relay?.forget(noteId, each.step, each.bot);
      dropped += 1;
    }
    // A handover can change the recipient without changing the watch's original assignment, so a step nobody is asked
    // any more, or this bot no more, leaves every queue it is in, or the bot it was handed to would keep it, and its start with it.
    // Open too: one whose name reaches no inbox now, which only the bot it was handed to can still answer.
    const open = new Set([...wanted.values(), ...unknown].map(({ step }) => step.id));
    const failedSteps = new Set(steps.filter(isFailedVerification).map(({ id }) => id));
    if (queue) {
      for (const each of all(db.exec("SELECT bot, thread_key, handed_from FROM ws_bot_asks WHERE note_key = ? AND kind = 'doc' AND thread_key LIKE 'lifecycle:%'", noteId))) {
        const step = String(each.thread_key).slice(LIFECYCLE_THREAD.length);
        if (wanted.has(`${step}\u0000${each.bot}`) || (open.has(step) && each.handed_from !== null && !failedSteps.has(step))) continue;
        queue.dropDoc?.(each.bot, where, each.thread_key);
        queue.states?.settle?.(each.bot, where);
        dropped += 1;
      }
    }
    let added = 0;
    const asks = [];
    for (const [key, each] of wanted) {
      const held = kept.get(key);
      const ask = askOf(each);
      const { roles, due: dueAt } = ask;
      const thread = `${LIFECYCLE_THREAD}${each.step.id}`;
      // A managed bot may already have read this assignment while blocked. Reissue it when
      // the step becomes actionable, even if the same owner and due date remain in place.
      const newlyActionable = held !== undefined && (
        (each.step.assignee && held.state !== each.step.state && ["ready", "pending", "failed", "blocked"].includes(each.step.state)) ||
        (held.state !== "active" && each.step.state === "active") ||
        (held.roles !== "waiting" && roles === "waiting") ||
        (held.roles !== "cant" && roles === "cant") ||
        (held.state !== "failed" && isFailedVerification(each.step))
      );
      const resumed = newlyActionable && queue?.states?.managed?.(each.bot);
      const queued = all(db.exec("SELECT 1 AS hit FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", mailJoinName(each.bot), noteId, thread)).length > 0;
      if (held === undefined || !queued || resumed || (held.due ?? null) !== dueAt) {
        queue?.add?.({ bot: each.bot, noteId, note: project.path, kind: "doc", from: senderOf(each.step, project.path, each.bot), at, ask: true, addressed: "one", thread, threadKey: thread, due: dueAt });
        added += 1;
      }
      // A seat dark over 2 hours: one relay line to its position's manager, once per ask (SUPA-301, `darkRelay.js`).
      relay?.relay({ noteId, note: project.path, step: each.step.id, stepName: each.step.step, bot: each.bot, thread, from: senderOf(each.step, project.path, each.bot) });
      const since = opened.get(each.step.id) ?? sinceOf(steps, each.step, at);
      if (held === undefined) log.opened({ id: stepId(each.step.id, each.bot), kind: "lifecycle", bot: each.bot, noteId, path: project.path, at });
      asks.push({ ...ask, since });
      db.exec(
        "INSERT INTO ws_lifecycle_asks (note_id, step, bot, path, project, step_name, roles, via, due, since, owner, state, done_when, prompt, step_assigned, expects) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(note_id, step, bot) DO UPDATE SET path = excluded.path, project = excluded.project, step_name = excluded.step_name, roles = excluded.roles, via = excluded.via, due = excluded.due, since = excluded.since, owner = excluded.owner, state = excluded.state, done_when = excluded.done_when, prompt = excluded.prompt, step_assigned = excluded.step_assigned, expects = excluded.expects",
        noteId,
        ask.step, ask.bot, project.path, project.project, ask.step_name, roles, ask.via, dueAt, since,
        ask.owner, ask.state, ask.done_when, ask.prompt, ask.step_assigned, ask.expects,
      );
    }
    db.exec("DELETE FROM ws_lifecycle_unknown WHERE note_id = ?", noteId);
    for (const { step, name } of unknown.slice(0, 20)) {
      db.exec("INSERT OR IGNORE INTO ws_lifecycle_unknown (note_id, step, name, path, step_name) VALUES (?, ?, ?, ?, ?)", noteId, step.id, name.slice(0, 80), project.path, step.step.slice(0, 120));
    }
    read.kept(noteId, {
      path: project.path,
      etag: typeof row?.etag === "string" ? row.etag : null,
      mode: retired ? "project-archived" : projectParked ? "project-parked" : modeNow(),
      at,
    });
    remember(noteId, asks);
    behind.delete(noteId);
    stepsHere.changed(noteId);
    check.kept(noteId, project.path, projectParked);
    changed(project.path); // In the same run its open steps are written: the project's row reads them (`projectIndex.js`).
    if (added + dropped + unknown.length > 0) console.log(JSON.stringify({ event: "lifecycle_asks", noteId, open: wanted.size, added, dropped, unknown: unknown.length }));
    return { watched: true, open: wanted.size, added, dropped, unknown: unknown.length };
  }

  /** Retire already-materialized asks as soon as the project's about.md is parked. */
  function pauseIfParked(path, held) {
    if (!lifecycleProjectParked(propsAt, path)) return false;
    if (held !== undefined && held.mode !== "project-parked") saved({ path, text: "" });
    return true;
  }

  /** What a save asked, `asks` or as the table has it, kept for the next one (`stepsAnswered.js` `last`). */
  function remember(noteId, asks = all(db.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ?", noteId))) {
    db.lastAsked().keep(noteId, LIFECYCLE_THREAD, asks.map((ask) => ({ thread: `${LIFECYCLE_THREAD}${ask.step}`, bot: ask.bot, since: Number(ask.since), said: saidOf(ask) })));
  }

  // Every lifecycle sheet, archived ones too.
  const files = () => all(db.exec("SELECT path, note_id, etag FROM ws_rows INDEXED BY ws_rows_sheets WHERE gone = 0 AND kind = 'file' AND lower(substr(path, -13)) = 'lifecycle.csv' AND (path LIKE '%/lifecycle.csv' OR path LIKE '%.lifecycle.csv') ORDER BY path LIMIT 2000"));
  // Sheets whose steps reach others than were asked (a person's delegate changed): handed over again by the next sweep.
  const behind = new Set();
  // Sheets whose project's own note changed, which the next sweep compares: a project taken up again may be asked for by nobody.
  const taken = new Set();
  const moved = (noteId) => {
    behind.add(noteId);
    sweepDue = true;
  };
  const stepsHere = stepsNow({ db, rows, sheets, routing, files, roots,
    asked: (noteId) => answered.last(noteId),
    moved,
    parked: (path) => lifecycleProjectParked(propsAt, path), rules: modeNow, now });
  const answered = stepsAnswered({ db, rows, steps: stepsHere, on, behind: read.behind, read: read.of });

  // Beside these tables, the same answers from the sheet's rows in the row index, counted where they differ.
  const check = stepsKept({ db, rows, steps: sheets === null ? null : stepsHere, carry: (noteId) => {
    remember(noteId);
    // The step's name as its save kept it, else as far as the table's words tell it.
    const named = lastRequests(db, noteId);
    keepRequests(db, noteId, all(db.exec("SELECT thread, person, topic, expects FROM ws_step_requests WHERE note_id = ?", noteId)).map((each) => ({ ...each, topic: named.find((had) => had.thread === each.thread && had.person === each.person)?.topic ?? String(each.topic).split(" — ")[0].slice(0, 120) })));
    read.carry(noteId);
  }, moved: (noteId) => {
    if (on()) moved(noteId);
  }, resting: () => {
    const under = roots();
    return (path) => projectOfLifecycle(path, under) === null || lifecycleProjectParked(propsAt, path);
  }, rules: modeNow, enabled, now });

  // Whether a sweep has anything to look at (`stale`): set when a sheet's row or a project's about.md changes, when the
  // routing rules change, and on every start of this object; cleared by a sweep that finds nothing waiting. A check-in
  // with nothing flagged then costs nothing (2026-12-16: the sweep read every lifecycle sheet's row on every check-in).
  let sweepDue = true;
  let sweptMode = null;
  const touchesLifecycle = (path) => typeof path === "string" && (path.endsWith("/about.md") || path.endsWith(LIFECYCLE_FILE) || path.endsWith(`.${LIFECYCLE_FILE}`));

  return {
    saved,
    checkSome: check.some,
    /** The soonest due open step of the sheet at a path, and the one that has waited longest. */
    nextDue: answered.nextDue,
    firstOpen: answered.firstOpen,
    /** What a step asks a person, or null. */
    request: answered.request,
    /** A note was saved that may be a whole project, `x.md`: its sheet, `x.lifecycle.csv`, is read for what it says now. */
    noteSaved(path) {
      const noteId = on() && isNotePath(path) ? rows.byPath?.(`${path.slice(0, -"md".length)}${LIFECYCLE_FILE}`)?.noteId : null;
      if (!noteId) return;
      stepsHere.changed(noteId);
      taken.add(noteId);
      sweepDue = true;
    },
    treeChanged({ paths } = {}) {
      if (paths === null || (Array.isArray(paths) && paths.some(touchesLifecycle))) sweepDue = true;
      if (Array.isArray(paths)) stepsHere.moved();
      else stepsHere.allChanged();
      if (!enabled() || !Array.isArray(paths)) return;
      for (const path of paths) {
        const about = path.endsWith("/about.md");
        if (!about && !touchesLifecycle(path)) continue;
        const sheet = about ? `${path.slice(0, -"about.md".length)}${LIFECYCLE_FILE}` : path;
        const row = rows.byPath?.(sheet);
        if (!row?.noteId) continue;
        stepsHere.changed(row.noteId);
        if (!about) continue;
        if (on()) taken.add(row.noteId);
        const held = read.of(row.noteId);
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
      // A gateway without Projects lets a bot's queue drop or close these rows like any other, so every sheet is read again.
      if (returned()) read.again();
      for (const noteId of taken) stepsHere.asks(noteId);
      taken.clear();
      let sheetsHere = [];
      try {
        sheetsHere = files();
      } catch {
        return [];
      }
      const seen = read.all();
      const mode = modeNow();
      // Once a sweep: finding the projects root lists every folder (`facts.jobs`), so once a sheet read every folder
      // once per sheet (2026-12-16: about 110k rows a sweep on @supa).
      const projectRoots = roots();
      const out = [];
      // Waiting for any reader, not only this one: the flag stays set until no sheet waits at all.
      let waiting = 0;
      for (const file of sheetsHere) {
        const held = typeof file.note_id === "string" ? seen.get(file.note_id) : undefined;
        if (typeof file.note_id !== "string") continue;
        if (projectOfLifecycle(file.path, projectRoots) === null) {
          if (held !== undefined && held.mode !== "project-archived") saved({ path: file.path, text: "" });
          continue;
        }
        if (pauseIfParked(file.path, held)) continue;
        if (held !== undefined && (held.etag ?? null) === (file.etag ?? null) && (held.mode ?? "") === mode && !behind.has(file.note_id)) continue;
        waiting += 1;
        if (sees(file.path) && out.length < limit) out.push(file.path);
      }
      if (waiting === 0 && sheetsHere.length < 2000) {
        sweepDue = false;
        sweptMode = modeAtStart;
      }
      return out;
    },
    /**
     * The bots with a step in their queue that waits on them now, or only `only`: an active one, or one they are the
     * `waiting_on` of. Read from sheets kept as they are now, so an old copy never wakes anybody.
     */
    waiting(only = null) {
      return answered.waiting(only);
    },
    /** A check-in's items, each lifecycle row given what its line says: project, step, roles, for whom, since. */
    describe(bot, items) {
      const name = mailJoinName(bot ?? "");
      const read = new Map(); // Each sheet once, however many of its steps are listed.
      const asksOf = (noteId) => read.get(noteId) ?? read.set(noteId, answered.of(noteId)).get(noteId);
      return items.map((item) => {
        if (item?.kind === "doc" && typeof item.thread === "string" && item.thread.startsWith(RELAY_THREAD)) {
          const [step, ...rest] = item.thread.slice(RELAY_THREAD.length).split(":");
          const dark = rest.join(":");
          const noteId = rows.byPath?.(item.note)?.noteId ?? null;
          const held = noteId === null ? undefined : asksOf(noteId).find((ask) => ask.step === step && ask.bot === dark);
          return { ...item, relay: relayLine({ bot: dark, step, stepName: held?.step_name ?? "", project: held?.project ?? "", thread: `${LIFECYCLE_THREAD}${step}`, note: item.note }) };
        }
        if (item?.kind !== "doc" || typeof item.thread !== "string" || !item.thread.startsWith(LIFECYCLE_THREAD)) return item;
        const noteId = rows.byPath?.(item.note)?.noteId ?? null;
        const step = item.thread.slice(LIFECYCLE_THREAD.length);
        // Its own row, else the one it was handed over from (`botHandover.js`).
        const asks = noteId === null ? [] : asksOf(noteId).filter((ask) => ask.step === step);
        const held = asks.find((ask) => ask.bot === name) ?? asks[0];
        if (held === undefined) return item;
        const roles = String(held.roles).split(",").filter(Boolean);
        const via = String(held.via).split(",").filter(Boolean);
        const lifecycle = { project: held.project, step: held.step, stepName: held.step_name, roles, via, since: Number(held.since ?? item.at) };
        // A handover can show a row addressed to someone else. Preserve its ordinary holder check.
        if (held.step_assigned === 1 && held.bot === name) lifecycle.stepAssigned = true;
        if (!roles.includes("cant") && (held.state === "blocked" || held.state === "failed" || roles.includes("waiting"))) {
          lifecycle.state = held.state;
          lifecycle.owner = held.owner;
          lifecycle.doneWhen = held.done_when;
        }
        if (pinnedOn()) {
          lifecycle.pinned = true;
          lifecycle.unblock = unblockNote({ step: held.step, stepName: held.step_name, owner: held.owner, state: held.state, doneWhen: held.done_when, prompt: held.prompt }, roles, via);
        }
        return { ...item, lifecycle, ...(held.expects ? { expects: held.expects } : {}) };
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
      if (typeof path === "string" && lifecycleProjectParked(propsAt, path)) return [];
      const queued = new Set(all(db.exec("SELECT thread_key FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND kind = 'doc' AND thread_key LIKE 'lifecycle:%'", name, noteId)).map((row) => String(row.thread_key).slice(LIFECYCLE_THREAD.length)));
      return answered.of(noteId)
        .filter((held) => held.bot === name && queued.has(held.step))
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
     * delegate bot. The write-time owner check (`packages/projects/rules/inbox.js`) refuses a step owned only by these.
     */
    unreached(names = []) {
      const found = [];
      for (const cell of Array.isArray(names) ? names.slice(0, 60) : []) {
        for (const name of namesIn(cell).map(plainName)) {
          if (name === "" || found.some((had) => sameName(had, name)) || inboxOf(name) !== null || people.named(name) !== null) continue;
          found.push(name);
        }
      }
      return found;
    },
    unknown(sees = () => true) {
      if (!enabled()) return [];
      const found = [];
      for (const each of answered.unreached()) {
        if (rows.byNoteId?.(each.note_id)?.path !== each.path || !sees(each.path) || lifecycleProjectParked(propsAt, each.path)) continue;
        for (const name of namesIn(each.name)) {
          if (inboxOf(name) !== null || people.named(name) !== null) continue;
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
