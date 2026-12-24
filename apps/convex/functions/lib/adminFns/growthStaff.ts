/**
 * Whether a console report leaves our own team out (SUPA-347): the page asked for it (`leaveOutStaff`, only Growth
 * does), and the off switch `console.growth-no-staff` is on for the reader. The answer travels back in the census as
 * `staffLeftOut`, so the page's lists follow the same switch as its figures.
 *
 * Who is staff is `lib/staffAccounts.ts`, worked out from the accounts as they are now and never stored, so an old
 * account is judged like a new one, and somebody who leaves the team counts again from then on.
 */

import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { flagOnFor } from "../featureFlags";

export async function staffLeftOut(ctx: QueryCtx, viewer: Id<"users">, asked: { leaveOutStaff?: boolean }): Promise<boolean> {
  return asked.leaveOutStaff === true && (await flagOnFor(ctx, viewer, "console.growth-no-staff"));
}
