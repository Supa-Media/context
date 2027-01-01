/**
 * What an app keeps running inside a workspace object: what it does when a note is saved or moves, and its timed jobs
 * (SUPA-542, `docs/decisions/app-and-console/gateway-app-folders.md`). The object runs whatever is registered in
 * `bindings/object.js` and names no app itself, so taking an app out of that list takes out its work here.
 *
 * An app registers `{id, jobs, emits, listens, start}`:
 *  - `emits` and `listens`, if present, come from its manifest. Only senders get
 *    `host.events.emit(type, {about, data, key})`. The note IDs are kept with the save. The key prevents repeats.
 *  - `jobs`: `{<kind>: {failed, gap?, onMove?, wake(hooks), run(hooks)}}`, each a kind of the object's one list of due
 *    times (`workspaceStore/dueTimes.js`). `failed` is the event logged when a run throws; `onMove` asks it for its next
 *    time again whenever rows moved. Both are handed what the app's own `start` returned.
 *  - `start(host)`, once as the object wakes, with what `objectHost.js` lets an app reach and never the object itself. It
 *    makes the app's tables and answers its hooks, each optional:
 *    `noted(key, change)`, inside the write that stored `key`: only mark what to do, never read or write a note there;
 *    `saved({noteId, path}, change)`, after every other watcher, once a note's text changed;
 *    `treeChanged(change)`, once rows moved, landed or went;
 *    `heard({id, type, created, about, data})`, from the alarm for a signal it listens for. Use the ID to recognize
 *    a retry and check who may open each note before showing it;
 *    `rowsChanged({sheet, noteId, path, rebuilt, added, changed, removed})`, once a save changed the rows of a CSV file
 *    the app declared (`workspaceStore/sheetIndex.js`). `rebuilt` rows were read for the first time or again: announce
 *    nothing about them;
 *    `switched()`, once an app was turned on or off here (`workspaceStore/appsOff.js`).
 *
 * An app's failure in one of those is a code in the log and never fails the save, the move or another app's hook.
 *
 * It may also answer what a bot's work list asks (`workspaceStore/serveBotCheck.js`, `workWake.js`), each optional. Here a
 * failure is the caller's to handle, since a list that left work out would read as complete:
 *    `work(bot, sees, at)`: the app's own rows for the bot, only from notes `sees` lets the reader open;
 *    `describe(bot, items)`: the bot's queued items, with what the app knows of its own added;
 *    `mark(bot, items, sees)`: writes on its own items who has the work now and how urgent it is, only from notes `sees`
 *    lets the reader open;
 *    `waiting(bot?)`: the bots with something of the app's in their queue that waits on them now, or only `bot`;
 *    `refused(bot, on)`: who a block on the bot's own work would leave it with, or null when the block may stand;
 *    `pinned(bot, noteId)`: the bot's items on the note that no reply closes;
 *    `atRest(bot, paths)`: the bot was woken twice and moved none of these.
 *
 * And what somebody's words are about (`workspaceStore/asks/finishedWork.js`, `asks/list.js`), both optional:
 *    `named(words)`: `{ids, notes}`, the IDs of its work and the notes the words name, each once, seen or not;
 *    `places(ids, sees)`: `{found: [{id, path, updatedAt}], whole}`, the notes holding those IDs that the reader may
 *    open. `whole` says it answered with everything it has, so the same reader need not ask again.
 */

import { appHost } from "./objectHost.js";
import { objectSignals } from "./objectSignals.js";

/** @param {ReadonlyArray<{id: string, jobs?: Record<string, any>, emits?: readonly any[], listens?: readonly any[], start: (host: any) => any}>} apps */
export function objectApps(apps, log = (line) => console.log(JSON.stringify(line))) {
  const jobs = apps.flatMap((app) => Object.entries(app.jobs ?? {}).map(([kind, job]) => ({ app: app.id, kind, ...job })));
  const active = apps.some(({ emits, listens }) => emits?.length || listens?.length);
  let signals = null;
  let started = [];
  /** What an app's `start` returned, or null before the object started it. */
  const of = (id) => started.find((app) => app.id === id)?.hooks ?? null;

  const tell = ({ id, hooks }, hook, said) => {
    try {
      hooks?.[hook]?.(...said);
    } catch (error) {
      log({ event: "object_app_failed", app: id, hook, reason: String(error?.name ?? "Error") });
    }
  };
  const each = (hook) => (...said) => {
    for (const app of started) tell(app, hook, said);
  };

  /** The first app's answer that isn't null. */
  const first = (hook) => (...asked) => {
    for (const { hooks } of started) {
      const found = hooks?.[hook]?.(...asked) ?? null;
      if (found !== null) return found;
    }
    return null;
  };

  return {
    /** The object's own kinds with every app's beside them. Two of one name would run one job on the other's time. */
    kinds(own) {
      const found = { ...own };
      for (const { app, kind, gap, wake } of jobs) {
        if (Object.hasOwn(found, kind)) throw new TypeError(`Two jobs named ${kind}`);
        found[kind] = { ...(gap === undefined ? {} : { gap }), wake: () => (of(app) === null ? null : wake(of(app))) };
      }
      if (active) {
        if (Object.hasOwn(found, "signals")) throw new TypeError("Two jobs named signals");
        found.signals = { wake: () => signals?.wake() ?? null };
      }
      return found;
    },
    /** Runs each app's job through `runIfDue(kind, failed, work)`, in the order they are declared. */
    async run(runIfDue) {
      for (const { app, kind, failed, run } of jobs) await runIfDue(kind, failed, () => run(of(app)));
      if (active) await runIfDue("signals", "app_signals_failed", () => signals?.run());
    },
    start(store, given) {
      if (active) signals = objectSignals(store, given, apps, of, log);
      started = apps.map(({ id, emits, start }) => {
        const host = appHost(id, store, emits?.length ? { ...given, events: signals.events(id, emits) } : given);
        return { id, hooks: start(host) };
      });
      signals?.started();
    },
    of,
    /** The jobs asked again when rows moved. */
    onMove: Object.freeze(jobs.filter((job) => job.onMove === true).map((job) => job.kind)),
    work: (bot, sees, at) => started.flatMap(({ hooks }) => hooks?.work?.(bot, sees, at) ?? []),
    describe: (bot, items) => started.reduce((said, { hooks }) => hooks?.describe?.(bot, said) ?? said, items),
    mark(bot, items, sees) {
      for (const { hooks } of started) hooks?.mark?.(bot, items, sees);
    },
    waiting: (bot = null) => [...new Set(started.flatMap(({ hooks }) => hooks?.waiting?.(bot) ?? []))],
    named(words) {
      const said = started.map(({ hooks }) => hooks?.named?.(words) ?? {});
      return { ids: [...new Set(said.flatMap(({ ids = [] }) => ids))], notes: [...new Set(said.flatMap(({ notes = [] }) => notes))] };
    },
    places(ids, sees) {
      const said = started.flatMap(({ hooks }) => hooks?.places?.(ids, sees) ?? []);
      return { found: said.flatMap(({ found }) => found), whole: said.every(({ whole }) => whole === true) };
    },
    refused: first("refused"),
    pinned: (bot, noteId) => started.flatMap(({ hooks }) => hooks?.pinned?.(bot, noteId) ?? []),
    atRest(bot, paths) {
      for (const { hooks } of started) hooks?.atRest?.(bot, paths);
    },
    /** Told to the app whose file it is, and to no other. */
    rowsChanged(id, change) {
      const app = started.find((each) => each.id === id);
      if (app) tell(app, "rowsChanged", [change]);
    },
    switched: each("switched"),
    noted: each("noted"),
    saved: each("saved"),
    treeChanged: each("treeChanged"),
  };
}
