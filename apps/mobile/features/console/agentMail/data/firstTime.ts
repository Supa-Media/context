/** Whether the reader has nobody here yet, for the screen that asks who they want to talk to (board 15). */

import { useEffect } from "react";
import type { MailState } from "./held";
import type { MailStore } from "./store";

/** Nobody: no chat, not even one with a bot not written to yet, and nothing waiting. Only a full answer says so, never a saved or a missing one. */
export function nobodyYet(state: MailState, offline: boolean, prompts: number): boolean {
  const { inbox } = state.chats;
  const { sections } = state.asks;
  return !offline && !state.updating && !inbox.loading && !inbox.failed && inbox.rows?.length === 0 && state.pins.length === 0 && prompts === 0 && sections !== null && Object.values(sections).every((rows) => rows.length === 0);
}

/** `team`: others have mail here the reader may look at, so the way to it stays. Read once there is nobody. */
export function useFirstTime(store: MailStore, state: MailState, offline: boolean, prompts: number): { nobody: boolean; team: boolean } {
  const nobody = nobodyYet(state, offline, prompts);
  const unread = nobody && state.chats.team.rows === null;
  useEffect(() => {
    if (unread) void store.readChats("team");
  }, [store, unread]);
  return { nobody, team: (state.chats.team.rows?.length ?? 0) > 0 };
}
