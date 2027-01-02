/** Whether the reader has nobody here yet, for the screen that asks who they want to talk to (board 15). */

import { useEffect } from "react";
import type { MailState } from "./held";
import type { MailStore } from "./store";

/**
 * Nobody: no chat, not even one with a bot not written to yet, and nothing waiting. Only an answer says so, never a
 * saved copy or a read that failed; and once said it stays so while the list is read again, until somebody is there.
 */
export function nobodyYet(state: MailState, prompts: number): boolean {
  const { sections } = state.asks;
  return state.answered && state.chats.inbox.rows?.length === 0 && state.pins.length === 0 && prompts === 0 && sections !== null && Object.values(sections).every((rows) => rows.length === 0);
}

/** Whether there is anybody is still on its way, so neither this nor "All caught up" may be said. */
const findingOut = ({ answered, chats: { inbox } }: MailState, offline: boolean): boolean => !answered && !offline && !inbox.failed && (inbox.rows?.length ?? 0) === 0;

/** `team`: others have mail here the reader may look at, so the way to it stays. Read once there is nobody. */
export function useFirstTime(store: MailStore, state: MailState, offline: boolean, prompts: number): { nobody: boolean; finding: boolean; team: boolean } {
  const nobody = nobodyYet(state, prompts);
  const unread = nobody && state.chats.team.rows === null;
  useEffect(() => {
    if (unread) void store.readChats("team");
  }, [store, unread]);
  return { nobody, finding: findingOut(state, offline), team: (state.chats.team.rows?.length ?? 0) > 0 };
}
