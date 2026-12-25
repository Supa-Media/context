/**
 * The staff console's own audit trail.
 *
 * Split out of `functions/admin.ts` — see that file's header for the
 * credential-boundary rule this whole module exists under.
 */

import type { MutationCtx } from "../../../_generated/server";
import type { AdminActor } from "../admin";

/** Admin acts worth a trail. A closed set, like the usage metrics. */
export const ADMIN_ACTIONS = [
  "secret.set",
  "secret.updated",
  "secret.deleted",
  "referral.revoked",
  "referral.granted",
  "referral.switched",
  "community.link_saved",
  "community.link_deleted",
  "search.meaning_restarted",
  "search.fast_restarted",
  "person.phone_set",
  "person.phone_removed",
  "person.archived",
  "person.unarchived",
  "person.code_limit_reset",
  "texts.sender_set",
  "tex.allowlist_added",
  "tex.allowlist_removed",
  "tex.allowlist_refused",
  "rows.source_set",
  "feature.switched",
  "flag.mode_set",
  "flag.connection_allowed",
  "flag.connection_stopped",
  "tex.old_line_set",
  "tex.chat_move_asked",
  "flag.person_added",
  "flag.person_removed",
  "flag.cleared",
  "flag.group_added",
  "flag.group_removed",
  "group.created",
  "group.deleted",
  "group.person_added",
  "group.person_removed",
  "storage.home_set",
  "mail.inbox_closed",
  "scan.spliced",
] as const;

export type AdminAction = (typeof ADMIN_ACTIONS)[number];

export async function recordAdminAudit(
  ctx: MutationCtx,
  actor: AdminActor,
  action: AdminAction,
  subject: string,
  details?: Record<string, string | number | boolean | null>,
): Promise<void> {
  await ctx.db.insert("adminAuditEvents", {
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action,
    subject,
    at: Date.now(),
    details,
  });
}
