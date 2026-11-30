/**
 * Whether a flagged mailbox is getting pushes that no copy pass serves.
 *
 * On 2026-11-29 a landed push stopped marking the mailbox pending, so
 * the one-minute `mailCopy.startFlagged` look never found it due and no mail
 * reached notes for hours, and nothing told anyone. A landed push leaves
 * `push.pending.gmail` set until a pass claims it (`lib/googlePush/pending.ts`),
 * so a mark at least `STALL_MS` old, with no pass started or finished in that
 * time, is a mailbox that got pushes and no copy pass for two hours.
 *
 * A pass that skipped (`googleSync.recordGoogleForwardSyncPass`, status
 * "skipped") keeps the mark, so a mailbox skipped for a reason a person must
 * clear (its AI consent, say) shows up here too, and the alert says which
 * reason the row recorded.
 *
 * Counts and our own reason codes only: the alert lands in a public issue, so
 * no id, address or timestamp leaves here.
 */

import type { Doc } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { listPushMailboxes } from "./mailboxes";

export const STALL_MS = 2 * 60 * 60 * 1000;

/** The reason a stalled mailbox is reported under when its row recorded none since the mark. */
export const NO_REASON_RECORDED = "NO_REASON_RECORDED";

/** Our reason codes are upper-case words; anything else is reported as "OTHER", never echoed. */
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

type Row = Pick<
  Doc<"googleConnections">,
  "push" | "syncStartedAt" | "lastSyncAt" | "lastSyncFailureAt" | "lastSyncFailureCode"
>;

/**
 * A pass that succeeds while leaving a day empty, flat or byte-capped (`gmail.lastPassNote`,
 * `lib/googleSync/passNote.ts`) is not stalled, so `isStalled` never sees it.
 * Its code is reported when it was recorded in the last `STALL_MS`, from a fixed set.
 */
export function dayNoteOf(row: Pick<Doc<"googleConnections">, "gmail">, now: number): string | undefined {
  const note = row.gmail?.lastPassNote;
  if (note === undefined || now - note.at >= STALL_MS) return undefined;
  return note.code === "GMAIL_DAY_EMPTY" || note.code === "GMAIL_DAY_BYTE_CAP" || note.code === "GMAIL_DAY_FLAT"
    ? note.code
    : undefined;
}

/** A push landed at least `STALL_MS` ago, is still unserved, and no pass has started or finished since `now - STALL_MS`. */
export function isStalled(row: Row, now: number): boolean {
  const markedAt = row.push?.pending?.gmail;
  if (markedAt === undefined || now - markedAt < STALL_MS) return false;
  const lastPass = Math.max(row.syncStartedAt ?? 0, row.lastSyncAt ?? 0);
  return lastPass < now - STALL_MS;
}

/**
 * Why a stalled row is stalled, as the row last said: its skip or failure code,
 * when that was recorded after the mark landed (an older one is about some
 * earlier problem and would mislead).
 */
export function stallReasonOf(row: Row): string {
  const markedAt = row.push?.pending?.gmail;
  const code = row.lastSyncFailureCode;
  if (markedAt === undefined || code === undefined) return NO_REASON_RECORDED;
  if (row.lastSyncFailureAt === undefined || row.lastSyncFailureAt < markedAt) return NO_REASON_RECORDED;
  return CODE.test(code) ? code : "OTHER";
}

export type StalledCounts = {
  flagged: number;
  stalled: number;
  reasons: Record<string, number>;
  /** Flagged mailboxes whose passes succeeded but left a day empty or flat in the last two hours, by code. */
  dayNotes: Record<string, number>;
};

/** How many flagged push mailboxes there are, how many are stalled, and the stalled ones' reasons. */
export async function stalledMailboxes(ctx: QueryCtx, now: number): Promise<StalledCounts> {
  const mailboxes = await listPushMailboxes(ctx);
  let stalled = 0;
  const reasons: Record<string, number> = {};
  const dayNotes: Record<string, number> = {};
  for (const { connectionId } of mailboxes) {
    const id = ctx.db.normalizeId("googleConnections", connectionId);
    const row = id === null ? null : await ctx.db.get(id);
    if (row === null) continue;
    const dayNote = dayNoteOf(row, now);
    if (dayNote !== undefined) dayNotes[dayNote] = (dayNotes[dayNote] ?? 0) + 1;
    if (!isStalled(row, now)) continue;
    stalled += 1;
    const reason = stallReasonOf(row);
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  return { flagged: mailboxes.length, stalled, reasons, dayNotes };
}
