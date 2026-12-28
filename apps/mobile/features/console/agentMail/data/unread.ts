/** Marking a topic read or unread in what the page holds, so it shows at once and the server's answer changes nothing. */

import type { ChatRow, ThreadRow } from "./types";

export const NOT_UNREAD = "That didn’t mark as unread. Try again in a moment.";

/** This thread with its mark set; any other as it is. */
export const markedAs =
  (thread: string, unread: boolean) =>
  <T extends ThreadRow>(each: T): T => (each.thread === thread && each.unread !== unread ? { ...each, unread } : each);

/** A chat with one more unread topic in it. */
export const oneMore = (row: ChatRow): ChatRow => ({ ...row, unread: true, ...(row.unread_count === undefined ? {} : { unread_count: row.unread_count + 1 }) });

/** A chat with one topic read. `allRead` answers for a row that has no count. */
export const oneLess = (row: ChatRow, allRead: boolean): ChatRow => {
  if (row.unread_count === undefined) return allRead ? { ...row, unread: false } : row;
  const left = Math.max(0, row.unread_count - 1);
  return { ...row, unread: left > 0, unread_count: left };
};
