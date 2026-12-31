/**
 * What an app keeps running inside a workspace object: what it does when a note is saved or moves, and its timed jobs
 * (SUPA-542, `docs/decisions/app-and-console/gateway-app-folders.md`). The object runs whatever is registered in
 * `bindings/object.js` and names no app itself, so taking an app out of that list takes out its work here.
 *
 * An app registers `{id, jobs, start}`:
 *  - `jobs`: `{<kind>: {failed, gap?, wake(store), run(store)}}`, each a kind of the object's one list of due times
 *    (`workspaceStore/dueTimes.js`). `failed` is the event logged when a run throws.
 *  - `start(store, host)`, once as the object wakes. It makes the app's tables and answers its hooks, each optional:
 *    `noted(key, change)`, inside the write that stored `key`: only mark what to do, never read or write a note there;
 *    `saved({noteId, path}, change)`, after every other watcher, once a note's text changed;
 *    `treeChanged(change)`, once rows moved, landed or went.
 *
 * An app's failure is a code in the log and never fails the save, the move or another app's hook.
 */

/** @param {ReadonlyArray<{id: string, jobs?: Record<string, any>, start: (store: any, host: any) => any}>} apps */
export function objectApps(apps, log = (line) => console.log(JSON.stringify(line))) {
  const jobs = apps.flatMap((app) => Object.entries(app.jobs ?? {}).map(([kind, job]) => ({ app: app.id, kind, ...job })));
  let started = [];

  const each = (hook) => (...said) => {
    for (const { id, hooks } of started) {
      try {
        hooks?.[hook]?.(...said);
      } catch (error) {
        log({ event: "object_app_failed", app: id, hook, reason: String(error?.name ?? "Error") });
      }
    }
  };

  return {
    /** The object's own kinds with every app's beside them. Two of one name would run one job on the other's time. */
    kinds(own, store) {
      const found = { ...own };
      for (const { kind, gap, wake } of jobs) {
        if (Object.hasOwn(found, kind)) throw new TypeError(`Two jobs named ${kind}`);
        found[kind] = { ...(gap === undefined ? {} : { gap }), wake: () => wake(store) };
      }
      return found;
    },
    /** Runs each app's job through `runIfDue(kind, failed, work)`, in the order they are declared. */
    async run(store, runIfDue) {
      for (const { kind, failed, run } of jobs) await runIfDue(kind, failed, () => run(store));
    },
    start(store, host) {
      started = apps.map(({ id, start }) => ({ id, hooks: start(store, host) }));
    },
    noted: each("noted"),
    saved: each("saved"),
    treeChanged: each("treeChanged"),
  };
}
