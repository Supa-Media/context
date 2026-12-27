// A Durable Object's `sql` over node:sqlite for the workspace object's tests: `exec(query, ...binds)` returns a cursor
// with `toArray()`, and `transact` is `transactionSync`'s shape (commits on return, rolls back on a throw).
import { DatabaseSync } from "node:sqlite";

// `transactionSync` as a Durable Object's storage runs it, over a test's `sql`: a savepoint, so one may be inside another.
export const savepoints = (sql) => (work) => {
  sql.exec("SAVEPOINT together");
  try {
    const result = work();
    sql.exec("RELEASE together");
    return result;
  } catch (error) {
    sql.exec("ROLLBACK TO together");
    sql.exec("RELEASE together");
    throw error;
  }
};

export function durableSqlite() {
  const db = new DatabaseSync(":memory:");
  // Each query is prepared once: most of a long test's time was preparing the same few hundred again.
  const prepared = new Map();
  const sql = {
    exec(query, ...binds) {
      if (!prepared.has(query)) prepared.set(query, db.prepare(query));
      const statement = prepared.get(query);
      if (/^\s*(SELECT|EXPLAIN|PRAGMA)\b/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  return { sql, transact: savepoints(sql) };
}
