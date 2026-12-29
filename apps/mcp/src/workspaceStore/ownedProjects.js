/**
 * The projects a bot owns or builds that are not finished, for its check-in (Seyi, 2026-12-09 8:21 AM ET, t_pqsp: "I
 * feel like I already asked for this but literally its not getting done"). Owned work shows in every mail check, even
 * one with no mail, so a bot never loses a project because nobody wrote to it.
 *
 *   - **Which projects.** `<projects>/<name>/about.md`, one level down, as the stall watch reads them
 *     (`projectStalls.js`), whose `owner:` or `builder:` names the bot (its name or its mail name; a list or several
 *     names split on commas, `and`, `with`, and words in brackets such as "co-owner Bug Basher" count too).
 *   - **Not finished.** Any status outside the Done group (`lists/statuses.js` `KNOWN_WORDS.done`: done, finished,
 *     shipped, cancelled, archived…), so a paused or backlog project still shows, marked so. No status shows as none.
 *   - **Next due.** The earliest of the `due:` front matter line, the first dated timeline step after the project's
 *     last update (`projectSteps.js` `nextStepAfter`), and its soonest due open lifecycle step (`lifecycle.csv`, as
 *     the lifecycle watch keeps it), each read in Eastern Time; overdue when it has passed.
 *   - **One holder.** A project's `assignee:` line names the one bot or person who holds it now (Dev2, 2026-12-17: "every
 *     project should have 1 person its currently assigned to"). The assignee sees it as theirs to act on, even when it
 *     neither owns nor builds it; an owner or builder who isn't the assignee sees it waiting on the assignee, who keeps
 *     it until it is finished (Seyi, 2026-12-27; `projectHandoff.js`).
 *   - **Never without a holder** (SUPA-473; Seyi, 2026-12-25: "every single project should have an assignee on the hook
 *     for moving it forward"). A project being worked on with no `assignee:` line is held by the first bot its
 *     `builder:` names, else the first its `owner:` names (`actingHolder`). One put off, or with no status, is not.
 *   - **With nobody to hold it, its lowest owner does** (Seyi, 2026-12-25: "if something doesnt have an assignee, we
 *     tell the owner to assign it based on the lifecycle steps, if it doesnt have an owner, it goes in the inbox of the
 *     area owner, if no area , to org owner"). Any other project that is neither finished nor put off, the backlog's
 *     included, is held by the first bot of its ladder (`projectLadder.js`), asked to assign it (`triageAsk`) and shown
 *     which bots have room (`projectRoom.js`).
 *   - **Not for long without moving.** One that stood still goes up to its owner, its area's, or the org lead
 *     (`projectLimits.js`), whoever holds it: a bot, the owner asked to assign it, or a name that is no bot here.
 *   - **What is asked.** The `ask:` line says what the holder is to do next; only the holder is shown it.
 *   - **Look again.** A backlog project whose page says `look_again: YYYY-MM-DD` is marked `later` until that day
 *     starts in Eastern Time, so the work list shows it without offering it for review (`orient/workList.js`). A
 *     missing, unreadable or past date changes nothing.
 *   - **Privacy.** Only notes the reader may already open (`sees`); paths, statuses, priorities, the next step's name
 *     and times, plus explicit blocker fields for blocked or failed projects. A blocker uses the project's own
 *     due field, since a timeline or lifecycle deadline may belong to another step.
 */

import { KNOWN_WORDS, foldStatus } from "../lists/statuses.js";
import { shortWords } from "./lifecycleAsks.js";
import { PROJECT_ZONE, isResting, nextStepAfter, parseDue, projectSteps } from "./projectSteps.js";

/** What a project somebody else holds waits for: its end, or its coming back from a person who answered or a manager. */
export const HELD_UNTIL = "the assignee finishes it or gives it back";
/** Projects one check-in lists at most. */
export const MAX_OWNED = 40;

const DONE = new Set(KNOWN_WORDS.done);
/** An `assignee:` that says there is none. */
const NOBODY = /^(unassigned|nobody|none|tbd)$/i;

/** Whether a project's status says it is finished: a Done word, or a status that starts with one ("done Dec 8"). */
export function isFinished(status) {
  const folded = foldStatus(typeof status === "string" ? status : Array.isArray(status) ? status.join(" ") : "");
  if (folded === "") return false;
  if (DONE.has(folded)) return true;
  const first = folded.split(/[\s,;:(-]+/)[0];
  return DONE.has(first);
}

/** Every name a project's `owner:` or `builder:` value holds: `"Steve Jobs (co-owner Bug Basher)"` → both. */
export function namesIn(value) {
  const text = Array.isArray(value) ? value.filter((each) => typeof each === "string").join(", ") : typeof value === "string" ? value : "";
  return text
    .replace(/[()[\]]/g, ",")
    .split(/,|;|\/|\band\b|\bwith\b|\bco-owner\b|\bco-builder\b/i)
    .map((each) => each.replace(/^\s*@?/, "").trim())
    .filter((each) => each !== "");
}

/** The one name a project's `assignee:` line holds, or null: the first, when someone wrote several. */
export function assigneeOf(props) {
  const name = namesIn(props?.assignee)[0] ?? null;
  return name === null || NOBODY.test(name) ? null : name;
}

/** Whether a status says a person or bot put the project off, or it is over: nobody is asked to assign it. */
export function isPutOff(status) {
  const words = said(status);
  return isFinished(words) || (isResting(words) && !/^backlog\b/i.test(words)) || /^idea\b/i.test(words);
}

/** What the lowest owner of a project with no holder is asked. `step` is its open lifecycle step, `{name, owner}`, or null. */
export function triageAsk(step) {
  const next = step === null ? "its first lifecycle step" : `its open lifecycle step, ${shortWords(step.name, 60)}${step.owner ? ` (${shortWords(step.owner, 60)})` : ""}`;
  return `Nobody holds this project, and you are its nearest owner. In its about.md set assignee to the one bot that will carry it from start to finish, not one for each step, ask to what it does first (${next}), and status to in progress. Name yourself if that is you. room lists who may take more: a bot holds at most 4 projects. If it can't start yet, keep status: backlog, name yourself and say in ask what it waits on, with no date.`;
}

/** Who holds a project with no `assignee:` line while it is being worked on: its first builder that is a bot, else its first such owner. */
export function actingHolder(props, isKnown) {
  const status = said(props?.status);
  if (status === "" || isResting(status) || /^to[ -]?do\b/i.test(status) || isFinished(status)) return null;
  return [...namesIn(props.builder), ...namesIn(props.owner)].find((name) => isKnown(name)) ?? null;
}

const said = (value) => (Array.isArray(value) ? value.join(", ") : typeof value === "string" ? value : value === null || value === undefined ? "" : String(value)).trim();

/**
 * Whose turn a project is by its own front matter, before anyone moves it up (`projectLimits.js`): `{name, triage}`,
 * `triage` when it is the lowest owner's to assign, or null when it is nobody's.
 */
export function holderOf(props, path, { isKnown, ladder }) {
  const name = assigneeOf(props) ?? actingHolder(props, isKnown);
  if (name !== null) return { name, triage: false };
  const owner = isPutOff(props?.status) ? null : ladder(props, path)[0] ?? null;
  return owner === null ? null : { name: owner, triage: true };
}

/** Whether a backlog project's page puts its next look after today, Eastern Time: `look_again: 2026-12-29`. */
export function lookAgainLater(props, now) {
  if (foldStatus(said(props.status)).split(/[\s,;:(-]+/)[0] !== "backlog") return false;
  const day = said(props.look_again);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const read = new Date(`${day}T00:00:00Z`);
  // "2026-02-30" reads as March 2: not a date anyone wrote.
  if (Number.isNaN(read.getTime()) || !read.toISOString().startsWith(day)) return false;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: PROJECT_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  return day > today;
}

/** The next dated step of a project: its page's Timeline's after `updated`, or its lifecycle sheet's soonest open one (`open`) when that is sooner. */
function soonestStep(text, updated, open) {
  const next = text === null ? null : nextStepAfter(projectSteps(text), updated);
  return open !== null && (next === null || open.due < next.due) ? open : next;
}

/**
 * What a project is to `bot`, or null when it neither owns, builds nor holds it: `{owns, builds, holder, raised, assignee, holds}`.
 * Reads `status`, `assignee`, `owner`, `builder` and `area` alone, which every row of the projects table keeps, so a
 * check-in asks it of a row before reading the rest (`projectRows.js` `mine`).
 */
export function partIn(props, { path, noteId }, bot, { isBot, isKnown = () => false, raisedFor = () => null, ladder = () => [] }) {
  if (props === null || isFinished(props.status)) return null;
  const owns = namesIn(props.owner).some((name) => isBot(name, bot));
  const builds = namesIn(props.builder).some((name) => isBot(name, bot));
  const holder = holderOf(props, path, { isKnown, ladder });
  // One nobody moved is held by the next one up until its note is saved (`projectLimits.js`).
  const raised = holder === null ? null : raisedFor(noteId, holder.name);
  const assignee = raised?.to ?? holder?.name ?? null;
  const holds = assignee !== null && isBot(assignee, bot);
  return owns || builds || holds ? { owns, builds, holder, raised, assignee, holds } : null;
}

/**
 * @param {{projects: () => Array<{path: string, noteId?: string, at?: number}>, propsAt: (path: string) => any,
 *   textOf: (noteId: string | undefined) => string | null, isBot: (name: string, bot: string) => boolean,
 *   isKnown?: (name: string) => boolean, raisedFor?: (noteId: string | undefined, holder: string) => {to: string, ask: string} | null,
 *   ladder?: (props: any, path: string) => string[], openStep?: (path: string) => {name: string, owner: string} | null, roomFor?: () => any[],
 *   updatedAt: (row: any, props: any) => number, lifecycleDue?: (path: string) => {due: number, step: string | null} | null,
 *   nextOf?: (row: any, props: any) => {due: number, step: string | null} | null, more?: (path: string) => any}} deps
 *   `nextOf`: a project's next dated step, else worked out from its page (`textOf`) and its lifecycle sheet (`lifecycleDue`);
 *   `more`: all of a note's front matter, where `propsAt` answers only what the projects table keeps
 * @param {string} bot the bot's mail name
 * @param {(path: string) => boolean} sees this reader's clearance
 * @returns {Array<{path: string, status: string, priority: string | null, role: string, due: number | null, step: string | null, blocker?: {owner: string, doneWhen: string, due: number | null}}>}
 */
export function ownedProjects({ projects, propsAt, textOf, isBot, isKnown = () => false, raisedFor = () => null, ladder = () => [], openStep = () => null, roomFor = () => [], updatedAt, lifecycleDue = () => null, nextOf = null, more = propsAt }, bot, sees, now = Date.now()) {
  nextOf ??= (row, props) => soonestStep(textOf(row.noteId), updatedAt(row, props), lifecycleDue(row.path));
  const found = [];
  let room = null;
  for (const row of projects()) {
    if (!sees(row.path)) continue;
    const props = propsAt(row.path);
    const part = partIn(props, row, bot, { isBot, isKnown, raisedFor, ladder });
    if (part === null) continue;
    const { owns, builds, holder, raised, assignee, holds } = part;
    const role = owns && builds ? "owner and builder" : owns ? "owner" : builds ? "builder" : "assignee";
    const projectDue = parseDue(said(props.due), PROJECT_ZONE);
    let due = projectDue;
    let step = null;
    const next = nextOf(row, props);
    if (next !== null && (due === null || next.due < due)) {
      due = next.due;
      step = next.step || null;
    }
    const priority = said(props.priority);
    const status = said(props.status);
    const item = { path: row.path, status, priority: priority === "" ? null : priority, role, due, step };
    // Since when it has stood as it is: how long a project waiting on somebody has waited (`workWake.js`, SUPA-459).
    const since = updatedAt(row, props);
    if (since > 0) item.since = since;
    if (lookAgainLater(props, now)) item.later = true;
    if (assignee !== null) Object.assign(item, { assignee: shortWords(assignee, 80), holds });
    const ask = shortWords(raised?.ask ?? said(props.ask), 300);
    if (holds && holder.triage) Object.assign(item, { unassigned: true, ask: triageAsk(openStep(row.path)), room: (room ??= roomFor()) });
    else if (holds && ask) {
      item.ask = ask;
      if (!raised?.ask && typeof props.expects === "string") item.expects = shortWords(props.expects, 20);
    }
    if (assignee !== null && !holds) {
      // Someone else holds it, and keeps it until it is finished.
      item.state = "blocked";
      item.blocker = { owner: shortWords(assignee, 80), doneWhen: HELD_UNTIL, due: projectDue };
    } else if (/^(blocked|failed)\b/i.test(status)) {
      item.blocker = {
        owner: shortWords(said(props.owner), 80),
        doneWhen: shortWords(said(more(row.path)?.done_when)),
        due: projectDue,
      };
    }
    found.push(item);
  }
  // What it holds first, so a long list never cuts off work that is its to do. Then soonest due first, then the ones with no date, each by priority (P0 first) and path.
  const rank = (item) => (item.priority !== null && /^p\d$/i.test(item.priority) ? Number(item.priority.slice(1)) : 9);
  found.sort((a, b) => Number(b.holds === true) - Number(a.holds === true) || (a.due ?? Infinity) - (b.due ?? Infinity) || rank(a) - rank(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return found.slice(0, MAX_OWNED);
}
