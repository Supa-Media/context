/**
 * Where this note's scroller was in this session, kept in memory across a switch to Mail (SUPA-527): read back only
 * while the note is still the text it was read on (`pageReturnMemory.ts` drops a stale offset), and put back once the
 * document is tall enough for it — on a phone by the page scroller's first content measurement, and on the web by the
 * editor itself (`liveEditorWeb/editorScroll.ts`).
 */

import { useEffect, useMemo, useRef } from "react";
import type { ScrollView } from "react-native";
import type { PageReturn } from "../../pageReturnMemory";
import type { EditorState } from "../editor";

export function useNoteScroll(
  pageReturn: PageReturn | null,
  state: EditorState,
  scroller: { current: ScrollView | null },
  compact: boolean,
): {
  noteScroll: { read(): number; keep(y: number): void } | null;
  onNoteHeight: ((height: number) => void) | null;
} {
  const scrollSlot = useRef({ key: null as string | null, stamp: "" });
  scrollSlot.current = {
    key: state.path === null ? null : `note:${state.path}`,
    stamp: `${state.etag ?? "new"}\u001f${state.baseline.length}`,
  };
  const noteScroll = useMemo(
    () =>
      pageReturn === null || state.path === null
        ? null
        : {
            read: () => {
              const { key, stamp } = scrollSlot.current;
              return key === null ? 0 : (pageReturn.scroll(key, stamp) ?? 0);
            },
            keep: (y: number) => {
              const { key, stamp } = scrollSlot.current;
              if (key !== null) pageReturn.keepScroll(key, y, stamp);
            },
          },
    [pageReturn, state.path],
  );
  const pending = useRef(0);
  useEffect(() => {
    pending.current = noteScroll?.read() ?? 0;
  }, [noteScroll]);
  const onNoteHeight = useMemo(
    () =>
      compact && noteScroll !== null
        ? (height: number) => {
            const y = pending.current;
            if (y <= 0 || height < y) return;
            pending.current = 0;
            scroller.current?.scrollTo({ y, animated: false });
          }
        : null,
    [compact, noteScroll, scroller],
  );
  return { noteScroll, onNoteHeight };
}
