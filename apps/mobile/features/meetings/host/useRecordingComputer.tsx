import { useEffect, useMemo, useState, type ReactElement } from "react";
import { Platform } from "react-native";
import { getDesktopBridge, type ConnectionView, type DesktopBridge } from "@context/desktop-bridge";

import { useMachineApproval } from "../components/ThisMachineCard";
import { meetings } from "../controller";
import { describeMachine } from "../thisMachine";

/**
 * The computer this runs on, for the question a press asks when its own sign-in is not there, and what answers the
 * approval it then asks for. Null in a browser, on a phone, and where the sound is written out on the device itself.
 */
export function useRecordingComputer(none: boolean) {
  const bridge = useMemo(() => (Platform.OS === "web" ? getDesktopBridge() : null), []);
  const [view, setView] = useState<ConnectionView | null>(null);
  const [asked, setAsked] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const waiting = view !== null;
  useEffect(() => (bridge !== null && waiting ? bridge.connection.onChange(setView) : undefined), [bridge, waiting]);

  if (bridge === null || none) return [null, null] as const;
  const ready = view?.state === "connected" && !view.connecting;
  const computer = {
    ready,
    connecting: view?.connecting ?? false,
    words: view === null ? null : asked ? (view.error ?? progress) : describeMachine(view).notice,
    check: async () => {
      const { workspaceId } = meetings.getSnapshot();
      const answer = await bridge.connection.get().catch(() => null);
      if (!answer) return "no-answer" as const;
      if (meetings.getSnapshot().workspaceId !== workspaceId) return "left" as const;
      if (answer.state === "connected") return "ready" as const;
      setView(answer);
      return "not-connected" as const;
    },
    connect: () => {
      setAsked(true);
      bridge.connection.connect();
    },
    leave: () => {
      setView(null);
      setAsked(false);
      setProgress(null);
    },
  };
  return [computer, view !== null && asked && !ready ? <Approves bridge={bridge} view={view} onProgress={setProgress} /> : null] as [typeof computer, ReactElement | null];
}

/** Approves this computer as the person signed in here, once they pressed Connect and only while that question is up. */
function Approves({ bridge, view, onProgress }: { bridge: DesktopBridge; view: ConnectionView; onProgress: (words: string | null) => void }): null {
  const line = useMachineApproval(bridge, view);
  useEffect(() => onProgress(line), [line, onProgress]);
  return null;
}
