/** `SqlDriver` (`@context/offline-store`) over Node's own SQLite, for tests: the phone's is the same engine. */
import { STATEMENTS, type SqlDriver, type SqlValue } from "@context/offline-store";

interface Database {
  exec(sql: string): void;
  prepare(sql: string): { all(...params: SqlValue[]): unknown[] };
}

export function testDb(path = ":memory:") {
  const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (path: string) => Database };
  const db = new DatabaseSync(path);
  const calls = { statements: 0, failAt: 0 };
  const known = new Set(Object.values(STATEMENTS));
  const driver: SqlDriver = {
    run: async (steps) => {
      if (steps.length > 1) db.exec("BEGIN");
      try {
        const out = steps.map(([sql, params]) => {
          // A driver across a boundary refuses what isn't on the list, so nothing may depend on more.
          if (!known.has(sql)) throw new Error(`not one of the statements: ${sql}`);
          calls.statements += 1;
          if (calls.statements === calls.failAt) throw new Error("disk full");
          return db.prepare(sql).all(...params).map((row) => ({ ...(row as Record<string, SqlValue>) }));
        });
        if (steps.length > 1) db.exec("COMMIT");
        return out;
      } catch (error) {
        if (steps.length > 1) db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db: driver, calls, count: (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).all()[0] as { n: number }).n };
}
