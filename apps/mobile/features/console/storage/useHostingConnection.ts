import { useEffect, useState } from "react";
import { getDesktopBridge, type ConnectionView } from "@context/desktop-bridge";

// Signing into the console doesn't connect the native Mac app. Only the
// owner's explicit click may start that second approval.
export interface HostingConnection {
  state: "checking" | "connecting" | "connect" | "failed" | "reconnect";
  label: string;
  message?: string;
  connect?: () => void;
}

/** `null` once this Mac is connected, and where there is nothing to connect. */
export function useHostingConnection(local: boolean): HostingConnection | null {
  const connection = local ? getDesktopBridge()?.connection : undefined;
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<HostingConnection["state"] | "ready">("checking");
  useEffect(() => {
    if (!connection) return;
    let active = true;
    let changed = false;
    const update = (view: ConnectionView) => {
      if (active) setState(view.connecting ? "connecting" : view.error ? "reconnect" : view.state === "connected" ? "ready" : "connect");
    };
    setState("checking");
    const stop = connection.onChange(view => {
      changed = true;
      update(view);
    });
    void connection.get().then(view => {
      if (!changed) update(view);
    }, () => {
      if (active && !changed) setState("failed");
    });
    return () => { active = false; stop(); };
  }, [connection, attempt]);
  if (!connection || state === "ready") return null;
  if (state === "connect" || state === "reconnect") return {
    state,
    label: "Connect this computer",
    message: state === "reconnect" ? "Couldn’t connect. Try again with the workspace owner’s account." :
      "Connect this computer to the workspace owner’s account first.",
    connect: () => void connection.connect(),
  };
  if (state === "failed") return {
    state,
    label: "Try again",
    message: "Couldn’t check this computer’s connection. Try again or restart Context.",
    connect: () => retry(value => value + 1),
  };
  return state === "checking"
    ? { state, label: "Checking…" }
    : { state, label: "Connecting…", message: "Finish connecting this computer, then return to Hosting." };
}
