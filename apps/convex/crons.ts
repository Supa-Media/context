/**
 * Scheduled maintenance, and — since 2026-09-10 — one scheduled engine.
 *
 * Nothing here may hold a decision. A cron is the wrong place for anything a
 * person would want to see refused in the moment, and that rule is unchanged.
 *
 * What has changed is the second half of the original sentence. This file was
 * written for jobs whose only effect is that the database stops accumulating
 * things nobody reads, and it later gained a job that *restarts* work over a
 * disposable derivative (`restart stalled search backfills`) — still a repair,
 * still nothing a customer's bucket would notice. `sync due Google accounts`
 * is a third kind and it should be named rather than filed quietly beside the
 * sweeps: it calls a third party on a customer's quota and writes canonical
 * Markdown into their bucket, on a clock, with nobody present.
 *
 * That is admitted here rather than argued away, because the honest limit on
 * this file is not "only deletions" — it is that **every job here must hold no
 * decision, and a job that acts outside this database must additionally
 * re-ask, at the moment it acts, everything that could have changed since it
 * was scheduled**. The sync job's own comment below makes that case in full,
 * and `googleForwardSyncJob` is where the re-asking lives. A fourth job of
 * this kind owes the same two paragraphs.
 */

import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { paceForPreview } from "./functions/lib/previewCrons";

// On a per-branch preview every job below runs at most hourly (`functions/lib/previewCrons.ts`).
const crons = paceForPreview(cronJobs());

/**
 * Sweep spent and abandoned authorization requests.
 *
 * `oauthAuthorizations` gains a row for every authorization attempt — every
 * approval, every refusal, and every consent screen someone opened and walked
 * away from. They are inert once expired (each reader checks `expiresAt`, and
 * the sweep only touches rows that have been closed for an hour), but they are
 * permanent without this, and the table is on the hot path of every MCP
 * connection.
 *
 * Hourly, with a bounded batch. A backlog drains over several runs rather than
 * in one transaction big enough to hit a limit — and a job that fails halfway
 * has still deleted whatever it deleted, because each run is independent.
 */
/**
 * The rate limiter's own table, which nothing swept.
 *
 * Every other sweep here is housekeeping on rows a *customer* created. This
 * one is on rows created by whoever is being limited, and on the two routes a
 * stranger can drive — email ingestion resolve and client registration — that
 * means the keyspace belongs to them. See the table's docblock in `schema.ts`;
 * a closed window carries no information, so this deletes garbage rather than
 * state.
 *
 * Hourly, matching the authorization sweep it is copied from, because the
 * batch is the same 200 rows and a daily run is a drain ceiling of 200/day.
 * A source producing more distinct networks than that in a day would out-run
 * a daily sweep permanently — which is the exact attacker this exists for, so
 * taking the neighbour's rate costs nothing and removes the question.
 */
crons.interval(
  "sweep closed rate-limit windows",
  { hours: 1 },
  internal.functions.grants.purgeExpiredRateLimits,
  {},
);

/**
 * Re-read every workspace's routine folders (`routines/` and `tex/routines/`),
 * as a safety net under the
 * signals that normally do it (`functions/routines.ts`). A repair of a
 * disposable derivative, like the search restarts: it reads the customer's
 * bucket and writes nothing there, and decides nothing — whether a routine
 * runs, and as whom, is asked again when it is handed out.
 */
/**
 * Give everyone with a linked phone a first nightly dream if they have never
 * had one (`functions/dreams.ts`). It writes only a schedule row; whether the
 * dream runs, and as whom, is asked again when it is handed out.
 */
// A share follows its note by id (`lib/shares/entryNote.ts`). Fills the id on shares minted before it existed,
// and on any a mint could not stamp because its note was not in the tree yet.
// Each person's feature flags in their person object, pushed again only where the set moved (`functions/flagObjects.ts`):
// a failed push, a person switched since, a new account, a flag launched or removed in code.
crons.interval("reconcile feature flags in person objects", { hours: 1 }, internal.functions.flagObjects.reconcile, {});
/** A personal workspace that never got its five starting folders gets them (`functions/layoutHeal.ts`). */
crons.interval("lay out starting folders that never landed", { hours: 1 }, internal.functions.layoutHeal.relayMissingLayouts, {});
crons.interval("stamp share links with their note's id", { hours: 24 }, internal.functions.shares.stampEntryNoteIds, {});

/**
 * One refresh a day for each Google grant marked revoked, so a single
 * spurious `invalid_grant` does not stop a mailbox until its owner notices
 * (`functions/googleReconnect.ts`). A grant missing a permission is not asked.
 */
crons.interval("re-check revoked Google grants", { hours: 24 }, internal.functions.googleReconnect.recheckRevokedGrants, {});

/**
 * Each connected Gmail's "Send mail as" list, read again once it is six hours
 * old (`functions/gmailSendAs.ts`). It calls Google on the person's grant, so
 * it owes the two paragraphs above: it holds no decision (it only records what
 * Gmail lists, which a send checks again at the moment it sends), and it
 * re-asks at the moment it acts that the row is live, readable and not
 * waiting on a reconnect. One settings GET per mailbox; no mail is read.
 */
crons.interval("read Gmail send-as addresses", { hours: 1 }, internal.functions.gmailSendAs.refreshDue, {});

/**
 * A first look for every bound group chat that has none (`lib/textGroupLooks.ts`).
 * Only a schedule row; whether it runs, and as whom, is asked again when it is
 * handed out. A person's own dreams, check-ins and housekeeping are on Tex's
 * own schedule (`lib/texCheckIn.ts`), not here.
 */
crons.interval("arm group chats' first looks", { hours: 24 }, internal.functions.heartbeats.armChatLooks, {});

/**
 * Empty the trash: erase for good what has been in a keyed workspace's trash
 * for 30 days (decided by the owner, 2026-10-17; `functions/trash.ts`).
 *
 * The fourth job that acts outside this database, so it owes the two
 * paragraphs. It holds no decision: the 30 days were chosen by the owner, and
 * every trashed note shows the date it goes, on the Trash page and on the note
 * itself, from the day it was trashed. It re-asks at the moment it acts, in
 * the one transaction that removes the rows (`claimErasure`): the workspace is
 * still keyed, the trash is still there and not restored, and it is past its
 * date. Only then does the bucket half remove the notes' id keys and history,
 * and a bucket that fails keeps the erasure for the next day.
 */
crons.interval("empty the trash", { hours: 24 }, internal.functions.trash.emptyDue, {});

/**
 * Tidy Archive's old date folders into the places they match (`functions/archiveTidy.ts`, owner
 * 2026-10-18). It moves notes inside the customer's own Archive, on a clock, so it re-asks at the moment
 * it acts: what is in each date folder, where the built-in folders are now, and what is already in
 * Archive are all read inside the move, at the owner's clearance, and nothing is overwritten or deleted.
 * Once no date folder is left it reads one row per workspace and returns.
 */
crons.interval("tidy Archive's date folders", { hours: 1 }, internal.functions.archiveTidy.catchUp, {});

/**
 * Hide the copies of mail, calendar, chat, contacts and iMessage Context made
 * before it stopped (`functions/oldCopies.ts`, owner 2026-10-21): each keyed
 * personal workspace is looked through once, its copies moved to a hidden
 * name and never erased by a timer. Once all are done, a read of one row each.
 */
crons.interval("hide old copies of mail and calendar", { minutes: 10 }, internal.functions.oldCopies.catchUp, {});

/**
 * Grant founding Premium to accounts still owed it (`lib/billing/founding.ts`),
 * so accounts made before it shipped do not wait for the next sign-up. Once
 * the hundred are granted it returns at its first read.
 */
crons.interval("grant founding Premium", { hours: 1 }, internal.functions.foundingPremium.catchUp, {});

/**
 * Re-drives each workspace whose row changes have waited for its object longer than a retry
 * (`functions/workspaceObjectPush.ts`): a lost scheduled push, or an object that was down.
 * Nothing is waiting in a workspace whose notes are not judged in its object.
 */
crons.interval("push waiting rows to workspace objects", { minutes: 1 }, internal.functions.workspaceObjectPush.sweep, {});

/**
 * Access changes still waiting for an object on `dual` (`functions/accessObjectPush.ts`): a lost scheduled push, or
 * an object that was down.
 */
crons.interval("push waiting access changes to objects", { minutes: 1 }, internal.functions.accessObjectPush.sweep, {});

crons.interval(
  "re-read routine folders",
  { hours: 6 },
  internal.functions.routines.sweepRoutineWorkspaces,
  {},
);

/**
 * Keeps every workspace's Convex copy of its file tree current
 * (`functions/nodesMigration.ts`): starts the facts fill of each copy that is
 * due, so a workspace nobody opens is covered too. Staff can pause it from
 * admin. The same pass imports each workspace's icons, emoji and forwarding
 * files once, and writes them from Convex where a write is owed
 * (`lib/smallData/`). Rows are written by the product's seam, never by
 * listing the bucket.
 */
crons.interval(
  "keep the Convex copy of each file tree current",
  { minutes: 15 },
  internal.functions.nodesMigration.keepCurrent,
  {},
);

/**
 * Finish erasing managed buckets of deleted workspaces
 * (`functions/managedErasure.ts`). The safety net under each job's own
 * retries: a run that died holding its row, or a dropped scheduled function,
 * is picked up here. It decides nothing: which bucket to erase was decided by
 * the account deletion that queued it, and each run re-checks the bucket name
 * and the token's name before it deletes anything.
 */
crons.interval(
  "finish erasing deleted workspaces' managed storage",
  { minutes: 15 },
  internal.functions.managedErasure.sweepManagedErasures,
  {},
);

crons.interval(
  "sweep agent turns past their retention",
  { hours: 1 },
  internal.functions.agentTurns.purgeOldAgentTurns,
);

crons.interval(
  "sweep tool failures past their retention",
  { hours: 1 },
  internal.functions.mcpToolFailures.purgeOldToolFailures,
);

crons.interval(
  "sweep usage person-days past their retention",
  { hours: 1 },
  internal.functions.usagePeople.prune,
  {},
);

crons.interval(
  "sweep app vitals past their retention",
  { hours: 1 },
  internal.functions.appVitals.prune,
  {},
);

/**
 * Fold finished days' usage counter shards back into one row per key
 * (`functions/usageFold.ts`). Totals are unchanged; it only stops the admin
 * reports reading up to eight rows per counter for days nobody writes.
 */
crons.interval("fold past usage counter shards", { hours: 1 }, internal.functions.usageFold.foldPastShards, {});

crons.interval(
  "sweep hourly usage past its retention",
  { hours: 1 },
  internal.functions.usage.pruneHourly,
  {},
);

crons.interval(
  "sweep search timings past their retention",
  { hours: 1 },
  internal.functions.searchTimings.purgeOldSearchTimings,
);

crons.interval(
  "sweep expired texted sign-in links",
  { hours: 1 },
  internal.functions.textLinks.purgeExpiredPhoneLinkInvites,
);

crons.interval(
  "sweep expired sign-in links Tex texted",
  { hours: 1 },
  internal.functions.textSignIn.purgeExpired,
);

crons.interval(
  "sweep page-picture passes nobody spent",
  { hours: 1 },
  internal.functions.renderPasses.purgeExpired,
);

crons.interval(
  "sweep text setups nobody finished",
  { hours: 1 },
  internal.functions.textSetup.purgeTextSetups,
);

crons.interval(
  "sweep expired sign-in alerts",
  { hours: 1 },
  internal.functions.signInAlerts.purgeExpiredAlerts,
);

crons.interval(
  "sweep sign-in devices not seen for 90 days",
  { hours: 1 },
  internal.functions.signInAlerts.purgeExpiredDevices,
);

crons.interval(
  "add new emails whose seven days are up",
  { hours: 1 },
  internal.functions.emailRecovery.finishDue,
);

crons.interval(
  "sweep expired vault links",
  { hours: 1 },
  internal.functions.vault.purgeExpiredVaultRequests,
);

crons.interval(
  "sweep expired tex machine pairings",
  { hours: 1 },
  internal.functions.texMachines.purgeExpiredTexMachinePairings,
  {},
);

crons.interval(
  "sweep expired bot helpers",
  { hours: 1 },
  internal.functions.botHelpers.purgeExpiredBotHelpers,
  {},
);

crons.interval(
  "sweep expired authorization requests",
  { hours: 1 },
  internal.functions.authorizations.purgeExpiredAuthorizations,
  {},
);

/**
 * Sweep answered and abandoned invitations.
 *
 * `workspaceInvitations` gains a row for every person anybody ever tried to
 * invite. They are inert once expired — every reader and every writer checks
 * `expiresAt`, and the sweep only touches rows that have been dead for an hour
 * — but they are permanent without this, and an invitation that was declined,
 * withdrawn or ignored is precisely a row nobody reads.
 *
 * Daily rather than hourly: invitations expire in a week, not in ten minutes,
 * so there is no backlog worth chasing more often.
 */
crons.interval(
  "sweep expired invitations",
  { hours: 24 },
  internal.functions.invitations.purgeExpiredInvitations,
  {},
);

/**
 * Sweep spent and abandoned ingestion tickets.
 *
 * `ingestionTickets` gains a row for every inbound message that resolved to a
 * real personal context. The arrival rate is set by whoever is sending mail
 * rather than by our own customers, which is what makes this sweep different in
 * kind from the two above: "it will not grow much" is not something anybody
 * gets to assert about a table a stranger can add rows to.
 *
 * Hourly, matching the authorization sweep, and for the same reason — the rows
 * expire in five minutes, so a daily cadence would leave a day of dead ones
 * lying around for no benefit.
 */
crons.interval(
  "sweep expired ingestion tickets",
  { hours: 1 },
  internal.functions.ingestionGateway.purgeExpiredIngestionTickets,
  {},
);

/**
 * Retire abandoned bucket-provisioning attempts.
 *
 * The only sweep here that is not housekeeping. A `cloudflareProvisioning` row
 * carries the customer's **account-level** Cloudflare credential, sealed, for
 * the length of one attempt — and the two paths that destroy it both require
 * the scheduled provisioning action to reach them. When it does not (a deploy
 * that loses the job, an eviction, a failure while recording a failure) the row
 * sits `pending` forever, holding a credential that CLAUDE.md says has no
 * steady state, and blocking every further attempt by the same owner.
 *
 * Hourly, because the attempt's own deadline is fifteen minutes and a
 * credential nobody is using should not wait a day to stop existing.
 */
crons.interval(
  "retry managed buckets that never landed",
  { minutes: 10 },
  internal.functions.backupPending.retryPendingBackups,
  {},
);

crons.interval(
  "sweep abandoned bucket provisioning",
  { hours: 1 },
  internal.functions.cloudflare.purgeExpiredProvisioning,
  {},
);

/**
 * Restart a search backfill that has stopped moving.
 *
 * **The only job here that starts work rather than deleting it**, and the
 * exception is worth stating rather than smuggling. The rule this file opens
 * with is that a cron may hold no decision, and this one holds none: whether a
 * context may have a projection at all is `searchProjectionState`, re-asked by
 * the pass itself before it opens a credential, and whether there is anything
 * to copy is answered by the pass. What the sweep decides is only *when to
 * look*, and the answer is "when nothing else has for a while".
 *
 * It exists because every other trigger needs somebody present. The gateway
 * projects behind a search, and `provisionIndex` schedules a chain when the
 * switch is thrown — so a context that reached `backfilling` before either of
 * those existed, or whose chain was lost to a deploy, waits forever for a
 * search that may never come. Three production contexts were in exactly that
 * state, sitting at "0 notes indexed", and there is no way to reach them
 * through the switch: `enable` returns early for a row that is already opted
 * in and not failed.
 *
 * It also restarts a `failed` row whose failure is one waiting can fix, since
 * that row's card tells its owner "Context tries again on its own within the
 * hour". Every fifteen minutes so that sentence holds with room to spare, and
 * each run only touches rows nothing has written to in fifteen minutes, so a
 * chain that is working is never overtaken by a second one.
 */
crons.interval(
  "restart stalled search backfills",
  { minutes: 15 },
  internal.functions.fastSearch.sweepStalledBackfills,
  {},
);

/**
 * Search by meaning's sweep: restart a stalled catch-up chain, catch a `ready`
 * index up once a day on edits nothing embedded at the time (the live editor,
 * Obsidian), and retry a failure waiting can fix. Same kind of job as the one
 * above: a repair over a disposable derivative. See `meaningFns/rows.ts`.
 */
crons.interval(
  "sweep search by meaning",
  { minutes: 15 },
  internal.functions.meaningSearch.sweep,
  {},
);

/**
 * Restart a managed-encryption walk whose run died without recording anything.
 *
 * A fourth job that acts outside this database, so it owes the two paragraphs
 * the header asks for. It holds no decision: it only restarts a walk that staff
 * already started, and the watchdog restarts only what the walk itself would
 * let run (never under a paused rollout, never during a hand-off out, never a
 * decrypt stopped on an error). The re-asking happens at the moment of
 * acting: every run it schedules asks `walkPlan` again before touching the
 * bucket, and every write the walk makes is conditional and read back. A walk
 * that keeps dying is failed as `STALLED` after a few restarts, which pauses
 * the rollout where staff can see it. `managedEncryptionFns/watchdog.ts`.
 */
crons.interval(
  "restart stalled encryption walks",
  { minutes: 5 },
  internal.functions.managedEncryption.restartStalledWalks,
  {},
);

/**
 * Keep the id copy current (`functions/noteIds.ts`): a keyed row whose recheck is owed gets its diagnosis again,
 * a few a tick, so a rewrite of the bucket that moved a key's version under its row is caught. Nothing else is
 * started here: a workspace is keyed at its binding or by its first pass, and edits are written at their id keys as
 * they happen. Bucket-reaching, so its two paragraphs: it holds no decision, since every page re-reads its rows and
 * re-checks each file's etag before a copy is marked; it only decides when to look. Staff pause it.
 */
crons.interval("keep the id copy of each file current", { minutes: 15 }, internal.functions.noteIds.keepCurrent, {});

/**
 * File each workspace's editing history by note id (`functions/collaborationFiling.ts`), so a move never
 * carries a head again. Bucket-reaching, so its two paragraphs: it holds no decision, since every head is
 * copied create-only and a filed one is fenced, so a page run twice files nothing twice; it only decides
 * when to look, and a done workspace is never looked at again.
 */
crons.interval("file editing history by note id", { minutes: 30 }, internal.functions.collaborationFiling.fileDue, {});

/**
 * Check that every keyed workspace's rows say their paths through their parents (`functions/treeParents.ts`),
 * setting a parent or a name right from the stored path. Rows only; a done workspace is not looked at again.
 */
crons.interval("check tree parents", { minutes: 30 }, internal.functions.treeParents.checkDue, {});

/**
 * Switch every keyed workspace to paths built from parents (`functions/treeFlips.ts`) once a walk finds every
 * row where its parents put it and no row move is in flight. Rows only; a flipped workspace is not looked at again.
 */
crons.interval("build tree paths", { minutes: 30 }, internal.functions.treeFlips.flipDue, {});

/**
 * Rewrite the links to notes a move carried (`functions/linkRepairs.ts`) wherever entries wait with no pass
 * running; a move starts its own pass, so this picks up one that stopped or failed. Bucket-reaching, so its two
 * paragraphs: it holds no decision, since the move that queued the entry was already decided, and each pass
 * re-asks at the moment it writes everything that could have changed: the rules are read again, a referrer is
 * read again before it is written, and a link is never pointed at a name narrower than its own note.
 */
crons.interval("follow moved notes' links", { minutes: 30 }, internal.functions.linkRepairs.repairDue, {});

/** Delete image-upload tickets past their ten minutes (`apps/mcp/src/notes/imageUploads.js`); no bucket, no decision. */
crons.interval("sweep spent image upload tickets", { hours: 1 }, internal.functions.controlPlane.sweepImageUploads, {});

/**
 * Drop saved workspace lists whose access token has expired (`grantCacheRows.ts`).
 * The list is a derivative of a resolve: slugs and granted note names, rebuilt
 * on the next miss. Nothing here decides who may read. A revoked grant is
 * refused at resolve time whether or not its row is still here.
 */
crons.interval("drop expired grant workspace lists", { hours: 1 }, internal.functions.controlPlane.pruneGrantResolveCache, {});

/** Rebuild the bucket-backed website derivative; each pass re-checks enabled state. */
crons.interval(
  "reconcile website route indexes",
  { minutes: 15 },
  internal.functions.websites.sweepRouteReconciliation,
  {},
);

/**
 * Poll every connected Google account that is due.
 *
 * **The second job here that starts work rather than deleting it**, and it owes
 * the same argument the search sweep above makes. It holds no decision:
 * whether a connection may sync at all — is it still connected, is its context
 * personal, does it enable a product this engine can advance, does this
 * deployment allow reading a restricted scope — is the connection's own state,
 * re-asked by `googleForwardSyncJob` inside the pass, before a credential is
 * opened. What this decides is only *when to look*.
 *
 * One thing is genuinely this job's alone and is not re-asked inside the pass:
 * **due-ness**. The sweep decides a connection is due and the pass then syncs
 * without asking whether it should have waited. That is deliberate — the pass
 * runs minutes later and re-deciding due-ness against a clock that has moved
 * would make a claimed pass refuse itself — but it is worth stating plainly
 * rather than letting "every gate is re-asked" imply more than is true.
 *
 * Since 2026-10-12 a Gmail or Chat pass also **moves** notes: it ends with the
 * dormant-contact sweep, which files up to 25 contact pages with no activity
 * in a year under `4-archive/` (owner's decision;
 * `docs/decisions/communications/contacts-and-chat.md`). That is a write into
 * the bucket on this clock and holds no decision either: each page is re-read
 * and re-checked from its own bytes against the clock at the moment it moves,
 * `privacy.md` is read again for the move, the move is the ordinary one, and
 * the next message for that person brings the page back.
 *
 * It exists because nothing else ever looked. Connecting a mailbox recorded a
 * grant and a `historyId` and then nothing advanced it: no cron, no webhook,
 * and the gateway's `scheduled()` handler has no trigger configured. A person
 * connected Gmail and their mail never arrived. Google's push notifications
 * (`functions/googlePush.ts`) now bring a pass forward, but only by making a
 * connection due sooner; this sweep is still what claims it, and what notices
 * a notification that never came.
 *
 * **Five minutes because that is the floor**, not because every account is
 * polled that often. `syncIntervalMinutes` is per connection and defaults to
 * fifteen; the sweep starts a pass only where `now >= lastSyncAt + interval`,
 * which is how one fixed tick serves many different frequencies. Below five
 * the tick would be finer than the shortest interval anybody may choose, and
 * every extra tick is a transaction that reads an index to find nothing.
 *
 * And, as above: each run only touches connections nothing has written to in
 * fifteen minutes, so a pass that is still running is never overtaken by a
 * second one.
 */
/**
 * Re-probe a storage binding that predates a capability field.
 *
 * **The third job here that starts work rather than deleting it**, and the
 * second that reaches outside this database, so it owes both paragraphs.
 *
 * It holds no decision. `sweepUnprobedCapabilities` finds rows whose
 * `capabilities` is missing a field this deployment knows how to probe, and
 * `verifyStorageBinding` re-asks everything that could have changed since —
 * whether the binding still exists, whether its credential opens, what the
 * bucket actually enforces — at the moment it runs. This decides only *when
 * to look*, and each row stops matching as soon as it has been looked at.
 *
 * It does touch a customer's bucket: the probe writes and deletes objects
 * under `.context/`, never note surface, and cleans up after itself. It is the
 * same probe a reconnect runs and it carries no `structure`, so it cannot
 * scaffold. That is the honest cost, and it buys back a capability the
 * customer is paying for and cannot otherwise get: a binding verified before
 * 2026-09-12 carries no `conditionalDelete`, the gateway fails closed on an
 * absent field, and every move in that workspace refuses against an R2 bucket
 * that supports all of it.
 *
 * Hourly, matching the other repairs, and self-terminating — once every row
 * carries every field this costs one scan an hour and queues nothing.
 */
crons.interval(
  "re-probe unprobed storage capabilities",
  { hours: 1 },
  internal.functions.storage.sweepUnprobedCapabilities,
  {},
);

/*
 * No "sync due Google accounts" job: mail, calendar and chat are read from
 * Google when asked and never copied into notes (owner, 2026-10-21;
 * `docs/decisions/communications/live-not-copied.md`). The pass it started
 * (`googleSync.sweepDueGoogleSyncs`) is kept, unscheduled, so a kind can be
 * added back on purpose; `__tests__/copiesStopped.test.ts` fails if anything
 * schedules it again.
 *
 * The one exception: a person with the `mail.in-notes` feature flag gets their
 * Gmail copied again (owner, 2026-11-08; `lib/googleSync/mailCopy.ts`). Each
 * minute it starts a Gmail-only pass on their due connections, and nobody
 * else's; the pass asks the flag again before it opens a credential.
 */
crons.interval("copy mail into notes for flagged people", { minutes: 1 }, internal.functions.mailCopy.startFlagged, {});

/**
 * Custom domains: restart a check run whose next check went missing, re-read
 * live domains hourly, suspend and resume with payment, retry removals, and
 * release claims nobody ever verified. It chooses jobs and decides nothing
 * else; each job re-reads its row when it runs.
 */
crons.interval(
  "sweep custom domains",
  { minutes: 15 },
  internal.functions.customDomains.sweep,
  {},
);

/**
 * Feedback receipts past their thirty days. They hold ids and times only, and
 * are kept that long so a late retry is still recognised as the same report.
 * Each run takes a batch and queues the next itself while more remain.
 */
crons.interval(
  "purge expired feedback receipts",
  { hours: 1 },
  internal.functions.feedback.purgeExpiredFeedbackReceipts,
  {},
);

/**
 * Keep each `dual` workspace's object copy of its rows and access rules current (`functions/workspaceObjects.ts`):
 * pushed whole only when the object's digest or rules version is not Convex's. Convex decides access while a
 * workspace is `dual`; a workspace at `object` is never pushed from here.
 */
crons.interval("copy dual workspaces' rows into their objects", { minutes: 1 }, internal.functions.workspaceObjects.syncRows, {});

/**
 * Move every managed workspace onto its workspace object (`functions/workspaceObjectsMove.ts`; owner, 2026-11-20):
 * each one not wholly there and not tried within the hour gets a run that arms, copies, compares and switches it.
 * A bucket of the workspace's own is never moved.
 */
crons.interval("move workspaces onto their objects", { hours: 1 }, internal.functions.workspaceObjectsMove.sweep, {});

export default crons;
