import { useEffect, useState } from "react";
import { getDesktopBridge, type ConnectionView } from "@context/desktop-bridge";

// Signing into the console doesn't connect the native Mac app. Only the
// owner's explicit click may start that second approval.
export function useHostingConnection(local: boolean) {
  const connection = local ? getDesktopBridge()?.connection : undefined;
  const [attempt, retry] = useState(0);
  const [state, setState] = useState<"checking" | "connecting" | "ready" | "connect" | "failed">("checking");
  useEffect(() => {
    if (!connection) return;
    let active = true;
    let changed = false;
    const update = (view: ConnectionView) => {
      if (active) setState(view.connecting ? "connecting" : view.state === "connected" ? "ready" : "connect");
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
  if (state === "connect") return {
    label: "Connect this Mac",
    message: "Connect this Mac to your Context account first. Then choose Use this Mac.",
    connect: () => connection.connect(),
  };
  if (state === "failed") return {
    label: "Try again",
    message: "Couldn’t check this Mac’s connection. Try again or restart Context.",
    connect: () => retry(value => value + 1),
  };
  return state === "checking"
    ? { label: "Checking…" }
    : { label: "Connecting…", message: "Finish connecting this Mac, then return to Hosting." };
}
