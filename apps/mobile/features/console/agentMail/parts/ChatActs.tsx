/**
 * What can be done to a chat where it is listed: pinned to the top, or unpinned. A pointer finds it in the row's three
 * dots, the keyboard with P on the chat, and a finger by holding it.
 */

import { useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View, type ViewStyle } from "react-native";
import { pageOnComputer } from "../../../app/density";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { anchorFromEvent, measureAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { useColors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import { LONG_PRESS_MS } from "../../files/rowInteractionContract";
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

export function ChatActs({ chat, name, pinned, onPin, dots, children }: {
  chat: string;
  name: string;
  pinned: boolean;
  /** `byKey`: with P, or from a menu the keyboard opened, so the keyboard goes with the chat to its new place. */
  onPin: (byKey: boolean) => void;
  /** How far from the end the three dots sit, on the row's middle, and how big they are; null where there is no room for them. */
  dots: { right: number; size: number } | null;
  children: (holds: Holds) => ReactNode;
}) {
  const colors = useColors();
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
        <Menu<"pin">
          items={[{ id: "pin", label: pinned ? "Unpin" : "Pin to top", ...(pointer ? { shortcut: "P" } : {}), leading: <Icon name="pin" size={16} color={colors.accent} />, testID: "agent-mail-pin" }]}
          anchor={menu.anchor}
          onSelect={() => act(menu.byKey)}
          onDismiss={() => setMenu(null)}
        />
      )}
    </View>
  );
}

/** Holding a chat is for its menu, so a phone's browser must not start picking its words. */
const NO_SELECT = (Platform.OS === "web" ? { userSelect: "none", WebkitTouchCallout: "none" } : {}) as ViewStyle;
const styles = StyleSheet.create({ dots: { position: "absolute", top: space.x1, bottom: 0, justifyContent: "center" }, away: { opacity: 0, pointerEvents: "none" } });
