/** Mute, and a whole chat marked unread, from the menus of the list and of an open topic. */

import type { MailStore } from "./store";
import type { ChatRow, MailApi, Muted } from "./types";
import { NOT_UNREAD } from "./unread";

export const NOT_MUTED = "That didn’t mute. Try again in a moment.";
export const NOT_UNMUTED = "That didn’t unmute. Try again in a moment.";

/** Said once it is done. */
export const MUTED = "Muted. What waits on you still shows.";
export const UNMUTED = "No longer muted.";

export interface QuietActs {
  /** Never shown as new for the reader, or shown again. Answers why not, or null. */
  mute(what: Muted, on: boolean): Promise<string | null>;
  /** Marks a chat unread by its newest topic that is still open. Answers why not, or null. */
  unread(row: ChatRow): Promise<string | null>;
}

/** A chat with mail in it can be muted; one not written in yet has nothing to be quiet about. */
export const mayQuiet = (row: ChatRow) => row.last_at !== "" && row.refused !== true;

/** `onScreen` is the open topic, left when it is the one marked unread: left open it would be read again at once. */
export const quietActs = (api: Pick<MailApi, "mute">, store: MailStore, onScreen: { thread: string | null; leave: () => void } | null = null): QuietActs => ({
  mute: async (what, on) => {
    const problem = await api.mute(what, on).catch(() => (on ? NOT_MUTED : NOT_UNMUTED));
    if (problem !== null) return problem;
    const { chats, threads } = store.get();
    await Promise.all([
      store.readChats("inbox", { live: true }),
      ...(chats.team.rows === null ? [] : [store.readChats("team", { live: true })]),
      ...(threads[what.chat] === undefined ? [] : [store.readThreads(what.chat)]),
      ...(what.thread === undefined ? [] : [store.retryThread(what.thread)]),
    ]);
    return null;
  },
  unread: async (row) => {
    if (store.get().threads[row.chat]?.open.rows == null) await store.readThreads(row.chat);
    const open = store.get().threads[row.chat]?.open.rows ?? null;
    if (open === null) return NOT_UNREAD;
    const newest = open.find((each) => !each.unread);
    if (newest === undefined) return open.length === 0 ? NOTHING_OPEN : null;
    const marked = store.unread(row.chat, newest.thread);
    if (onScreen?.thread === newest.thread) onScreen.leave();
    return await marked;
  },
});

/** Only an open topic can be new. */
export const NOTHING_OPEN = "Every topic here is done, so there’s nothing to mark as unread.";
