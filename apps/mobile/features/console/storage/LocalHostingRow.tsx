import { useRef, useState } from "react";
import { RowButton, SettingsRow } from "../settings/rows/SettingsRow";
import { useLocalHosting } from "./useLocalHosting";

export function LocalHostingRow({ workspaceId, local }: { workspaceId: string; local: boolean }) {
  const host = useLocalHosting();
  const running = useRef(false);
  const [state, setState] = useState<"idle" | "opening" | "opened" | "failed">("idle");
  const open = async () => {
    if (running.current) return;
    running.current = true;
    setState("opening");
    try {
      await host(workspaceId);
      setState("opened");
    } catch {
      setState("failed");
    } finally {
      running.current = false;
    }
  };
  const busy = state === "opening";
  const offline = "To work offline, choose Workspaces on This Mac from the Context menu on the host Mac.";
  return (
    <SettingsRow
      icon="device" title="Local Server" wrap
      value={state === "failed"
        ? `Couldn’t open this workspace. Reconnect the owner’s account and try again. ${offline}`
        : `Keep notes on this Mac. ${offline} Sharing isn’t available yet. For others to connect, this Mac must be on, awake, connected to the internet, and running Context with the local window open.`}
      control={<RowButton testID="host-on-mac" disabled={busy} onPress={open}
        label={busy ? "Opening…" : state === "failed" ? "Try again" : local || state === "opened" ? "Open" : "Use this Mac"} />}
    />
  );
}
