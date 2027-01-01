/**
 * The open steps a sheet asks for, worked out from its rows in the row index (SUPA-542): whoever each is on, and the names
 * that reach no inbox (`lifecycleAsks.js`).
 *
 * What a sheet said is remembered by its version, in memory, so asking again reads no row of it. It
 * says who had which inbox when the sheet was read; a save, a move or a change of its project reads it again.
 */

import { projectOfLifecycle, stepsOfRows } from "../rules/lifecycleSteps.js";
import { LIFECYCLE_THREAD, stepInteraction } from "./ownSteps.js";
import { askOf } from "./stepRouting.js";

/** Sheets read at once, the first time every sheet's names are asked for. */
const AT_ONCE = 25;
/** The projects folder is looked for this often at most: finding it lists every folder. */
const ROOTS_MS = 60_000;
/** Names kept of a sheet, and letters of a name and a step's name. */
const UNREACHED = 20;
const text = (value) => (typeof value === "string" ? value.toWellFormed() : value ?? null);
const byStep = (a, b) => (a.step < b.step ? -1 : a.step > b.step ? 1 : a.bot < b.bot ? -1 : a.bot > b.bot ? 1 : 0);

/**
 * `sheets` reads sheets from the row index, or is null where nothing keeps one. `files` lists every lifecycle sheet.
 * `rules()` names the rules a sheet is read under now, `roots()` the projects folders, `parked(path)` whether its project is on hold.
 *
 * `asked(noteId)` is whom its last save asked; `moved(noteId)` is told where that is no longer who they reach.
 * @param {{db: any, rows: any, sheets: ((noteIds: string[]) => Map<string, {etag: string, rows: any[]}>) | null, routing: any,
 *   files: () => {note_id: string, path: string}[], asked: (noteId: string) => {bot: string, step: string}[], moved: (noteId: string) => void, roots: () => string[], parked: (path: string) => boolean, rules: () => string, now: () => number}} deps
 */
export function stepsNow({ db, rows, sheets, routing, files, asked, moved, roots, parked, rules, now }) {
  /** The steps of the sheet at `path` from its rows, or null where they can't answer for its newest save. */
  function stepsOf(noteId, path, found = sheets([noteId])) {
    const kept = found.get(noteId);
    if (kept === undefined || kept.etag !== rows.byPath?.(path)?.etag) return null;
    const has = kept.rows[0]?.values ?? {};
    const graph = Object.hasOwn(has, "assignee") && Object.hasOwn(has, "depends_on");
    return routing.stepsOf(path, graph, (builder, position) => stepsOfRows(kept.rows, builder, position));
  }

  /** `{asks, unknown, own}` of the same, or null. `rests`: it asks nobody. */
  function read(noteId, path, rests, found) {
    const told = stepsOf(noteId, path, found);
    if (told === null) return null;
    const steps = rests ? [] : told;
    const { wanted, unknown, own } = routing.routed(path, steps);
    return { unknown: unknown.slice(0, UNREACHED), own, asks: [...wanted.values()].map(askOf) };
  }

  /** The same asks, each with when its step began waiting, which its last save kept (`workspaceStore/lastAsked.js`). */
  function begun(noteId, asks) {
    if (asks.length === 0) return [];
    const starts = new Map();
    for (const { thread, since } of db.lastAsked().of(noteId, LIFECYCLE_THREAD)) starts.set(thread, Math.min(starts.get(thread) ?? since, since));
    return asks.map((ask) => ({ ...ask, since: starts.get(`${LIFECYCLE_THREAD}${ask.step}`) ?? null }));
  }

  const held = new Map();
  let folders = { at: -Infinity, list: [] };
  function placeOf(path) {
    if (now() - folders.at >= ROOTS_MS) folders = { at: now(), list: roots() };
    return projectOfLifecycle(path, folders.list);
  }

  /** What the sheet `noteId` says now, `{asks, unknown, requests}`, or null where its rows can't answer. */
  function said(noteId, found) {
    const row = rows.byNoteId?.(noteId);
    if (sheets === null || typeof row?.path !== "string") return null;
    const version = JSON.stringify([row.path, row.etag ?? null, rules()]);
    const had = held.get(noteId);
    if (had?.version === version) return had;
    const project = placeOf(row.path);
    const latest = read(noteId, row.path, project === null || parked(row.path), found);
    if (latest === null) return null;
    // The queues hold who was asked at its last save. Where that is not who its steps reach now (a person's delegate
    // changed, a finished project was taken up again), whom that save asked stays asked until it is handed over again,
    // which asks and lets go (`lifecycleAsks.js`). What it says besides is told as it is now.
    const last = asked(noteId);
    const same = last.length === latest.asks.length && last.every(({ step, bot }) => latest.asks.some((ask) => ask.bot === bot && ask.step === step));
    if (!same) moved(noteId);
    const of = { note_id: noteId, path: row.path, project: project?.project ?? "" };
    const kept = {
      version,
      path: row.path,
      asks: !same ? null : latest.asks.map((ask) => ({ ...of, ...Object.fromEntries(Object.entries(ask).map(([name, value]) => [name, text(value)])) })).sort(byStep),
      words: new Map(latest.asks.map(({ step, done_when, prompt }) => [step, { done_when: text(done_when), prompt: text(prompt) }])),
      requests: latest.own.map(({ step, person, role }) => {
        const { key: thread, body, expects } = stepInteraction(step, role, person);
        return { thread, person, topic: text(body), expects };
      }),
      unknown: latest.unknown.map(({ step, name }) => ({ ...of, step: step.id, name: text(name.slice(0, 80)), step_name: text(step.step.slice(0, 120)) })),
    };
    held.set(noteId, kept);
    return kept;
  }

  // The names that reach no inbox, by sheet: every sheet is read once for them, then only the ones that changed.
  let names = null;
  const again = new Set();

  return {
    stepsOf,
    /** The sheet `noteId` read afresh: "same", "moved" where its steps reach others than it asked, "unsure" where its rows can't answer, "gone". */
    look(noteId) {
      const row = rows.byNoteId?.(noteId);
      if (!row || row.gone === true) return "gone";
      const had = held.get(noteId);
      held.delete(noteId);
      const told = said(noteId);
      if (told === null) return "unsure";
      // What reads the names again is told only where a name changed.
      if (names !== null && JSON.stringify(had?.unknown) !== JSON.stringify(told.unknown)) again.add(noteId);
      return told.asks === null ? "moved" : "same";
    },
    /** What the open step `step` of the sheet `noteId` asks, `{done_when, prompt}`, whoever it is on; blank where its rows can't answer. */
    words(noteId, step) {
      return said(noteId)?.words.get(step) ?? { done_when: "", prompt: "" };
    },
    /** The project of the sheet at `path`, or "". */
    project: (path) => placeOf(path)?.project ?? "",
    /** The asks of the sheet `noteId`, by step and bot, or null where its rows can't answer or it is to be handed over again. */
    asks(noteId) {
      const asks = said(noteId)?.asks ?? null;
      return asks === null ? null : begun(noteId, asks);
    },
    /**
     * What the open step kept under `thread` asks `person`, `{topic, expects}`, or null where its rows can't
     * answer or ask them nothing. One who owns and approves a step is asked the last, as `keepOwnSteps` keeps it. */
    request(noteId, thread, person) {
      return said(noteId)?.requests.findLast((each) => each.thread === thread && each.person === person) ?? null;
    },
    /** Every name an open step waits on that reaches no inbox. A sheet whose rows can't answer tells none, and is asked again next time. */
    unreached() {
      const look = names === null ? files().map((file) => file.note_id).filter((noteId) => typeof noteId === "string") : [...again];
      names ??= new Map();
      // Moved with a folder above it, which names no sheet.
      for (const [noteId, [{ path }]] of names) if (rows.byNoteId?.(noteId)?.path !== path && !look.includes(noteId)) look.push(noteId);
      for (let from = 0; from < look.length; from += AT_ONCE) {
        const some = look.slice(from, from + AT_ONCE);
        const found = sheets?.(some);
        for (const noteId of some) {
          const list = said(noteId, found)?.unknown;
          if (list === undefined) again.add(noteId);
          else again.delete(noteId);
          if (list?.length > 0) names.set(noteId, list);
          else names.delete(noteId);
        }
      }
      return [...names.values()].flat().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.step < b.step ? -1 : a.step > b.step ? 1 : 0));
    },
    /** The sheet `noteId` was handed over, moved, or its project changed. */
    changed(noteId) {
      held.delete(noteId);
      if (names !== null) again.add(noteId);
    },
    /** Something moved, perhaps the projects folder: it is looked for again. */
    moved() {
      folders = { at: -Infinity, list: [] };
    },
    /** Anything may have. */
    allChanged() {
      held.clear();
      names = null;
      folders = { at: -Infinity, list: [] };
    },
  };
}
