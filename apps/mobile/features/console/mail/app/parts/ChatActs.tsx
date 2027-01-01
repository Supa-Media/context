/**
 * What can be done to a chat where it is listed: pinned to the top, or unpinned, or put in a section of the reader's. A pointer finds it in the row's three
 * dots, the keyboard with P on the chat, and a finger by holding it.
 */

import { useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View, type ViewStyle } from "react-native";
import { pageOnComputer } from "../../../../app/density";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { anchorFromEvent, measureAnchor } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { useColors } from "../../../../design/theme";
import { space } from "../../../../design/tokens";
import { liftTap } from "../../../files/liftTap";
import type { MenuItem } from "../../../files/menuItem";
import { LONG_PRESS_MS } from "../../../files/rowInteractionContract";
import { useMailLook } from "./look";

export interface Holds {
  /** A pointer is on it, or its menu is open: it is drawn as under a pointer. */
  over: boolean;
  /** The three dots show, over whatever is at the row's end. */
  dots: boolean;
  onLongPress?: () => void;
  delayLongPress?: number;
}

/** A chat nothing is done to where it is drawn. */
export const NOT_HELD: Holds = { over: false, dots: false };

/** The sections a chat can go in, and what is done with one. */
export interface SectionActs {
  names: readonly string[];
  /** The one this chat is in. */
  mine: string | undefined;
  /** Into this one, or with null out of the one it is in. */
  onMove: (name: string | null, byKey: boolean) => void;
  /** Into one it has yet to name. */
  onNew: (byKey: boolean) => void;
}

/** Mute, and marking the whole chat unread. */
export interface ChatQuiet {
  muted: boolean;
  onMute: (byKey: boolean) => void;
  /** Null where it is unread already. */
  onUnread: (() => void) | null;
}

type Item = "pin" | "unread" | "mute" | "section" | "section-new" | "section-none" | `in:${string}`;

/** Move to section: each of theirs, a new one, and out of the one it is in. */
const sectionItem = ({ names, mine }: SectionActs, color: string): MenuItem<Item> => ({
  id: "section",
  label: "Move to section",
  leading: <Icon name="folder" size={16} color={color} />,
  testID: "agent-mail-section",
  items: [
    ...names.map((name) => ({ id: `in:${name}` as const, label: name, checked: name === mine })),
    { id: "section-new", label: "New section", separatorBefore: names.length > 0, leading: <Icon name="plus" size={16} color={color} />, testID: "agent-mail-section-new" },
    ...(mine === undefined ? [] : [{ id: "section-none" as const, label: `Take out of ${mine}`, testID: "agent-mail-section-none" }]),
  ],
});

const quietItems = ({ muted, onUnread }: ChatQuiet, color: string): MenuItem<Item>[] => [
  ...(onUnread === null ? [] : [{ id: "unread" as const, label: "Mark as unread", leading: <Icon name="mail" size={16} color={color} />, testID: "agent-mail-chat-unread" }]),
  { id: "mute", label: muted ? "Unmute" : "Mute", leading: <Icon name={muted ? "bell" : "bellOff"} size={16} color={color} />, testID: "agent-mail-chat-mute" },
];

/** What can be done to one chat, as a menu: from its row in the list, and from the ••• over it on a phone. */
export function ChatMenu({ anchor, pinned, shortcut = false, byKey, onPin, sections, quiet, onDone, onDismiss }: {
  anchor: Anchor | undefined;
  pinned: boolean;
  /** P pins it from the keyboard here. */
  shortcut?: boolean;
  /** The keyboard opened it. */
  byKey: boolean;
  onPin: () => void;
  sections?: SectionActs;
  quiet?: ChatQuiet;
  /** Something other than the pin was picked, before it is done. */
  onDone: () => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  return (
    <Menu<Item>
      items={[{ id: "pin", label: pinned ? "Unpin" : "Pin to top", ...(shortcut ? { shortcut: "P" } : {}), leading: <Icon name="pin" size={16} color={colors.accent} />, testID: "agent-mail-pin" }, ...(sections === undefined ? [] : [sectionItem(sections, colors.accent)]), ...(quiet === undefined ? [] : quietItems(quiet, colors.accent))]}
      anchor={anchor}
      onSelect={(id) => {
        if (id === "pin") return onPin();
        onDone();
        if (id === "mute") quiet?.onMute(byKey);
        else if (id === "unread") quiet?.onUnread?.();
        else if (id === "section-new") sections?.onNew(byKey);
        else if (id === "section-none") sections?.onMove(null, byKey);
        else if (id.startsWith("in:") && id.slice(3) !== sections?.mine) sections?.onMove(id.slice(3), byKey);
      }}
      onDismiss={onDismiss}
    />
  );
}

export function ChatActs({ chat, name, pinned, onPin, sections, quiet, dots, children }: {
  chat: string;
  name: string;
  pinned: boolean;
  /** `byKey`: with P, or from a menu the keyboard opened, so the keyboard goes with the chat to its new place. */
  onPin: (byKey: boolean) => void;
  /** Absent where a chat is only a face: P pins it there. */
  sections?: SectionActs;
  /** Absent where it has no mail to be quiet about. */
  quiet?: ChatQuiet;
  /** How far from the end the three dots sit, on the row's middle, and how big they are; null where there is no room for them. */
  dots: { right: number; size: number } | null;
  children: (holds: Holds) => ReactNode;
}) {
  const look = useMailLook();
  const holder = useRef<View>(null);
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState<{ anchor: Anchor | undefined; byKey: boolean } | null>(null);
  const pointer = !look.compact && pageOnComputer();
  const lit = over || menu !== null;
  const shown = pointer && dots !== null && (lit || focused);
  const act = (byKey: boolean) => {
    setMenu(null);
    onPin(byKey);
  };
  const held = useRef(false);
  const hold = () => {
    held.current = true;
    liftTap();
    measureAnchor(holder.current, (anchor) => setMenu({ anchor, byKey: false }));
  };
  // Lifting the finger is a press to a phone's browser, which would close the menu the hold just opened; and the browser has a menu of its own.
  const touches = {
    onTouchStart: () => void (held.current = false),
    onTouchEnd: (event: { preventDefault: () => void }) => held.current && event.preventDefault(),
    onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
  };
  const keys = {
    onKeyDown: (event: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; repeat?: boolean; preventDefault: () => void }) => {
      if (event.key.toLowerCase() !== "p" || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      event.preventDefault();
      act(true);
    },
  };
  return (
    <View
      ref={holder}
      onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && setOver(true)}
      onPointerLeave={() => setOver(false)}
      style={NO_SELECT}
      {...(Platform.OS === "web" ? ({ ...keys, ...(pointer ? {} : touches) } as object) : {})}
    >
      {children({ over: lit, dots: shown, ...(pointer ? {} : { onLongPress: hold, delayLongPress: LONG_PRESS_MS }) })}
      {!pointer || dots === null ? null : (
        // Always there for the keyboard, which shows them by reaching them.
        <View style={[styles.dots, { right: dots.right }, shown ? null : styles.away]} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
          <Button kind="icon" size="sm" label={`More for ${name}`} hasPopup="menu" expanded={menu !== null} onPress={(event) => setMenu({ anchor: anchorFromEvent(event), byKey: (event.nativeEvent as { detail?: number }).detail === 0 })} style={{ width: dots.size, height: dots.size }} icon={({ color }) => <Icon name="more" size={16} color={color} />} testID={`agent-mail-more-${chat}`} />
        </View>
      )}
      {menu === null ? null : (
        <ChatMenu
          anchor={menu.anchor}
          pinned={pinned}
          shortcut={pointer}
          onPin={() => act(menu.byKey)}
          sections={sections}
          quiet={quiet}
          byKey={menu.byKey}
          onDone={() => {
            setMenu(null);
            setOver(false);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
    </View>
  );
}

/** Holding a chat is for its menu, so a phone's browser must not start picking its words. */
const NO_SELECT = (Platform.OS === "web" ? { userSelect: "none", WebkitTouchCallout: "none" } : {}) as ViewStyle;
const styles = StyleSheet.create({ dots: { position: "absolute", top: space.x1, bottom: 0, justifyContent: "center" }, away: { opacity: 0, pointerEvents: "none" } });
