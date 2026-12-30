/**
 * Where Agent Mail's chat list and topics column were scrolled to before a switch to Notes, while the flag is on
 * (SUPA-527): kept per place and per rows it shows, so a list whose rows changed opens at its top.
 */

import { useEffect, useMemo, useRef } from "react";
import type { ScrollView } from "react-native";
import type { PageReturn } from "../../pageReturnMemory";
import type { Place } from "./address";
import type { ClosedAsks } from "./closed";
import type { ChatThreads, HeldAsks, Listed } from "./held";
import type { ChatRow, MailView } from "./types";

/** A scroller's remembered place: where it starts and where it is kept as it scrolls. */
export interface ScrollMemory {
  start: number;
  keep(y: number): void;
}

export function useMailScrolls({
  keep, view, list, place, threads, doneOn, asks, closed,
}: {
  keep: PageReturn | null;
  view: MailView;
  list: Listed<ChatRow>;
  place: Place;
  threads: ChatThreads | undefined;
  doneOn: boolean;
  asks: HeldAsks;
  closed: ClosedAsks;
}): { listScroll: ScrollMemory | null; topicScroll: ScrollMemory | null; topicRef: { current: ScrollView | null }; topicStartAt: { x: number; y: number } } {
  const rows = list.rows;
  const listScroll = useMemo(() => {
    if (keep === null) return null;
    const key = `mail:list:${view}`;
    const stamp = `${view}:${rows?.length ?? 0}:${rows?.[0]?.chat ?? ""}:${rows?.[0]?.last_at ?? ""}`;
    return { start: keep.scroll(key, stamp) ?? 0, keep: (y: number) => keep.keepScroll(key, y, stamp) };
  }, [keep, view, rows]);
  const identity = place?.kind === "chat" ? `chat:${place.chat}` : (place?.kind ?? "home");
  const stamp =
    place?.kind === "chat"
      ? `chat:${threads?.open.rows?.[0]?.thread ?? ""}:${threads?.open.rows?.length ?? 0}:${threads?.closedCount ?? 0}:${doneOn}`
      : place?.kind === "asks"
        ? `asks:${asks.counts?.you ?? -1}:${asks.counts?.directs ?? -1}:${asks.counts?.team ?? -1}`
        : place?.kind === "closed"
          ? `closed:${closed.rows?.length ?? 0}:${closed.rows?.[0]?.ask ?? ""}`
          : `other:${place?.kind ?? "home"}`;
  const topicScroll = useMemo(() => {
    if (keep === null) return null;
    const key = `mail:topics:${identity}`;
    return { start: keep.scroll(key, stamp) ?? 0, keep: (y: number) => keep.keepScroll(key, y, stamp) };
  }, [keep, identity, stamp]);
  const topicRef = useRef<ScrollView | null>(null);
  const startAt = useRef<{ x: number; y: number } | null>(null);
  if (startAt.current === null) startAt.current = { x: 0, y: topicScroll?.start ?? 0 };
  const shown = useRef(identity);
  useEffect(() => {
    if (shown.current === identity) return;
    shown.current = identity;
    const y = topicScroll?.start ?? 0;
    if (y > 0) topicRef.current?.scrollTo({ y, animated: false });
  }, [identity, topicScroll]);
  return { listScroll, topicScroll, topicRef, topicStartAt: startAt.current };
}
