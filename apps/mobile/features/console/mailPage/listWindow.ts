/**
 * How much of Agent Mail's list is drawn: the newest `MAIL_ROWS` rows (conversations and comments) first, and `MAIL_ROWS` more each time
 * the list is scrolled near its end. Every conversation the reader may see, up to 500, was drawn at once, each row with
 * its faces, and drawn again on every refresh (Dev, 2026-12-01: the mail page loads "super slow", "we're trying to load
 * every single mail or conversation there"). Pure: no React.
 */

import type { InboxGroup } from "./inboxList";

/** Rows drawn at first, and added each time the end of the list comes into view. */
export const MAIL_ROWS = 40;
/** How close to the list's end, in points, counts as at its end. */
export const MAIL_END_SLACK = 600;

/** `groups` cut to their first `rows` entries in order, a group left out once it has none; and how many are left. */
export function firstEntries(groups: readonly InboxGroup[], rows: number): { groups: InboxGroup[]; hidden: number } {
  const out: InboxGroup[] = [];
  let left = Math.max(0, rows);
  let hidden = 0;
  for (const group of groups) {
    const shown = group.entries.slice(0, left);
    hidden += group.entries.length - shown.length;
    left -= shown.length;
    if (shown.length > 0) out.push(shown.length === group.entries.length ? group : { ...group, entries: shown });
  }
  return { groups: out, hidden };
}

/** Whether a scroll has brought the list's end within `MAIL_END_SLACK`. */
export function nearEnd(event: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } }): boolean {
  return event.contentOffset.y + event.layoutMeasurement.height >= event.contentSize.height - MAIL_END_SLACK;
}
