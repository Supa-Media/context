import { useState } from "react";
import { View } from "react-native";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../settings/rows/SettingsRow";
import {
  DELETE_TITLE,
  KEEP_LINE,
  KEEP_TITLE,
  deleteLine,
  oldCopiesFrom,
  oldCopiesRowLine,
  oldCopiesTitle,
  type OldCopiesSummary,
} from "./oldCopiesWords";

/**
 * The Old copies row in Mail and calendar, and the page it opens (board b1 of
 * `remove-copies`, Dev2 2026-10-21): one row while the copies Context made of
 * mail, calendar and chat are waiting on the owner's answer, gone once they
 * are kept hidden or deleted. Hidden is the default and nothing happens unless
 * the owner chooses. Delete says the count and asks once more before it runs.
 */
export function OldCopiesRow({ summary, onOpen }: { summary: OldCopiesSummary; onOpen: () => void }) {
  return (
    <SettingsRow
      icon="archive"
      title={oldCopiesTitle(summary)}
      value={oldCopiesRowLine(summary)}
      control={<RowButton label="Choose" accessibilityLabel={`Choose: ${oldCopiesTitle(summary)}`} onPress={onOpen} testID="old-copies-open" />}
      testID="old-copies"
    />
  );
}

export function OldCopiesPage({
  summary,
  onBack,
  onKeep,
  onDelete,
}: {
  summary: OldCopiesSummary;
  onBack: () => void;
  onKeep: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settled = summary.state === "hidden";

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError((failure as { data?: { message?: string } })?.data?.message ?? "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View testID="old-copies-page">
      <SettingsPage title="Old copies">
        <SettingsGroup title={oldCopiesTitle(summary)}>
          <SettingsRow icon="archive" title={KEEP_TITLE} value={KEEP_LINE} wrap control={<RowButton label="Keep" accessibilityLabel={KEEP_TITLE} disabled={busy} onPress={() => void act(onKeep)} testID="old-copies-keep" />} />
          <SettingsRow
            icon="trash"
            title={DELETE_TITLE}
            value={settled ? oldCopiesFrom(summary) : deleteLine(summary)}
            wrap
            control={armed ? null : <RowButton tone="danger" label="Delete" accessibilityLabel={DELETE_TITLE} disabled={busy || !settled} onPress={() => setArmed(true)} testID="old-copies-delete" />}
          />
          {armed ? (
            <RowDetail>
              <RowNote>{deleteLine(summary)}</RowNote>
              <RowButtons>
                <RowButton confirm label={busy ? "Deleting" : "Delete"} disabled={busy} onPress={() => void act(onDelete)} testID="old-copies-delete-confirm" />
                <RowButton label="Cancel" disabled={busy} onPress={() => setArmed(false)} testID="old-copies-delete-cancel" />
              </RowButtons>
            </RowDetail>
          ) : null}
          {error === null ? null : <RowProblem>{error}</RowProblem>}
        </SettingsGroup>
        <RowButtons>
          <RowButton label="Back" accessibilityLabel="Back to Mail and calendar" onPress={onBack} testID="old-copies-back" />
        </RowButtons>
      </SettingsPage>
    </View>
  );
}
