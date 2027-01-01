/** What a list of chats does with one: pins it, moves it into a section, mutes it, marks it unread; and the line that says what it did. */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, type StyleProp, type ViewStyle } from "react-native";
import { UndoLine } from "../../../../design/components/UndoLine";
import { NOT_MOVED, NOT_PINNED, NOT_UNPINNED, sectionsOf } from "../data/pins";
import { mayQuiet, type QuietActs } from "../data/quiet";
import { rowSays } from "../data/rowSays";
import type { ChatRow, PeopleMap } from "../data/types";
import { useSteady } from "../data/useSteady";
import { NameSection } from "./NameSection";

/** How long the line that says where a chat went stays (UI guide, 6 motion). */
const SAID_MS = 8_000;

export function useListActs({ pins, people, onPin, quiet, touch = false }: {
  /** The chats the reader pinned or put in a section. */
  pins: readonly ChatRow[];
  people: PeopleMap;
  /** Pinned, put in a section, or taken out of either; answers why not, where the server would not. */
  onPin: (row: ChatRow, on: boolean, section?: string) => Promise<string | null>;
  quiet: QuietActs;
  /** On a phone: what was done is always said, since the row may be off screen, and a line over the list can be put away. */
  touch?: boolean;
}) {
  const [said, setSaid] = useState<{ words: string; undo?: () => void } | null>(null);
  useEffect(() => {
    if (said?.undo === undefined) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const { pinned, sections } = useMemo(() => sectionsOf(pins), [pins]);
  // The same list until a section comes or goes, so a chat that moves draws no other row again.
  const held = sections.map(({ name }) => name).join("\n");
  const names = useMemo(() => (held === "" ? [] : held.split("\n")), [held]);
  const [naming, setNaming] = useState<{ row: ChatRow; byKey: boolean } | null>(null);
  const place = (each: ChatRow, on: boolean, byKey: boolean, section?: string) => {
    const was = pins.find((row) => row.chat === each.chat);
    // P puts a plain pin back. Out of a section it can't, so the line says what happened and takes it back.
    const words = section !== undefined ? `Moved to ${section}.` : was?.filed !== undefined ? (on ? `Pinned, and out of ${was.filed}.` : `Out of ${was.filed}.`) : !touch ? null : on ? "Pinned." : "Unpinned.";
    setSaid(words === null ? null : { words, undo: () => {
      setSaid(null);
      void onPin(each, was !== undefined, was?.filed).then((problem) => problem !== null && setSaid({ words: problem }));
    } });
    void onPin(each, on, section).then((problem) => problem !== null && setSaid({ words: (section !== undefined || was?.filed !== undefined) && (problem === NOT_PINNED || problem === NOT_UNPINNED) ? NOT_MOVED : problem }));
    if (byKey) focusChat(each.chat);
  };
  const pin = useSteady((each: ChatRow, byKey: boolean) => place(each, !pinned.some((row) => row.chat === each.chat), byKey));
  const move = useSteady((each: ChatRow, to: string | null, byKey: boolean) => place(each, to !== null, byKey, to ?? undefined));
  const mute = useSteady((each: ChatRow, byKey: boolean) => {
    const on = each.muted !== true;
    const tell = (words: string) => setSaid({ words, undo: () => {
      setSaid(null);
      void quiet.mute({ chat: each.chat }, !on).then((problem) => problem !== null && setSaid({ words: problem }));
    } });
    void quiet.mute({ chat: each.chat }, on).then((problem) => (problem !== null ? setSaid({ words: problem }) : tell(`${rowSays(each, people, false).name} is ${on ? "muted" : "no longer muted"}.`)));
    if (byKey) focusChat(each.chat);
  });
  const unread = useSteady((each: ChatRow) => void quiet.unread(each).then((problem) => setSaid(problem === null ? null : { words: problem })));
  const name = useSteady((each: ChatRow, byKey: boolean) => setNaming({ row: each, byKey }));
  /** What one chat's menu offers. */
  const menuOf = (row: ChatRow) => {
    const placed = pins.find((each) => each.chat === row.chat);
    const mine = placed?.filed;
    return {
      pinned: placed !== undefined && mine === undefined,
      onPin: (byKey: boolean) => pin(row, byKey),
      sections: { names, mine, onMove: (to: string | null, byKey: boolean) => move(row, to, byKey), onNew: (byKey: boolean) => name(row, byKey) },
      quiet: mayQuiet(row) ? { muted: row.muted === true, onMute: (byKey: boolean) => mute(row, byKey), onUnread: row.unread ? null : () => unread(row) } : undefined,
    };
  };
  /** What was just done, with its Undo, and the box that names a new section. */
  const foot = ({ style }: { style: StyleProp<ViewStyle> }): ReactNode => (
    <>
      {said === null ? null : <UndoLine message={said.words} onUndo={said.undo ?? (touch ? () => setSaid(null) : undefined)} undoLabel={said.undo === undefined ? "OK" : "Undo"} touch={touch} style={style} testID="agent-mail-pin-said" undoTestID="agent-mail-pin-undo" />}
      {naming === null ? null : (
        <NameSection
          chat={rowSays(naming.row, people, false).name}
          names={names}
          onName={(to) => {
            setNaming(null);
            place(naming.row, true, naming.byKey, to);
          }}
          onCancel={() => {
            setNaming(null);
            focusChat(naming.row.chat);
          }}
        />
      )}
    </>
  );
  /** Puts away what is said and asked, where the page is another chat's now. */
  const hush = useSteady(() => (setSaid(null), setNaming(null)));
  return { hush, pinned, sections, names, pin, move, mute, unread, name, menuOf, foot };
}

/** The keyboard goes with a chat it moved, once the chat is drawn in its new place. */
function focusChat(chat: string) {
  if (Platform.OS !== "web") return;
  requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>("[data-testid]")].find((each) => each.dataset.testid === `agent-mail-chat-${chat}`)?.focus());
}
