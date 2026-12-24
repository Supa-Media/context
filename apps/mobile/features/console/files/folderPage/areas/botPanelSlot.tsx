/**
 * The bot panel's contents, handed to the side panel through a slot of their own, so the page only hears when the
 * panel opens or closes and the panel follows every render of the Bots view (as `AreasView.tsx` does for an area).
 */

import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "../../../../design/tokens";
import { AnyBotPanel, type AnyBotPanelProps } from "./LiveBotPanel";
import { AddBotPanel, type AddBotPanelProps } from "./AddBotPanel";
import { AnyEnvironmentPanel, type EnvironmentNotes, type EnvironmentPanelProps } from "./EnvironmentPanel";
import { BotChatScreen, type BotChatScreenProps } from "../../../../botChat/BotChatScreen";

/** A bot's panel, or Add a bot or an environment in the same panel (the bot runner flag). */
export type EnvironmentHeld = Omit<EnvironmentPanelProps, "width" | "notes"> & { workspaceId?: string; fallback: EnvironmentNotes };
type Held = Omit<AnyBotPanelProps, "width"> | { readonly add: Omit<AddBotPanelProps, "width"> } | { readonly env: EnvironmentHeld } | { readonly chat: BotChatScreenProps } | null;

export function panelSlot() {
  let current: Held = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next: Held) => {
      current = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function PanelSlotView({ slot, width }: { slot: ReturnType<typeof panelSlot>; width: number }) {
  const props = useSyncExternalStore(slot.subscribe, slot.get, slot.get);
  if (props === null) return null;
  if ("env" in props) return <AnyEnvironmentPanel {...props.env} width={width} />;
  // A bot's chat (SUPA-267) in the same panel. It fills it, edge to edge, and scrolls inside itself, so the message box
  // stays at the bottom however long or short the chat is.
  if ("chat" in props)
    return (
      <View style={styles.chat}>
        <View style={styles.fill}>
          <BotChatScreen {...props.chat} />
        </View>
      </View>
    );
  return "add" in props ? <AddBotPanel {...props.add} width={width} /> : <AnyBotPanel {...props} width={width} />;
}

const styles = StyleSheet.create({
  chat: { flex: 1, minHeight: 360 },
  // Out past the panel's own padding (`aside/AsidePanel.tsx` `areaContent`).
  fill: { position: "absolute", top: -space.x2, bottom: -space.x6, left: -space.x4, right: -space.x4 },
});
