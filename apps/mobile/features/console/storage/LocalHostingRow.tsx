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
  return (
    <SettingsRow
      icon="device" title="Local Server" wrap
      value={state === "failed"
        ? "Couldn’t open this workspace. Check that this Mac is connected to the owner’s account and try again on the original host."
        : "Keep notes on this Mac and work offline. Sharing isn’t available yet. Remote access will require this Mac to be awake and online with Context open."}
      control={<RowButton testID="host-on-mac" disabled={busy} onPress={open}
        label={busy ? "Opening…" : state === "failed" ? "Try again" : local || state === "opened" ? "Open" : "Use this Mac"} />}
    />
  );
}
