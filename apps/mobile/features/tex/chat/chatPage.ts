import { createContext, useContext, useEffect, useState } from "react";
import { onReturnToApp } from "../../app/returnToApp";
import type { TimelineApprovals } from "./approvalTimeline";
import { isPending, openAskRow, type ChatLine } from "./appChatGateway";

/**
 * Whether the chat is a page of the phone rather than a panel beside something else (the mock approved on 2026-12-24):
 * Tex's words stand on the page with no bubble round them, words are 16, and the box is a round one with its own Send.
 */
export const ChatOnPage = createContext(false);
export const useChatOnPage = (): boolean => useContext(ChatOnPage);

/** Quiet for this long and what is said next is a new talk. */
export const TALK_GAP_MS = 60 * 60_000;

/**
 * There is one chat with Tex, the same as the person's texts, and it never ends. The phone's Tex tab opens on the talk
 * going on now, if there is one, and on a greeting if there is not: this is where that talk begins in `lines`, which is
 * past the last of them when nothing has been said for a while. A text still being answered is always part of it.
 */
export function talkFrom(lines: readonly ChatLine[], now: number, busy: boolean): number {
  let from = beingAnswered(lines, busy);
  let later = from < lines.length ? lines[from]!.at : now;
  while (from > 0 && later - lines[from - 1]!.at < TALK_GAP_MS) {
    from -= 1;
    later = lines[from]!.at;
  }
  return from;
}

/** Where a new talk begins: after everything said, except a text that Tex has yet to answer. */
export function beingAnswered(lines: readonly ChatLine[], busy: boolean): number {
  const waits = lines.findIndex(isPending);
  let from = waits === -1 ? lines.length : waits;
  // Tex can say half of an answer and go on working on the rest, so what it answers is over that.
  if (busy && waits === -1 && lines.some((line) => line.who === "me")) while (lines[from - 1]!.who === "tex") from -= 1;
  if (busy || waits !== -1) while (from > 0 && lines[from - 1]!.who === "me") from -= 1;
  return from;
}

/** Which part of the chat is on screen. */
export interface Talk {
  /** Counts the times a new talk was begun with the New key. */
  begun: number;
  /** Everything said, earlier talks with it. */
  whole: boolean;
}

/** Where the talk on screen was cut from the rest, kept by name because lines go on arriving. */
interface Cut {
  begun: number;
  opened: number;
  /** The last line that is not part of it; `null` when they all are. Never one still on its way, whose id changes. */
  before: string | null;
  /** A question of Tex's from before it that still waited then, kept in view with its keys. */
  ask: string | null;
  /** The approvals already answered by then. */
  decided: ReadonlySet<string>;
}

const lineKey = (line: ChatLine): string => (isPending(line) ? line.localId : line.id);

/** The lines and the approvals of the talk on screen. With no `talk`, all of them. */
export function useTalk<A extends TimelineApprovals>({ lines, approvals, talk, listed, busy, active }: { lines: readonly ChatLine[]; approvals: A | undefined; talk: Talk | undefined; listed: boolean; busy: boolean; active: boolean }): { lines: readonly ChatLine[]; approvals: TimelineApprovals | undefined } {
  const [cut, setCut] = useState<Cut | null>(null);
  // Counts the times the tab was come back to, from another or from another app: by then the talk may be over.
  const [opened, setOpened] = useState(0);
  const cuts = talk !== undefined;
  useEffect(() => {
    if (!cuts || !active) return undefined;
    setOpened((was) => was + 1);
    return onReturnToApp(() => setOpened((was) => was + 1));
  }, [cuts, active]);
  if (talk === undefined) return { lines, approvals };
  if (listed && (cut === null || cut.begun !== talk.begun || cut.opened !== opened)) {
    const fresh = cut !== null && cut.begun !== talk.begun;
    const now = Date.now();
    const from = fresh ? beingAnswered(lines, busy) : talkFrom(lines, now, busy);
    // Come back to in time, it is the talk that was left, however it was begun; later, only what has been said lately.
    if (cut !== null && !fresh && (lines.length === 0 || from <= cutAt(lines, cut.before))) setCut({ ...cut, opened });
    else {
      const ask = openAskRow(lines);
      setCut({
        begun: talk.begun,
        opened,
        before: from === 0 ? null : lineKey(lines[from - 1]!),
        ask: ask !== null && lines.indexOf(ask) < from ? ask.id : null,
        decided: new Set(approvals?.decided.map((each) => each.approval.id)),
      });
    }
  }
  if (talk.whole) return { lines, approvals };
  if (cut === null) return { lines: NONE, approvals: undefined };
  return { lines: linesOf(lines, cut), approvals: approvals && { items: approvals.items, busyId: approvals.busyId, decided: approvals.decided.filter((each) => !cut.decided.has(each.approval.id)) } };
}

/** The first line after the cut. */
export const cutAt = (lines: readonly ChatLine[], before: string | null): number => (before === null ? 0 : lines.findIndex((line) => lineKey(line) === before) + 1);

/** The lines after the cut, with the question that still waited over them. */
export function linesOf(lines: readonly ChatLine[], { before, ask }: Pick<Cut, "before" | "ask">): readonly ChatLine[] {
  const from = cutAt(lines, before);
  const kept = ask === null ? undefined : lines.slice(0, from).find((line) => lineKey(line) === ask);
  const after = from === 0 ? lines : lines.slice(from);
  return kept === undefined ? after : [kept, ...after];
}

const NONE: readonly ChatLine[] = [];
