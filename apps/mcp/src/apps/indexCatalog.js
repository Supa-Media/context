// Both ends of the gateway-to-object call resolve an installed definition.
// The wire carries its identity only, never a predicate supplied by a client.
import { bundledApps } from "./catalog.js";

export function compileIndexes(manifests) {
  const indexes = new Map();
  const filters = new Map();
  for (const app of manifests) {
    for (const index of app.indexes) {
      if (index.scope !== "workspace") continue;
      const key = app.id + "/" + index.id;
      if (indexes.has(key) || !app.permissions.includes("notes.read")) throw new TypeError("Invalid workspace index");
      const selector = JSON.stringify(index.where);
      if (index.where.op !== "workspaceId") filters.set(selector, index.where);
      indexes.set(key, Object.freeze({ ...index, selector }));
    }
  }
  // Every changed key can affect at most this many distinct posting lists.
  // The columns apps offer each other as filters (`packages/sdk/offers.js`), kept by value for every note.
  const values = [...new Set(manifests.flatMap(app => (app.offers ?? []).flatMap(offer => offer.filter ?? [])))];
  if (values.length > 8) throw new TypeError("Too many offered filters");
  if (filters.size > 16) throw new TypeError("Too many workspace index selectors");
  return Object.freeze({
    filters: Object.freeze([...filters].map(pair => Object.freeze(pair))),
    values: Object.freeze(values),
    find(app, id) {
      return typeof app === "string" && typeof id === "string" && !app.includes("/") && !id.includes("/")
        ? indexes.get(app + "/" + id) : undefined;
    },
  });
}

export const indexCatalog = compileIndexes(bundledApps.map(entry => entry.manifest));
