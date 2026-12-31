/**
 * The migration's switch (`nodeMigration`): one row, absent means running.
 * Read by the cron (`nodesMigration.keepCurrent`) before it starts the pinned
 * workspace's move.
 */

import type { DatabaseReader } from "../../../_generated/server";

export async function migrationPaused(db: DatabaseReader): Promise<boolean> {
  const row = await db.query("nodeMigration").first();
  return row?.paused === true;
}
