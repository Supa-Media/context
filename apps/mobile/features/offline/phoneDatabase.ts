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

// Expo SQLite renders SQLITE_CORRUPT and SQLITE_NOTADB in decimal on iOS.
// Android's native binding appends the code as a single character.
export function damaged(error: unknown): boolean {
  // eslint-disable-next-line no-control-regex -- the code itself is a control character.
  return error instanceof Error && /Error code (?:11|26|\x0b|\x1a):/.test(error.message);
}

export function openPhoneDatabase(): Promise<SqlDriver | null>;
// eslint-disable-next-line no-redeclare -- an overload.
export function openPhoneDatabase<T>(prepare: (driver: SqlDriver) => Promise<T>, onAvailable?: () => void): Promise<T | null>;
/** A damaged file may first fail on the first statement, so setup shares the one retry. */
// eslint-disable-next-line no-redeclare -- its body.
export async function openPhoneDatabase<T>(prepare?: (driver: SqlDriver) => Promise<T>, onAvailable?: () => void): Promise<T | SqlDriver | null> {
  try {
    const native = during("list-read", () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- an app without it must still start.
      const { requireOptionalNativeModule } = require("expo-modules-core") as typeof import("expo-modules-core");
      return requireOptionalNativeModule("ExpoSQLite");
    });
    if (!native) return null;
    onAvailable?.();
    const sqlite = during("list-read", () =>
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- an app without it must still start.
      require("expo-sqlite") as typeof import("expo-sqlite"));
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
    } catch (error) {
      if (!damaged(error)) return null;
      await sqlite.deleteDatabaseAsync(FILE);
      return await open();
    }
  } catch {
    return null;
  }
}
