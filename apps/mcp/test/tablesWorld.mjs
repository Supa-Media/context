/**
 * The workspace's own derived tables in a test world: the real `SearchStore` class over SQLite, one object per name, as
 * `env.SEARCH_STORE`. `rows(workspaceId, sql)` runs a statement in a workspace's tables, and `state.fail` makes every
 * call fail as an object that is down does.
 */

import { SearchStore } from "../src/searchStore.js";
import { tablesObjectName } from "../src/workspaceTables.js";
import { durableSqlite } from "./durableSqlite.mjs";

export function createTables() {
  const state = { fail: false };
  const objects = new Map();
  const calls = [];
  const open = (name) => {
    if (!objects.has(name)) {
      const disk = durableSqlite();
      objects.set(name, { disk, store: new SearchStore({ storage: { sql: disk.sql, transactionSync: disk.transact }, id: { toString: () => name } }, {}) });
    }
    return objects.get(name);
  };
  return {
    state,
    calls,
    names: () => [...objects.keys()],
    rows: (workspaceId, sql, ...params) => open(tablesObjectName(workspaceId)).disk.sql.exec(sql, ...params).toArray(),
    namespace: {
      idFromName: (name) => name,
      get: (name) => ({
        fetch: async (request) => {
          const body = await request.clone().text();
          calls.push({ name, body });
          if (state.fail) throw new Error("object down");
          return await open(name).store.fetch(request);
        },
      }),
    },
  };
}
