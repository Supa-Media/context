import { useCallback } from "react";
import { Platform } from "react-native";
import { getDesktopBridge } from "@context/desktop-bridge";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";

function localHost() {
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  return bridge?.shell?.app === "context-desktop" && bridge.shell.platform === "macos"
    ? bridge.hostLocalWorkspace : undefined;
}

export const canHostLocally = () => typeof localHost() === "function";

/** A Mac app from before the console could read local notes. It opens them in a window of its own when asked to host. */
export const opensOwnWindow = () => {
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  return canHostLocally() && typeof bridge?.openLocalWorkspaces === "function" && bridge.localNotes === undefined;
};

// The console approves only the selected ID. The native server supplies its
// own identity and grant. Neither grant crosses the bridge.
export function useLocalHosting() {
  const mint = useConsoleGrant();
  return useCallback(async (workspaceId: string) => {
    const host = localHost();
    if (!host) throw new Error("Open Context on your Mac.");
    const { pairHost } = process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
      ? await import("../shared/deviceWorkspace")
      : // eslint-disable-next-line @typescript-eslint/no-require-imports
        require("../shared/pairHost") as typeof import("../shared/pairHost");
    await pairHost(MCP_ENDPOINT, workspaceId, () => mint({ workspaceId: workspaceId as Id<"workspaces"> }), host);
  }, [mint]);
}
