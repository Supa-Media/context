import { useEffect, useState } from "react";
import type { ConnectionView, DesktopBridge } from "@context/desktop-bridge";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { Text } from "../../design/components/Text";
import { describeMachine } from "../thisMachine";
import { useMachineApproval } from "./ThisMachineCard";

/** Only Connect starts the shell's own approval. Permission never starts a mic. */
export function ConnectRecorder({ bridge, initial, onType, onRecord, onClose }: {
  bridge: DesktopBridge;
  initial: ConnectionView;
  onType: () => void;
  onRecord: () => void;
  onClose: () => void;
}) {
  const [view, setView] = useState(initial);
  const [asked, setAsked] = useState(false);
  const ready = view.state === "connected" && !view.connecting;
  const notice = describeMachine(view).notice;
  useEffect(() => bridge.connection.onChange(setView), [bridge]);
  return (
    <Dialog closable title={ready ? "Ready to record" : "This meeting can't start"} onClose={onClose} testID="connect-recorder">
      {asked && !ready ? <Approval bridge={bridge} view={view} /> : (
        <Text variant="body">{ready ? "Press Record to start your meeting." : notice ?? "Connect this computer to record audio. You can still take typed notes."}</Text>
      )}
      <DialogActions>
        {ready ? <Button variant="dialogPrimary" label="Record" onPress={onRecord} testID="meeting-connected-record" /> : (
          <>
            <Button label="Type notes" variant="dialog" onPress={onType} testID="meeting-type-only" />
            <Button label={view.connecting ? "Connecting…" : "Connect"} variant="dialogPrimary" disabled={view.connecting}
              onPress={() => { setAsked(true); bridge.connection.connect(); }} testID="meeting-connect" />
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

function Approval({ bridge, view }: { bridge: DesktopBridge; view: ConnectionView }) {
  const line = useMachineApproval(bridge, view);
  return <Text variant="body">{view.error ?? line ?? "Connecting this computer…"}</Text>;
}
