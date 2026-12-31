/**
 * The questions an app answers from inside a workspace object, beside the object's own (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`). `bindings/facts.js` lists the apps that have any, and
 * `workspaceStore/facts.js` serves them under the same judge as every other facts ask.
 *
 * An app registers `{id, asks, budgeted, charge, ops, sheetSaved, start}`, all but `id`, `asks` and `start` optional:
 *  - `asks`: the names it answers. Two apps with one name are refused.
 *  - `budgeted`: those of them that share one read allowance (`workspaceStore/readBudget.js`).
 *  - `charge(fields)`: `{op, app, batch?}`, what an ask is counted against, or null when it isn't this app's.
 *  - `ops`: `{<call>: (hooks, fields, sees) => answer}`, calls to the object the app answers whole. Refused as not
 *    served before they reach it while the notes don't live in the object. `sees(path)` judges the reader.
 *  - `sheetSaved(hooks, fields)`: a spreadsheet was saved, handed over with its text. It must not throw. `hooks`, here and
 *    in `ops`, is what the app's part of the object returned (`objectApps.js`); an app with none there is not asked.
 *  - `start(parts)`, once as the object wakes, over the object's own readers and `db` (`objectDb.js`). It returns `{serve, index, sources}`:
 *     - `serve(index)`: over the note index (`workspaceStore/noteIndex.js`), a function for each name in `asks`,
 *       `(fields, sees) => answer`, and whatever the app's own code in the object calls;
 *     - `index`, optional: what the app keeps in that index about its own notes, `{columns, setup, idOf, holds, columnsOf}`;
 *     - `sources`, optional: what a folder query's extension of the app reads (`queryExtensions.js`), by a name of its own.
 *
 *    `serve` may also return `lists`, what its declared workspace indexes need beyond a property match
 *    (`workspaceStore/workspaceIndex.js`): `numbered({label, index, sheets}, sees, true)`, the notes holding an id of
 *    this workspace's, and `include: {<name>: (rows, sees) => {projects}}`, by the name a declaration includes.
 *
 *    And it may return `used()`: names for what of the app this workspace uses, none when it doesn't, answered as
 *    `{ask: "appUsed", app}` with those names and nothing else (`clearOn.js`). It reads and never writes. An app that has none is not served.
 */

export function objectFacts(apps) {
  const asks = apps.flatMap((app) => app.asks);
  const ops = new Map(apps.flatMap((app) => Object.entries(app.ops ?? {}).map(([name, answer]) => [name, { app: app.id, answer }])));
  const names = ["appUsed", ...asks, ...apps.flatMap((app) => Object.keys(app.ops ?? {}))];
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  if (twice !== undefined) throw new TypeError(`Two asks named ${twice}`);
  return Object.freeze({
    asks: Object.freeze(["appUsed", ...asks]),
    budgeted: Object.freeze(["appUsed", ...apps.flatMap((app) => app.budgeted ?? [])]),
    charge(fields) {
      for (const app of apps) {
        const found = app.charge?.(fields) ?? null;
        if (found !== null) return found;
      }
      return null;
    },
    /** The call's answer, `(running, fields, sees)` over the object's started apps, or null for no app's call. */
    op(name) {
      const found = ops.get(name);
      if (found === undefined) return null;
      return (running, fields, sees) => {
        const hooks = running?.of(found.app) ?? null;
        return hooks === null ? { served: false } : found.answer(hooks, fields, sees);
      };
    },
    sheetSaved(running, fields) {
      for (const app of apps) {
        const hooks = running?.of(app.id) ?? null;
        if (hooks !== null) app.sheetSaved?.(hooks, fields);
      }
    },
    start(parts) {
      const started = apps.map((app) => [app, app.start(parts)]);
      return {
        indexes: started.flatMap(([, own]) => own.index ?? []),
        sources: Object.assign({}, ...started.map(([, own]) => own.sources)),
        serve(index) {
          const served = {};
          const lists = { include: {} };
          const names = new Map();
          const uses = new Map();
          for (const [app, own] of started) {
            const { lists: adds, used, ...answers } = own.serve(index);
            const missing = app.asks.find((name) => typeof answers[name] !== "function");
            if (missing !== undefined) throw new TypeError(`${app.id} answers no ${missing}`);
            Object.assign(served, answers);
            names.set(app.id, Object.keys(answers));
            if (used) uses.set(app.id, used);
            if (adds?.numbered && lists.numbered) throw new TypeError("Two apps list notes by id");
            if (adds?.numbered) lists.numbered = adds.numbered;
            Object.assign(lists.include, adds?.include);
          }
          served.appUsed = ({ app }) => (uses.has(app) ? { served: true, uses: uses.get(app)() } : { served: false });
          return { served, lists, answersOf: (id) => names.get(id) ?? [] };
        },
      };
    },
  });
}
