import { errorWords } from "../../files/browser/errorWords";
import { useState } from "react";
import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { checkLine, versionLines, type CheckState } from "../../../updates/appVersion";
import { RowButton, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";

/**
 * Which copy of the app this phone runs, and a way to fetch the newest one
 * now rather than on the next two launches (Dev2, 2026-11-06). At the foot of
 * Profile, beside signing out. The phone app only: the web's half
 * (`AppVersionCard.web.tsx`) draws nothing.
 */
export function AppVersionCard() {
  const [check, setCheck] = useState<CheckState>({ kind: "idle" });
  const lines = versionLines({
    version: Application.nativeApplicationVersion,
    build: Application.nativeBuildVersion,
    updatesEnabled: Updates.isEnabled,
    embedded: Updates.isEmbeddedLaunch,
    emergency: Updates.isEmergencyLaunch,
    emergencyReason: Updates.emergencyLaunchReason,
    updateId: Updates.updateId,
    createdAt: Updates.createdAt,
    channel: Updates.channel,
    runtimeVersion: Updates.runtimeVersion,
  });

  const checkNow = async () => {
    setCheck({ kind: "checking" });
    try {
      const found = await Updates.checkForUpdateAsync();
      if (!found.isAvailable) {
        setCheck({ kind: "newest" });
        return;
      }
      await Updates.fetchUpdateAsync();
      setCheck({ kind: "ready" });
    } catch (error) {
      setCheck({ kind: "failed", message: errorWords(error, "The check didn’t finish. Try again.") });
    }
  };
  const said = checkLine(check);

  return (
    <SettingsGroup title="This app">
      <SettingsRow icon="phone" title="Version" value={lines.app} valueTestID="app-version" />
      <SettingsRow
        icon="clock"
        title="Update"
        value={said ?? [lines.update, lines.detail].filter(Boolean).join(" · ")}
        valueTestID="app-update"
        wrap={check.kind === "failed"}
        control={
          check.kind === "ready" ? (
            <RowButton label="Restart" onPress={() => void Updates.reloadAsync()} testID="app-update-restart" />
          ) : (
            <RowButton
              label={check.kind === "checking" ? "Checking" : "Check"}
              accessibilityLabel="Check for an update"
              disabled={!Updates.isEnabled || check.kind === "checking"}
              onPress={() => void checkNow()}
              testID="app-update-check"
            />
          )
        }
      />
      {lines.warning ? <RowProblem>{lines.warning}</RowProblem> : null}
    </SettingsGroup>
  );
}
