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

// The console approves only the selected ID. The native server supplies its
// own identity and grant. Neither grant crosses the bridge.
export function useLocalHosting() {
  const mint = useConsoleGrant();
  return useCallback(async (workspaceId: string) => {
    const host = localHost();
    const origin = new URL(MCP_ENDPOINT);
    if (!host || origin.protocol !== "https:") throw new Error("Open Context on your Mac.");
    const approval = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const { accessToken } = await mint({ workspaceId: workspaceId as Id<"workspaces"> });
    const reply = await fetch(origin.origin + "/device-workspace/approve", {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, approval }),
    });
    if (!reply.ok || (await reply.json()).workspaceId !== workspaceId) throw new Error("Hosting unavailable");
    await host(workspaceId, approval);
  }, [mint]);
}
