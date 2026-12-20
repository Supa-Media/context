/**
 * The bot panel's contents, handed to the side panel through a slot of their own, so the page only hears when the
 * panel opens or closes and the panel follows every render of the Bots view (as `AreasView.tsx` does for an area).
 */

import { useSyncExternalStore } from "react";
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
  // A bot's chat (SUPA-267) in the same panel, at the panel's width.
  if ("chat" in props) return <BotChatScreen {...props.chat} />;
  return "add" in props ? <AddBotPanel {...props.add} width={width} /> : <AnyBotPanel {...props} width={width} />;
}
