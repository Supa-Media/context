import { v } from "convex/values";

/**
 * A Gmail pass that succeeded and still left a day where nobody will find it.
 *
 * On 2026-11-29 a mailbox's pass succeeded and rebuilt the day, and no note
 * existed at either the dated or the flat path. The row read healthy and
 * nothing said so. `runIncrementalSync` now reports each rebuilt day's message
 * count and where its note went; this turns that into one code on the row:
 *
 * - `GMAIL_DAY_EMPTY`: a day Gmail's history named came back from the day's
 *   own query with no messages, so no note was written. The history and the
 *   day query disagree (the folders, the day boundary, or a filter).
 * - `GMAIL_DAY_BYTE_CAP`: the connection's byte budget left a day's
 *   attachments metadata-only. The day-level cap fails the pass
 *   (`MAIL_QUOTA_EXCEEDED`); this one wrote the note and said nothing.
 * - `GMAIL_DAY_FLAT`: a day was filed at the flat path, not the dated tree.
 *   A repair day is exempt: an old day kept flat is placement working.
 *
 * Empty outranks the byte cap, which outranks flat. It is not a failure:
 * health, the failure fields and the schedule are untouched. A clean pass
 * does not clear it: the day it names is still missing, and the next quiet
 * pass (no new mail) rebuilds nothing that would show otherwise. It is the
 * last such pass seen, and the two-hour alert (`lib/gmailPush/stalled.ts`)
 * names one recorded in its window.
 *
 * `detail` is the pass's rebuilt days as Gmail saw them: the exact search
 * each was listed with and its count, so an empty day shows why. The query
 * holds the folders and the UTC day bounds only, never an address or content.
 */

export type PassNoteCode = "GMAIL_DAY_EMPTY" | "GMAIL_DAY_BYTE_CAP" | "GMAIL_DAY_FLAT";
export type PassNoteDetail = { query: string; messageCount: number };
export type PassNote = { code: PassNoteCode; at: number; days: number; detail?: PassNoteDetail[] };
export type RebuiltDay = {
  date: string;
  messageCount: number;
  path: string | null;
  flat: boolean;
  named: boolean;
  query?: string;
  attachmentsCapped?: number;
};

/** At most this many days' queries are kept on the row; a pass rebuilds a handful. */
export const PASS_NOTE_DETAIL_DAYS = 8;
/** A query longer than this is not one `buildDayQuery` wrote; it is cut, not stored whole. */
const QUERY_MAX = 300;

export function passNoteOf(
  previous: PassNote | undefined,
  days: readonly RebuiltDay[],
  repairedDays: readonly string[] | undefined,
  now: number,
): PassNote | undefined {
  const repaired = new Set(repairedDays ?? []);
  const empty = days.filter((day) => day.named && day.messageCount === 0).length;
  const capped = days.filter((day) => (day.attachmentsCapped ?? 0) > 0).length;
  const flat = days.filter((day) => day.flat && !repaired.has(day.date)).length;
  const code: PassNoteCode | undefined =
    empty > 0 ? "GMAIL_DAY_EMPTY" : capped > 0 ? "GMAIL_DAY_BYTE_CAP" : flat > 0 ? "GMAIL_DAY_FLAT" : undefined;
  // No day of this pass is noteworthy: the last one seen stands.
  if (code === undefined) return previous;
  const detail = dayQueriesOf(days);
  return {
    code,
    at: now,
    days: code === "GMAIL_DAY_EMPTY" ? empty : code === "GMAIL_DAY_BYTE_CAP" ? capped : flat,
    ...(detail.length === 0 ? {} : { detail }),
  };
}

/** Each rebuilt day's query and count, newest days last, bounded. */
export function dayQueriesOf(days: readonly RebuiltDay[]): PassNoteDetail[] {
  return days
    .filter((day): day is RebuiltDay & { query: string } => typeof day.query === "string")
    .slice(-PASS_NOTE_DETAIL_DAYS)
    .map((day) => ({ query: day.query.slice(0, QUERY_MAX), messageCount: day.messageCount }));
}

/**
 * Every Gmail day this pass rebuilt (`runIncrementalSync`'s `days`): how
 * many messages Gmail listed, where the note went (`null` for no note),
 * whether it was filed flat, and whether history named it. Read here to
 * set `gmail.lastPassNote`; the path is not stored.
 */
export const passDaysValidator = v.optional(
  v.array(
    v.object({
      date: v.string(),
      messageCount: v.number(),
      path: v.union(v.string(), v.null()),
      flat: v.boolean(),
      named: v.boolean(),
      /** The exact Gmail search the day was listed with: folders and UTC day bounds. */
      query: v.optional(v.string()),
      /** Attachments the byte budget left metadata-only. */
      attachmentsCapped: v.optional(v.number()),
    }),
  ),
);
