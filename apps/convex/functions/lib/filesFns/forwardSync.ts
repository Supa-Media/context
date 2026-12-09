/**
 * The forward sync pass for one Google connection — Gmail, Chat and Calendar.
 * The retired historical Gmail backfill's refusal is `gmailBackfillRefusal.ts`.
 *
 * Moved verbatim out of `functions/files.ts`. Every function here runs inside
 * the credential barrier `runFileOperation`, against the store it built, and
 * is reached from nowhere else.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { fnv1a64 } from "../../../../../packages/communications/src/anchors.js";
import {
  calendarDayNotePath,
  mergeEventCaches,
  projectDay,
  renderCalendarDay,
} from "../../../../../packages/communications/src/calendar/index.js";
import { syncCalendarAccount } from "../../../../mcp/src/communications/calendar-sync.js";
import {
  CalendarContributionIncompleteError,
  loadActiveCalendarContributions,
  loadCalendarContribution,
  persistCalendarContribution,
} from "../../../../mcp/src/communications/calendarContributionStore.js";
import { placeDayParts } from "../../../../mcp/src/communications/dayPlacement.js";
/*
 * The Gmail pipeline, imported rather than ported, for exactly the reason the
 * two imports above are: `apps/mcp` targets the Workers runtime, which is
 * Convex's runtime too, and this module takes its socket, its access token and
 * its store as parameters — it opens nothing itself.
 *
 * It came back with the forward sync loop. A later change removed the historical
 * backfill that used to import it and left the module reachable from nothing
 * at all, which is how a complete, fixture-tested mail pipeline sat in the
 * repository while connected mailboxes synced nothing.
 */
import {
  getProfileHistoryId,
  GmailApiError,
  openContactLookup,
  runIncrementalSync,
  writeContactDraft,
  writeDayPart,
} from "../../../../mcp/src/communications/gmailSync.js";
import {
  listMessagesPage,
  listSpacesPage,
} from "../../../../mcp/src/communications/googleChat/client.js";
import {
  ChatContributionIncompleteError,
  loadActiveChatContributions,
  persistChatContribution,
} from "../../../../mcp/src/communications/googleChat/contributionStore.js";
import {
  renderSharedGoogleChat,
  syncGoogleChat,
} from "../../../../mcp/src/communications/googleChat/sync.js";
import type { FileStore } from "../fileOps";
import { lookAtArrivals } from "../googleSync/mailArrivedLook";
import {
  CalendarCursorMissingError,
  CalendarTimezoneMismatchError,
  classifyForwardSyncError,
  ForwardSyncStorageError,
  accessTokenRefused,
  logForwardSyncFailure,
  type ForwardSyncJob,
  type ForwardSyncProduct,
  type ForwardSyncResult,
  timeoutFetch,
  writeSharedCalendarDay,
} from "./forwardSyncSupport";
import { GMAIL_PASS_HISTORY_PAGES, gmailDayStore, reconcileDays } from "./gmailDayStore";
import { failForwardSync, releaseForwardSync } from "./forwardSyncRecord";
import { runGmailRecentImport } from "./gmailRecentImport";
import { ensureGooglePush } from "../googlePush/ensure";
import type { RebuiltDay } from "../googleSync/passNote";

/* -------------------------------------------------------------------------- */
/*                    the forward sync pass, one connection                   */
/* -------------------------------------------------------------------------- */

async function runGoogleCalendarForwardSync(
  ctx: ActionCtx,
  store: FileStore,
  job: Extract<ForwardSyncJob, { kind: "run"; product: "calendar" }>,
  accessToken: string,
): Promise<ForwardSyncResult> {
  if (store.capabilities?.conditionalWrite !== true) {
    throw new ForwardSyncStorageError("calendar");
  }
  const calendarStore = store as unknown as Parameters<typeof persistCalendarContribution>[0]["store"];
  const previous = await loadCalendarContribution({
    store: calendarStore,
    sourceId: job.connectionId,
  });
  const now = new Date().toISOString();
  const provider = await syncCalendarAccount({
    connection: {
      workspaceId: "private",
      account: job.address,
      calendarId: "primary",
      timezone: previous?.timezone,
      destinationFolder: job.destinationFolder,
      accessToken,
      syncToken: job.syncToken ?? null,
      lastFullSyncDate: job.lastFullSyncDate ?? null,
      eventCache: previous?.eventCache ?? new Map(),
    },
    store: calendarStore,
    fetchImpl: timeoutFetch,
    now,
    materialize: false,
  });
  if (provider.skipped || !provider.syncToken || !provider.lastFullSyncDate) {
    throw new CalendarCursorMissingError();
  }

  await persistCalendarContribution({
    store: calendarStore,
    sourceId: job.connectionId,
    contribution: {
      account: job.address,
      timezone: provider.timezone,
      destinationFolder: job.destinationFolder,
      eventCache: provider.eventCache,
    },
  });
  const contributions = await loadActiveCalendarContributions({
    store: calendarStore,
    sourceIds: job.contributorSourceIds,
  });
  const timezones = new Set(contributions.map((contribution) => contribution.timezone));
  if (timezones.size !== 1) throw new CalendarTimezoneMismatchError();
  const timezone = contributions[0]!.timezone;
  const merged = mergeEventCaches(
    contributions.map((contribution) => contribution.eventCache),
  );
  const nonceSeed = fnv1a64(
    [...job.contributorSourceIds].map(String).sort().join("\0"),
  );

  let daysTouched = 0;
  let bytesWritten = 0;
  for (const date of provider.datesTouched) {
    const events = projectDay(merged, date);
    const path = calendarDayNotePath(
      { date },
      { folder: job.destinationFolder },
    );
    const text = events.length
      ? renderCalendarDay({
          date,
          timezone,
          events,
          nonce: `calendar:${nonceSeed}:${date}`,
          now,
          origin: "calendar-sync",
        })
      : null;
    const written = await writeSharedCalendarDay(store, path, text);
    if (written.wrote) {
      daysTouched += 1;
      bytesWritten += written.bytes;
    }
  }

  await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
    connectionId: job.connectionId,
    product: "calendar",
    status: "synced",
    calendarSyncToken: provider.syncToken,
    calendarLastFullSyncDate: provider.lastFullSyncDate,
    daysTouched,
    bytesWritten,
  });
  return {
    kind: "googleForwardSync",
    connectionId: job.connectionId,
    status: "synced",
    daysTouched,
    bytesWritten,
    cursorAdvanced: provider.syncToken !== job.syncToken,
    gapDetected: false,
    truncated: false,
  };
}

async function runGoogleChatForwardSync(
  ctx: ActionCtx,
  store: FileStore,
  job: Extract<ForwardSyncJob, { kind: "run"; product: "chat" }>,
  accessToken: string,
): Promise<ForwardSyncResult> {
  if (store.capabilities === undefined) {
    throw new ForwardSyncStorageError("chat");
  }
  // `FileStore` is the deliberately narrow view used by file operations and
  // omits `StoredObject.arrayBuffer`; every adapter returned by
  // `storeForBinding` implements the full ContextStore contract that the
  // shared communications helpers accept. Keep the cast at this one adapter
  // boundary rather than widening every ordinary file operation.
  const chatStore = store as unknown as Parameters<typeof writeContactDraft>[0];
  const result = await syncGoogleChat({
    listSpaces: ({ pageToken }: { pageToken?: string }) =>
      listSpacesPage({ fetchImpl: timeoutFetch, accessToken, pageToken }),
    listMessages: ({
      spaceName,
      sinceCreateTime,
      pageToken,
    }: {
      spaceName: string;
      sinceCreateTime: string;
      pageToken?: string;
    }) =>
      listMessagesPage({
        fetchImpl: timeoutFetch,
        accessToken,
        spaceName,
        sinceCreateTime,
        pageToken,
      }),
    connection: {
      account: job.address,
      nonceSeed: job.nonceSeed,
      cursors: job.cursors,
      spaceSettings: job.spaceSettings,
      destinationFolder: job.destinationFolder,
    },
  });

  /*
   * Commit this account's provider result before reading the shared view.
   * The manifest-last contribution store means an interrupted pass is never
   * visible as a complete account slice, and loading every active source
   * fails closed if a sibling has not completed its first pass yet.
   */
  await persistChatContribution({
    store: chatStore,
    sourceId: job.connectionId,
    contribution: result.contribution,
  });
  const contributions = await loadActiveChatContributions({
    store: chatStore,
    sourceIds: job.contributorSourceIds,
  });
  /*
    Placed against the bucket after rendering: a Chat day this workspace
    already holds a flat note for keeps it, and only a day never written
    before is filed under its month. `apps/mcp/src/communications/dayPlacement.js`
    holds the argument — a day that is regenerated on every pass and changes
    folders under itself exists twice, under one date.
  */
  const notes = await placeDayParts(
    chatStore,
    renderSharedGoogleChat({
      contributions,
      nonceSeed: job.workspaceNonceSeed,
    }),
  );

  let daysTouched = 0;
  let bytesWritten = 0;
  for (const part of notes) {
    const written = await writeDayPart(chatStore, part);
    if (written.wrote) {
      daysTouched += 1;
      bytesWritten += written.bytes;
    }
  }

  /*
   * Contacts are found by the identifiers on their pages, through one lookup
   * for the pass — the folder listed once, the page the owner moved or merged
   * written in place — and a page is created only for somebody the owner has
   * written to (`shouldCreateContactPage`).
   */
  const contacts = await openContactLookup(chatStore);
  for (const draft of result.contactDrafts) {
    const written = await writeContactDraft(chatStore, draft, {
      remainingQuotaBytes: Number.MAX_SAFE_INTEGER - bytesWritten,
      contacts,
    });
    if (written.quotaExceeded) {
      throw new Error("Google Chat Contact exceeded the bounded sync write budget");
    }
    if (written.wrote) bytesWritten += written.bytes;
  }
  /*
   * Then pages nobody has written to in a year go to the archive mirror,
   * with this pass's lookup and after its own drafts, so a message in this
   * pass keeps its page live. No decision is held here: each page is re-read
   * and re-checked against the wall clock immediately before it moves, and
   * `privacy.md` is read again for the move. Bounded, and it never throws —
   * see `sweepDormant` and `docs/decisions/communications/contacts-and-chat.md`.
   */
  await contacts.sweepDormant();
  await contacts.save();

  /*
   * The cursor is the commit record. It moves last, after the shared daily
   * notes and organic Contacts have all settled, so a failed write makes the
   * next pass ask Google the same question again instead of losing content.
   */
  await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
    connectionId: job.connectionId,
    product: "chat",
    status: "synced",
    chatCursors: result.cursors,
    daysTouched,
    bytesWritten,
  });
  return {
    kind: "googleForwardSync",
    connectionId: job.connectionId,
    status: "synced",
    daysTouched,
    bytesWritten,
    cursorAdvanced: JSON.stringify(result.cursors) !== JSON.stringify(job.cursors),
    gapDetected: false,
    truncated: false,
  };
}

/**
 * ONE FORWARD PASS: advance this connection's cursor, write whatever changed.
 *
 * Forward-only, bar one first-connect import (`gmailRecentImport.ts`). Three shapes:
 *
 *  - **No cursor yet.** The connection was bound before a baseline could be
 *    read, so one is taken now from `users.getProfile` and stored. Nothing is
 *    fetched: forward-only means the mail from before this moment is not this
 *    loop's to collect.
 *  - **A cursor.** `history.list` from it, rebuild every day a changed message
 *    landed on from Gmail's live state, store the new cursor.
 *  - **An expired cursor.** Gmail's 404 comes back as `gapDetected` rather
 *    than an error. The documented recovery was a reconcile over the backfill
 *    window, which forward-only does not have — so the cursor is re-baselined
 *    and the gap is recorded on the row as a failure a person can read.
 *
 * **The cursor is never advanced past mail that was not written.** A quota
 * ceiling reached mid-pass, or anything thrown, leaves `historyId` exactly
 * where it was, so the next pass asks Gmail the same question again. Advancing
 * it would be the one bug in this file that loses somebody's mail silently.
 */
export async function runGoogleForwardSync(
  ctx: ActionCtx,
  store: FileStore,
  job: Extract<ForwardSyncJob, { kind: "run" }>,
): Promise<ForwardSyncResult> {
  try {
    /*
     * Inside the try, deliberately. Minting can *throw* as well as answer
     * `null` — a deployment with no Google client id configured, an envelope
     * that will not open — and a throw that escapes this function leaves the
     * scheduler holding the failure and the row holding its claim, so the
     * connection goes quiet for fifteen minutes with nothing on it to say why.
     */
    const minted = await ctx.runAction(internal.functions.googleConnect.mintGoogleAccessTokenOutcome, { role: "agent" as const,
      connectionId: job.connectionId,
    });
    if (minted.kind === "unavailable") {
      // Google's token endpoint did not answer (5xx, 429, a timeout). That is
      // Google's to fix and lifts by itself, so it backs this product off on
      // its own ladder and never tells the person to reconnect.
      return await failForwardSync(
        ctx,
        job.connectionId,
        "GOOGLE_UNAVAILABLE",
        "Google could not renew this account's access just now. The next scheduled pass will try again.",
        job.product,
      );
    }
    if (minted.kind !== "minted") {
      // `mintGoogleAccessToken` has already marked the row
      // `reconnect_required` if Google refused the grant outright; this
      // records the pass itself.
      return await failForwardSync(
        ctx,
        job.connectionId,
        "GOOGLE_RECONNECT_REQUIRED",
        "Google needs to be reconnected before this mailbox can sync.",
        job.product,
      );
    }

    const result = await runMintedPass(ctx, store, job, minted.accessToken);
    // A product that just synced keeps its push watch alive with the same
    // token; `ensureGooglePush` never throws, so it is never this pass's failure.
    if (result.status === "synced") {
      const { connectionId, product } = job;
      await ensureGooglePush(ctx, { connectionId, product, accessToken: minted.accessToken, fetchImpl: timeoutFetch });
    }
    return result;
  } catch (error) {
    return await forwardSyncFailed(ctx, job, error);
  }
}

async function runMintedPass(
  ctx: ActionCtx,
  store: FileStore,
  job: Extract<ForwardSyncJob, { kind: "run" }>,
  accessToken: string,
): Promise<ForwardSyncResult> {
  if (job.product === "chat") return await runGoogleChatForwardSync(ctx, store, job, accessToken);
  if (job.product === "calendar") return await runGoogleCalendarForwardSync(ctx, store, job, accessToken);
  // An opened day is rewritten through its collaboration document, or the next read undoes it.
  const days = gmailDayStore(store, job.destinationFolder);
  if (job.recentImport === true) return await runGmailRecentImport(ctx, days, job, accessToken);

  // An empty cursor is no cursor: `getProfileHistoryId` answers "" when
  // Google gives none, and "" handed to `history.list` is a 400 every pass.
  if (!job.historyId) {
    const historyId = await getProfileHistoryId({ fetchImpl: timeoutFetch, accessToken });
    await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: job.connectionId,
      status: "synced",
      // Nothing stored rather than "": the next pass asks for a baseline again.
      historyId: historyId || undefined,
      daysTouched: 0,
      bytesWritten: 0,
      // A cursor, not a sync: this pass read no mail, and the console must
      // be able to say so rather than showing a mailbox that looks current.
      baseline: true,
    });
    return {
      kind: "googleForwardSync",
      connectionId: job.connectionId,
      status: "synced",
      daysTouched: 0,
      bytesWritten: 0,
      cursorAdvanced: true,
      gapDetected: false,
      truncated: false,
    };
  }

  const result = await runIncrementalSync({
    store: days,
    fetchImpl: timeoutFetch,
    accessToken,
    mailboxSlug: job.mailboxSlug,
    address: job.address,
    folders: job.folders,
    startHistoryId: job.historyId,
    folder: job.destinationFolder,
    reconcileDates: [...reconcileDays(Date.now()), ...(job.repairDays ?? [])],
    maxHistoryPages: GMAIL_PASS_HISTORY_PAGES,
    // The same nonce the backfill used, so a day rewritten by either path
    // keeps its message anchors — see `packages/communications/src/note.js`.
    nonce: `gmail:${job.connectionId}`,
    /*
     * NO `now`, AND THAT IS THE WHOLE POINT OF A LOOP THAT REPEATS.
     *
     * `renderDay` defaults `updated` to the latest message's own `sentAt`
     * precisely so that re-rendering an unchanged day is byte-identical, and
     * `syncOneDay` passes any `now` straight to it. The backfill, since removed,
     * passed a wall clock, survivable for a one-shot import and not for a
     * pass every few minutes: every touched day would get a new `updated`, a
     * new write and a new etag, forever.
     * Attachment retention is measured against a real wall clock inside
     * `syncOneDay` regardless, so nothing here loses a clock it needed.
     */
    quotaBytes: job.quotaBytes,
    bytesAlreadyUsed: job.bytesAlreadyUsed,
    attachmentMode: job.attachmentMode,
    attachmentRetentionDays: job.attachmentRetentionDays,
    ...(job.mailArrived === true ? { arrivals: true } : {}),
  });

  if (result.gapDetected) {
    const historyId = await getProfileHistoryId({ fetchImpl: timeoutFetch, accessToken });
    await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: job.connectionId,
      status: "synced",
      historyId: historyId || undefined,
      daysTouched: 0,
      bytesWritten: 0,
      gapDetected: true,
      // Re-baselining reads nothing either, for the same reason.
      baseline: true,
    });
    return {
      kind: "googleForwardSync",
      connectionId: job.connectionId,
      status: "synced",
      daysTouched: 0,
      bytesWritten: 0,
      cursorAdvanced: true,
      gapDetected: true,
      truncated: false,
    };
  }

  if (result.quotaExceeded) {
    // The days it did rebuild before the cap, logged as on a finished pass.
    logGmailDayQueries(job.connectionId, result.days ?? []);
    // Whatever was written stays written and is counted; the cursor does
    // not move, so the days this pass could not afford are asked for again
    // once the connection has room.
    await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: job.connectionId,
      status: "failed",
      daysTouched: result.daysTouched.length,
      bytesWritten: result.bytesWritten,
      errorCode: "MAIL_QUOTA_EXCEEDED",
      error: "This connection reached its storage quota before the pass finished.",
    });
    return {
      kind: "googleForwardSync",
      connectionId: job.connectionId,
      status: "failed",
      daysTouched: result.daysTouched.length,
      bytesWritten: result.bytesWritten,
      cursorAdvanced: false,
      gapDetected: false,
      truncated: result.truncated === true,
      errorCode: "MAIL_QUOTA_EXCEEDED",
    };
  }

  if (result.truncated === true && result.historyId === undefined) {
    /*
     * PAGED, BUT WITH NO SAFE PLACE TO RESUME.
     *
     * Gmail may return pages that contain no records for the requested
     * `messageAdded` history type while still returning a next page token.
     * If fifty such pages exhaust this pass's bound, there is no history
     * record id to persist. Marking the row as catching up would leave the
     * cursor unchanged and make the next sweep repeat the exact same fifty
     * pages forever. Fail visibly and honor the retry ladder instead.
     */
    await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
      connectionId: job.connectionId,
      status: "failed",
      daysTouched: result.daysTouched.length,
      bytesWritten: result.bytesWritten,
      errorCode: "GOOGLE_SYNC_NO_RESUME_CURSOR",
      error: "Google returned more mailbox history but no safe resume point. The next scheduled pass will try again.",
    });
    return {
      kind: "googleForwardSync",
      connectionId: job.connectionId,
      status: "failed",
      daysTouched: result.daysTouched.length,
      bytesWritten: result.bytesWritten,
      cursorAdvanced: false,
      gapDetected: false,
      truncated: true,
      errorCode: "GOOGLE_SYNC_NO_RESUME_CURSOR",
    };
  }

  /*
   * A WALK THAT RAN OUT OF PAGES IS NOT A FINISHED SYNC.
   *
   * `history.list` hands back the mailbox's *current* head on every page, so
   * a truncated walk that stored it would say "caught up" while holding only
   * the first pages — and everything behind them would be skipped forever,
   * with no gap signalled and the row reading `active`. `runIncrementalSync`
   * reports the truncation and offers the last record it actually walked
   * instead; the cursor moves there, and `catchUp` keeps this connection due
   * so the next pass drains further rather than waiting out its interval.
   */
  const truncated = result.truncated === true;
  const rebuilt: RebuiltDay[] = result.days ?? [];
  logGmailDayQueries(job.connectionId, rebuilt);
  // Tex's look-ahead (`lib/texMailArrived.ts`): only when the job asked, after the mail is copied, never failing the pass.
  const arrived =
    job.mailArrived === true && (result.arrivals?.length ?? 0) > 0
      ? await lookAtArrivals({ fetchImpl: timeoutFetch, accessToken }, result.arrivals!)
      : [];
  await ctx.runMutation(internal.functions.googleSync.recordGoogleForwardSyncPass, {
    connectionId: job.connectionId,
    status: "synced",
    historyId: result.historyId,
    daysTouched: result.daysTouched.length,
    bytesWritten: result.bytesWritten,
    catchUp: truncated,
    ...(job.repairDays === undefined ? {} : { repairedDays: job.repairDays }),
    ...(arrived.length > 0 ? { arrived } : {}),
    // Each rebuilt day's message count and where its note went, so a day that
    // came back empty or was filed flat is named on the row, not silent.
    days: rebuilt.map((day) => ({
      date: day.date,
      messageCount: day.messageCount,
      path: day.path,
      flat: day.flat,
      named: day.named,
      ...(typeof day.query === "string" ? { query: day.query } : {}),
      ...(day.attachmentsCapped ? { attachmentsCapped: day.attachmentsCapped } : {}),
    })),
  });
  return {
    kind: "googleForwardSync",
    connectionId: job.connectionId,
    status: "synced",
    daysTouched: result.daysTouched.length,
    bytesWritten: result.bytesWritten,
    cursorAdvanced: result.historyId !== undefined,
    gapDetected: false,
    truncated,
  };
}

/**
 * One structured line per rebuilt Gmail day: the exact search it was listed
 * with and what came back, so a pass that wrote nothing says why in the logs.
 * The query holds folders and UTC day bounds only; no address, path or content.
 */
export function logGmailDayQueries(connectionId: string, days: readonly RebuiltDay[]): void {
  for (const day of days) {
    console.log(
      JSON.stringify({
        event: "google.gmail_day_query",
        connectionId,
        date: day.date,
        query: day.query,
        messageCount: day.messageCount,
        named: day.named,
        wroteNote: day.path !== null,
        flat: day.flat,
        attachmentsCapped: day.attachmentsCapped ?? 0,
      }),
    );
  }
}

async function forwardSyncFailed(
  ctx: ActionCtx,
  job: Extract<ForwardSyncJob, { kind: "run" }>,
  error: unknown,
): Promise<ForwardSyncResult> {
  // The first account in a multi-account workspace can finish before a
  // sibling has ever stored its contribution. That is an expected warm-up
  // state, not an outage: keep this account's cursor in place, release the
  // claim, and let the sibling's own due pass fill the missing slice.
  if (
    error instanceof ChatContributionIncompleteError ||
    error instanceof CalendarContributionIncompleteError
  ) {
    return await releaseForwardSync(
      ctx,
      job.connectionId,
      job.product === "calendar"
        ? "CALENDAR_WAITING_FOR_ACCOUNT"
        : "CHAT_WAITING_FOR_ACCOUNT",
      job.product,
    );
  }
  const { code, message, reason, call, retryAfterAt } = classifyForwardSyncError(error);
  logForwardSyncFailure(job, code, error);
  // Google refused the access token itself: forget it, so the next pass
  // mints a fresh one rather than reusing the refused one until it expires.
  if (accessTokenRefused(error)) {
    await ctx.runMutation(internal.functions.googleConnect.dropCachedAccessToken, { connectionId: job.connectionId });
  }
  const detail = { errorReason: reason, errorCall: call, errorRetryAfterAt: retryAfterAt };
  return await failForwardSync(ctx, job.connectionId, code, message, job.product, detail);
}
