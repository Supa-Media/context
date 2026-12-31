/**
 * The questions an app answers from inside a workspace object, beside the object's own (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`). `bindings/facts.js` lists the apps that have any, and
 * `workspaceStore/facts.js` serves them under the same judge as every other facts ask.
 *
 * An app registers `{id, asks, budgeted, charge, ops, sheetSaved, start}`, all but `id`, `asks` and `start` optional:
 *  - `asks`: the names it answers. Two apps with one name are refused.
 *  - `budgeted`: those of them that share one read allowance (`workspaceStore/readBudget.js`).
 *  - `charge(fields)`: `{op, app, batch?}`, what an ask is counted against, or null when it isn't this app's.
 *  - `ops`: `{<call>: (store, fields, sees) => answer}`, calls to the object the app answers whole. Refused as not
 *    served before they reach it while the notes don't live in the object. `sees(path)` judges the reader.
 *  - `sheetSaved(store, fields)`: a spreadsheet was saved, handed over with its text. It must not throw.
 *  - `start(parts)`, once as the object wakes, over the object's own readers. It returns a function for each name in
 *    `asks`, `(fields, sees) => answer`, and whatever its own code in the object calls.
 */

export function objectFacts(apps) {
  const asks = apps.flatMap((app) => app.asks);
  const ops = new Map(apps.flatMap((app) => Object.entries(app.ops ?? {})));
  const names = [...asks, ...apps.flatMap((app) => Object.keys(app.ops ?? {}))];
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  if (twice !== undefined) throw new TypeError(`Two asks named ${twice}`);
  return Object.freeze({
    asks: Object.freeze(asks),
    budgeted: Object.freeze(apps.flatMap((app) => app.budgeted ?? [])),
    charge(fields) {
      for (const app of apps) {
        const found = app.charge?.(fields) ?? null;
        if (found !== null) return found;
      }
      return null;
    },
    op: (name) => ops.get(name) ?? null,
    sheetSaved(store, fields) {
      for (const app of apps) app.sheetSaved?.(store, fields);
    },
    start(parts) {
      const served = {};
      for (const app of apps) {
        const own = app.start(parts);
        const missing = app.asks.find((name) => typeof own[name] !== "function");
        if (missing !== undefined) throw new TypeError(`${app.id} answers no ${missing}`);
        Object.assign(served, own);
      }
      return served;
    },
  });
}
