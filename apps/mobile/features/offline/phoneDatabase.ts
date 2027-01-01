import type { SqlDriver, SqlValue } from "@context/offline-store";
import { during } from "../observability/timing/stalls";

const FILE = "offline-notes.db";

function serialDriver(db: import("expo-sqlite").SQLiteDatabase): SqlDriver {
  // A direct note read can arrive in the middle of a sync. Never let it join
  // somebody else's transaction or open a second, unconfigured connection.
  let tail = Promise.resolve();
  return {
    run(steps) {
      const run = tail.then(async () => {
        const answers: Record<string, SqlValue>[][] = [];
        const execute = async () => {
          for (const [sql, params] of steps) {
            answers.push(await db.getAllAsync<Record<string, SqlValue>>(sql, [...params]));
          }
        };
        if (steps.length > 1) await db.withTransactionAsync(execute);
        else await execute();
        return answers;
      });
      tail = run.then(() => {}, () => {});
      return run;
    },
  };
}

export function openPhoneDatabase(): Promise<SqlDriver | null>;
export function openPhoneDatabase<T>(prepare: (driver: SqlDriver) => Promise<T>): Promise<T | null>;
/** A damaged file may first fail on the first statement, so setup shares the one retry. */
export async function openPhoneDatabase<T>(prepare?: (driver: SqlDriver) => Promise<T>): Promise<T | SqlDriver | null> {
  try {
    const native = during("list-read", () => {
      const { requireOptionalNativeModule } = require("expo-modules-core") as typeof import("expo-modules-core");
      return requireOptionalNativeModule("ExpoSQLite");
    });
    if (!native) return null;
    const sqlite = during("list-read", () => require("expo-sqlite") as typeof import("expo-sqlite"));
    const open = async () => {
      const db = await sqlite.openDatabaseAsync(FILE);
      const driver = serialDriver(db);
      try {
        return prepare ? await prepare(driver) : driver;
      } catch (error) {
        await db.closeAsync();
        throw error;
      }
    };
    try {
      return await open();
    } catch {
      await sqlite.deleteDatabaseAsync(FILE);
      return await open();
    }
  } catch {
    return null;
  }
}
