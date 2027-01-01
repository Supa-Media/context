/**
 * Where Agent Mail's chat list and topics column were scrolled to before a switch to Notes, while the flag is on
 * (SUPA-527): kept per place and per rows it shows, so a list whose rows changed opens at its top.
 */

import { useEffect, useMemo, useRef } from "react";
import type { ScrollView } from "react-native";
import type { PageReturn } from "../../../pageReturnMemory";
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
    // Rows not read yet are not an empty list: reading now would see an empty stamp and drop what was kept.
    if (keep === null || rows === null) return null;
    const key = `mail:list:${view}`;
    const stamp = `${view}:${rows.length}:${rows[0]?.chat ?? ""}:${rows[0]?.last_at ?? ""}`;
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
  // The rows the stamp is made of must be in before reading: an unloaded thread or closed list has an empty stamp
  // that does not match what was kept and would delete it instead of waiting.
  const topicReady =
    place === null || place.kind === "tex"
      ? true
      : place.kind === "chat"
        ? threads !== undefined && threads.open.rows !== null && (!doneOn || threads.closed.rows !== null)
        : place.kind === "asks"
          ? asks.counts !== null && asks.sections !== null
          : place.kind === "closed"
            ? closed.rows !== null
            : true;
  const topicScroll = useMemo(() => {
    if (keep === null || !topicReady) return null;
    const key = `mail:topics:${identity}`;
    return { start: keep.scroll(key, stamp) ?? 0, keep: (y: number) => keep.keepScroll(key, y, stamp) };
  }, [keep, identity, stamp, topicReady]);
  const topicRef = useRef<ScrollView | null>(null);
  // A place's offset is put back once, when both the handle and this place's rows are here; later refreshes of the
  // same place (a new stamp, a stale offset now 0) must not carry the page back to the top under the reader.
  const shown = useRef(identity);
  const restored = useRef(false);
  const startAt = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const seek = useRef(0);
  if (shown.current !== identity) {
    shown.current = identity;
    restored.current = false;
    startAt.current = { x: 0, y: 0 };
  }
  if (!restored.current && topicScroll !== null) {
    restored.current = true;
    const y = topicScroll.start;
    if (y > 0) {
      startAt.current = { x: 0, y };
      seek.current = y;
    }
  }
  useEffect(() => {
    const y = seek.current;
    if (y <= 0) return;
    seek.current = 0;
    topicRef.current?.scrollTo({ y, animated: false });
  }, [identity, topicScroll]);
  return { listScroll, topicScroll, topicRef, topicStartAt: startAt.current };
}
