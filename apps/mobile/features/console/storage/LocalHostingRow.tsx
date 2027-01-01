import { useRef, useState } from "react";
import { RowButton, SettingsRow } from "../settings/rows/SettingsRow";
import { useLocalHosting } from "./useLocalHosting";

/** A workspace kept on this Mac, in a Mac app from before the console could read it: its notes open in a second window. */
export function LocalHostingRow({ workspaceId }: { workspaceId: string }) {
  const host = useLocalHosting();
  const running = useRef(false);
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");
  const open = async () => {
    if (running.current) return;
    running.current = true;
    setState("opening");
    try {
      await host(workspaceId);
      setState("idle");
    } catch {
      setState("failed");
    } finally {
      running.current = false;
    }
  };
  const busy = state === "opening";
  return (
    <SettingsRow
      icon="device" title="This computer" wrap
      value={state === "failed"
        ? "Couldn’t open this workspace. Reconnect the owner’s account and try again."
        : "Opens in a window of its own. The latest Context app opens it in this one."}
      control={<RowButton testID="host-on-mac" disabled={busy} onPress={open}
        label={busy ? "Opening…" : state === "failed" ? "Try again" : "Open"} />}
    />
  );
}
