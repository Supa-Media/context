/**
 * Agent Mail's list as entries: a conversation or a comment for you, each with its place in the selection, so the
 * All tab can hold both, newest first, under Today and Earlier (projects/doc-collaboration, part 1). Pure: no React.
 */

import { commentKey, commentsFor, dayGroupOf, type CommentInboxItem, type InboxTab } from "./commentInbox";
import { pinnedGroup, type Conversation, type MailGroup } from "./model";

export type InboxEntry =
  | { readonly kind: "mail"; readonly key: string; readonly at: string; readonly conversation: Conversation }
  | { readonly kind: "comment"; readonly key: string; readonly at: string; readonly item: CommentInboxItem };

export interface InboxGroup {
  readonly key: string;
  readonly title: string;
  readonly entries: readonly InboxEntry[];
}

export const mailEntry = (conversation: Conversation): InboxEntry => ({ kind: "mail", key: conversation.path, at: conversation.last?.at ?? "", conversation });
export const commentEntry = (item: CommentInboxItem): InboxEntry => ({ kind: "comment", key: commentKey(item), at: item.at, item });

/** The Mail tab's groups (`groupsFor`), as entries. */
export function fromMailGroups(groups: readonly MailGroup[]): InboxGroup[] {
  return groups.map((group) => ({ key: group.key, title: group.title, entries: group.conversations.map(mailEntry) }));
}

/** The All tab: the board pinned first, then every conversation and comment, newest first, under Today and Earlier. */
export function allGroups(conversations: readonly Conversation[], items: readonly CommentInboxItem[], now: number = Date.now()): InboxGroup[] {
  // The board is pinned above Today and Earlier (`model.ts`).
  const pinned = fromMailGroups(pinnedGroup(conversations.filter((each) => each.pinned === true)));
  const entries = [...conversations.filter((each) => each.pinned !== true).map(mailEntry), ...items.map(commentEntry)].sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  const today = entries.filter((each) => dayGroupOf(each.at, now) === "Today");
  const earlier = entries.filter((each) => dayGroupOf(each.at, now) !== "Today");
  const out: InboxGroup[] = [...pinned];
  if (today.length > 0) out.push({ key: "today", title: "Today", entries: today });
  if (earlier.length > 0) out.push({ key: "earlier", title: "Earlier", entries: earlier });
  return out;
}

/** The Comments and Subscribed tabs: one untitled group. */
export function commentGroups(tab: InboxTab, items: readonly CommentInboxItem[]): InboxGroup[] {
  const shown = commentsFor(tab, items).map(commentEntry);
  return shown.length === 0 ? [] : [{ key: tab, title: "", entries: shown }];
}
