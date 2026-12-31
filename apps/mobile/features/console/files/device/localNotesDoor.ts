import { Platform } from "react-native";
import { getDesktopBridge, type LocalNotes } from "@context/desktop-bridge";
import type { ConsoleContext } from "../../types";

/** The Mac app's door to its local notes: absent in a browser, on a phone, and in a Mac app from before it had one. */
function door(): LocalNotes | undefined {
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  if (bridge?.shell?.app !== "context-desktop" || bridge.shell.platform !== "macos") return undefined;
  return typeof bridge.localNotes === "function" ? bridge.localNotes : undefined;
}

/**
 * How to open this workspace's notes on this Mac, or `undefined` for one that lives in the cloud or that this app
 * cannot reach. Only its owner: the notes are all of them, private ones included, and everybody else is served
 * through the share the owner turned on.
 */
export function localNotesFor(context: Pick<ConsoleContext, "hosting" | "role"> | null | undefined): LocalNotes | undefined {
  return context?.hosting === "local" && context.role === "owner" ? door() : undefined;
}
