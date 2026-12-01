/**
 * How much of Agent Mail's list is drawn: the newest `MAIL_ROWS` conversations first, and `MAIL_ROWS` more each time
 * the list is scrolled near its end. Every conversation the reader may see, up to 500, was drawn at once, each row with
 * its faces, and drawn again on every refresh (Dev, 2026-12-01: the mail page loads "super slow", "we're trying to load
 * every single mail or conversation there"). Pure: no React.
 */

import type { MailGroup } from "./model";

/** Rows drawn at first, and added each time the end of the list comes into view. */
export const MAIL_ROWS = 40;
/** How close to the list's end, in points, counts as at its end. */
export const MAIL_END_SLACK = 600;

/** `groups` cut to their first `rows` conversations in order, a group left out once it has none; and how many are left. */
export function firstRows(groups: readonly MailGroup[], rows: number): { groups: MailGroup[]; hidden: number } {
  const out: MailGroup[] = [];
  let left = Math.max(0, rows);
  let hidden = 0;
  for (const group of groups) {
    if (left === 0) {
      hidden += group.conversations.length;
      continue;
    }
    const shown = group.conversations.slice(0, left);
    hidden += group.conversations.length - shown.length;
    left -= shown.length;
    out.push(shown.length === group.conversations.length ? group : { ...group, conversations: shown });
  }
  return { groups: out, hidden };
}

/** Whether a scroll has brought the list's end within `MAIL_END_SLACK`. */
export function nearEnd(event: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } }): boolean {
  return event.contentOffset.y + event.layoutMeasurement.height >= event.contentSize.height - MAIL_END_SLACK;
}
