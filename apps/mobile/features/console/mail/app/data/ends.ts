/**
 * How the reader may end a thread or an ask (SUPA-493, `docs/decisions/note-mail-four-messages.md`). Only whoever asked
 * closes an ask: they accept its answer, or take it back before there is one. Whoever owes it answers, or says they
 * can't. "done" puts away what nobody owes anything in, and an ask made on a page. Pure.
 */

import type { IconName } from "../../../../design/components/icons/names";
import type { AskRow, OneThread, ThreadRow } from "./types";

export const ENDS = ["accept", "take_back", "cant", "done"] as const;
export type Ends = (typeof ENDS)[number];

interface Said {
  label: string;
  /** None says "can't" without also saying done or close. */
  icon: IconName | null;
  /** While it is on its way, and once it is there. */
  going: string;
  did: string;
  /** After a topic's name, where the server would not. */
  not: string;
}
export const END_WORDS: Readonly<Record<Exclude<Ends, "cant">, Said & { icon: IconName }> & { cant: Said }> = {
  accept: { label: "Accept", icon: "check", going: "Accepting it.", did: "Accepted.", not: "isn’t accepted" },
  take_back: { label: "Take it back", icon: "undo", going: "Taking it back.", did: "Taken back.", not: "isn’t taken back" },
  cant: { label: "Can’t do this", icon: null, going: "Sending your answer.", did: "Sent.", not: "wasn’t answered" },
  done: { label: "Mark done", icon: "check", going: "Marking it done.", did: "Done.", not: "isn’t marked done" },
};

/** Null where it is somebody else's to end. An answer from before the reads said is anyone's to put away. */
export const endsOfThread = (row: Pick<ThreadRow, "state" | "ends">): Ends | null => (row.state === "closed" ? null : row.ends === undefined ? "done" : row.ends);

/** The same for the open thread, which the reader may also not be allowed to write in. */
export const endsOfOpen = (thread: OneThread | null): Ends | null => (thread?.may_close === true ? endsOfThread(thread) : null);

export function endsOfAsk(ask: AskRow, me: string): Ends | null {
  if (ask.settles === false) return null;
  if (ask.escalatedToMe && !ask.approval) return "done";
  // One answered waits on whoever asked, who alone accepts it.
  if (ask.waiting_on !== me) return ask.answer === undefined && ask.from === me && ask.thread !== null ? "take_back" : null;
  if (ask.answer !== undefined) return "accept";
  // A line of a page, or a page given to somebody, has nowhere to answer: it is done, or it isn't yet.
  return ask.by == null ? "cant" : "done";
}

/** What the server keeps as the reason of an ask ended without one. */
export const PLAIN_REASON: Readonly<Partial<Record<Ends, string>>> = { accept: "Accepted", take_back: "Not needed any more" };
