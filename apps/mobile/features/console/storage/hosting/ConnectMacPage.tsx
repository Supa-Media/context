import { FlowButton } from "../../../flow/Flow";
import { RowNote, SettingsGroup, SettingsPage, SettingsRow } from "../../settings/rows/SettingsRow";
import { EXPERIMENTAL } from "./experimental";
import { HostingFoot, WayOut } from "./HostingFoot";
import type { HostingConnection } from "../useHostingConnection";

/**
 * Connecting this Mac, the first step of moving a workspace onto it and only when it is needed. Signing in to the
 * window is not enough: the Mac holds a key of its own, which only the workspace's owner can give it.
 */
export function ConnectMacPage({ handle, email, connection, onLeave }: {
  handle: string;
  /** The owner's own address, so nobody has to guess which account to use. */
  email?: string;
  connection: HostingConnection;
  onLeave: () => void;
}) {
  const { state } = connection;
  const waiting = state === "checking" || state === "connecting";
  const failed = state === "reconnect" || state === "failed";
  return (
    <SettingsPage title="Connect this computer" back={{ to: "Hosting", onPress: onLeave, testID: "hosting-connect-back" }}>
      <RowNote>
        {failed
          ? "Only the workspace’s owner can connect it. Nothing has changed."
          : "Context needs your OK before this computer can hold a workspace. You do this once."}
      </RowNote>
      <SettingsGroup title="Connecting">
        <SettingsRow
          icon="device"
          title="This computer"
          tag={EXPERIMENTAL}
          wrap
          tone={failed ? "blocked" : "waiting"}
          value={state === "failed" ? "Couldn’t check the connection" : failed ? "Couldn’t connect with that account" : state === "connecting" ? "Finish connecting in your browser" : state === "checking" ? "Checking" : "Not connected yet"}
          valueTestID="hosting-connect-state"
        />
        <SettingsRow icon="mail" title={failed ? "Account needed" : "Account"} wrap value={`${email ?? "Your own account"}, the owner of ${handle}`} />
      </SettingsGroup>
      <HostingFoot>
        <FlowButton kind="primary" label={waiting ? "Connecting…" : failed ? "Try again" : "Connect this computer"} disabled={waiting} onPress={() => connection.connect?.()} testID="hosting-connect" />
        <WayOut label="Not now" onPress={onLeave} />
      </HostingFoot>
    </SettingsPage>
  );
}
