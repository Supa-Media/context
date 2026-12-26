import { useState } from "react";
import { Linking } from "react-native";
import { RowButton, RowProblem, SettingsGroup, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { thisPhone } from "./phone";
import type { RowState } from "./phoneAlerts";
import { useAlertsRow } from "./useAlertsRow";
import { useAskPhones } from "./useAskPhones";

const FAILED = "Didn't finish. Try again.";

/** What each state reads as (the approved drawing). Blank while it isn't known: never Off before that. */
const SAYS: Record<RowState, string | null> = {
  checking: null,
  off: "Off",
  turningOn: "Turning on",
  on: "On for this iPhone",
  turningOff: "On for this iPhone",
  blocked: "Off in iPhone Settings",
  failed: FAILED,
  stillOn: FAILED,
};
/** Alerts are coming, or may be: the button is the way to stop them. */
const STOPS: readonly RowState[] = ["on", "turningOff", "stillOn"];
const WAITS: readonly RowState[] = ["checking", "turningOn", "turningOff"];

/** New messages: whether this iPhone is told of them. */
export function AlertsRow({ heading = true }: { heading?: boolean }) {
  const { state, turnOn, turnOff } = useAlertsRow(thisPhone, useAskPhones());
  const [settingsFailed, setSettingsFailed] = useState(false);
  const stops = STOPS.includes(state);
  return (
    <SettingsGroup title={heading ? "Notifications" : undefined}>
      <SettingsRow
        icon="bell"
        title="New messages"
        value={SAYS[state]}
        valueTestID="alerts-state"
        control={
          state === "blocked" ? (
            <RowButton
              label="Open Settings"
              accessibilityLabel="Open iPhone Settings"
              onPress={() => {
                setSettingsFailed(false);
                void Linking.openSettings().catch(() => setSettingsFailed(true));
              }}
              testID="alerts-settings"
            />
          ) : (
            <RowButton
              label={stops ? "Turn off" : "Turn on"}
              accessibilityLabel={stops ? "Turn off alerts for new messages" : "Turn on alerts for new messages"}
              disabled={WAITS.includes(state)}
              onPress={stops ? turnOff : turnOn}
              testID={stops ? "alerts-turn-off" : "alerts-turn-on"}
            />
          )
        }
      />
      {settingsFailed && state === "blocked" ? <RowProblem>Open Settings on your iPhone and choose Context.</RowProblem> : null}
    </SettingsGroup>
  );
}
