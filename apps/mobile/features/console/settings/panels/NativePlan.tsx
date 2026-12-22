import { useState } from "react";
import { RowButton, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { EXPORT_PROMISE, managedMigrationCopy, premiumStateOf, type PremiumView } from "./premium";
import { foundingAtNoCharge } from "./founding";

/** The native companion displays the current plan without selling it. */
export function NativePlan({ view, onOpenStorage, onDownload }: {
  view: PremiumView;
  onOpenStorage?: () => void;
  onDownload?: () => void;
}) {
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const migration = view.status === null ? null : managedMigrationCopy(view.status);
  const state = premiumStateOf(view.status?.status);
  const capped = typeof view.status?.noteCap === "number" && (state !== "premium" || foundingAtNoCharge(view.status));
  return (
    <SettingsPage title="Plan">
      <SettingsGroup>
        <SettingsRow
          icon="card"
          title="Current plan"
          value={
            view.status === null ? (view.loading ? "Loading" : "Plan unavailable") :
              state === "premium" ? "Premium" : view.status.freeManaged ? "Free storage" :
                state === "free" ? "Free plan" : "Subscription status"
          }
          valueTestID="native-plan-title"
        />
        {capped ? (
          <SettingsRow
            icon="folder"
            title={foundingAtNoCharge(view.status) ? "Founding member" : "Free storage"}
            value={`${(view.status?.notes ?? 0).toLocaleString("en-US")} of ${(view.status?.noteCap ?? 0).toLocaleString("en-US")} notes`}
          />
        ) : null}
        {migration === null ? null : (
          <SettingsRow
            icon="drive"
            title={migration.title}
            value={migration.percent === undefined ? migration.body : `${migration.percent}% through this step · ${migration.body}`}
            wrap
            testID="managed-storage-migration"
            control={
              migration.failed && migration.canRetry !== false && view.retryManagedStorage ? (
                <RowButton
                  label={working ? "Trying again" : "Try again"}
                  accessibilityLabel="Try the copy again"
                  disabled={working}
                  testID="managed-storage-retry"
                  onPress={() => {
                    if (working) return;
                    setWorking(true); setFailed(false);
                    void view.retryManagedStorage!().catch(() => setFailed(true)).finally(() => setWorking(false));
                  }}
                />
              ) : null
            }
          />
        )}
        {failed ? <RowProblem>That did not go through. Check your connection and try again.</RowProblem> : null}
        {onOpenStorage ? (
          <SettingsRow icon="drive" title="Storage" control={<RowButton label="Open" accessibilityLabel="Storage settings" onPress={onOpenStorage} />} />
        ) : null}
        {onDownload ? (
          <SettingsRow icon="archive" title="Download a copy" value="All notes, as folders" control={<RowButton label="Download" accessibilityLabel="Download all notes" onPress={onDownload} />} />
        ) : null}
        <RowDetail>
          <RowNote>{EXPORT_PROMISE}</RowNote>
        </RowDetail>
      </SettingsGroup>
    </SettingsPage>
  );
}
