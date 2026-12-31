import { Platform } from "react-native";
import { getDesktopBridge, type LocalNotes } from "@context/desktop-bridge";
import type { ConsoleContext } from "../../types";

/** The Mac app's door to its local notes: absent in a browser, on a phone, and in a Mac app from before it had one. */
function door(): LocalNotes | undefined {
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  if (bridge?.shell?.app !== "context-desktop" || bridge.shell.platform !== "macos") return undefined;
  return typeof bridge.localNotes === "function" ? bridge.localNotes : undefined;
}

/** Whether this is a Mac app that can open notes kept on a Mac at all; one from before it could has to be updated. */
export const opensLocalNotes = (): boolean => door() !== undefined;

/**
 * Which local workspaces this Mac said it holds. A workspace says it is on *a* Mac, not which: an owner with two has
 * the app on both, and only the app can answer. Unasked until its door is first used.
 */
const holds = new Map<string, boolean>();
const listeners = new Set<() => void>();

export function heardFrom(workspaceId: string, here: boolean): void {
  if (holds.get(workspaceId) === here) return;
  holds.set(workspaceId, here);
  for (const listener of [...listeners]) listener();
}

/** The workspace moved, so what this Mac said of it before is no longer known: it is asked again. */
export function forgetWhichMac(workspaceId: string): void {
  if (!holds.delete(workspaceId)) return;
  for (const listener of [...listeners]) listener();
}

/** `undefined` while this Mac hasn't been asked. */
export const heldHere = (workspaceId: string): boolean | undefined => holds.get(workspaceId);

export function onWhichMac(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * How to open this workspace's notes on this Mac, or `undefined` for one that lives in the cloud, on another Mac, or
 * that this app cannot reach. Only its owner: the notes are all of them, private ones included, and everybody else is
 * served what is shared with them, through the gateway (`relayedNotes.ts`).
 */
export function localNotesFor(context: Pick<ConsoleContext, "id" | "hosting" | "role"> | null | undefined): LocalNotes | undefined {
  return context?.hosting === "local" && context.role === "owner" && holds.get(context.id) !== false ? door() : undefined;
}
