import { useState } from "react";
import { Linking, Platform } from "react-native";
import { RowButton, RowProblem, SettingsGroup, SettingsRow } from "../console/settings/rows/SettingsRow";
import { enableNotifications } from "./device";
import type { RegistrationState } from "./register";

/** What each state reads as on the row. */
const SAYS: Record<RegistrationState | "idle" | "working", string | null> = {
  idle: null,
  working: "Turning on",
  registered: "On for this device",
  denied: "Off in system settings",
  failed: "Didn't finish. Try again.",
};

/**
 * The row as it was before alerts were sent, for everybody `mobile.message-alerts` is off for. Goes with that flag.
 */
export function NotificationPermission({ heading = true }: { heading?: boolean }) {
  const [state, setState] = useState<RegistrationState | "idle" | "working">("idle");
  const [settingsFailed, setSettingsFailed] = useState(false);
  if (Platform.OS !== "ios") return null;
  const system = state === "denied" || state === "registered";
  return (
    <SettingsGroup title={heading ? "Notifications" : undefined}>
      <SettingsRow
        icon="bell"
        title="Notifications"
        value={SAYS[state]}
        control={
          system ? (
            <RowButton
              label="Settings"
              accessibilityLabel="Open system settings"
              onPress={() => {
                setSettingsFailed(false);
                void Linking.openSettings().catch(() => setSettingsFailed(true));
              }}
            />
          ) : (
            <RowButton
              label="Turn on"
              accessibilityLabel="Turn on notifications"
              disabled={state === "working"}
              onPress={() => {
                setState("working");
                void enableNotifications().then(setState);
              }}
              testID="notifications-enable"
            />
          )
        }
      />
      {settingsFailed ? <RowProblem>Open Settings on your device and select Context.</RowProblem> : null}
    </SettingsGroup>
  );
}
