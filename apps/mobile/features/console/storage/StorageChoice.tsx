import { useState } from "react";
import { Platform, View } from "react-native";
import { FOUNDING_NOTES_LINE } from "../settings/panels/founding";
import { RowButton, SettingsGroup, SettingsRow } from "../settings/rows/SettingsRow";
import { ConnectForm } from "./ConnectForm";
import type { ConnectFormValues } from "./connect";

/**
 * Storage starts with the decision a person is actually making: let Context
 * run it, or bring a bucket. Two rows, and the bucket's form opens under its
 * own.
 */
export function StorageChoice({
  connect,
  onCancel,
  ours,
  managed,
  ownTitle = "Your own bucket",
}: {
  connect: (values: ConnectFormValues) => Promise<{ status: string }>;
  /** Present when this is replacing a binding rather than making the first one. */
  onCancel?: () => void;
  /**
   * Storage we run, when this owner can start it here. One offer: no price,
   * no cap, no tier. First, because it is the path with nothing to set up.
   */
  ours?: { onChoose: () => void };
  /**
   * The priced row. Dormant while Context is free: callers pass it only when
   * billing says this deployment sells (`isSelling`), so turning pricing back
   * on brings it back unchanged.
   */
  managed?: { price: string; founding?: boolean; stagingFreeStorage?: boolean; onChoose: () => void };
  /** A shared workspace's bucket is "Another bucket": never the creator's own. */
  ownTitle?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);

  return (
    <View style={APART}>
      <SettingsGroup>
        {ours === undefined ? null : (
          <SettingsRow
            icon="drive"
            title="With Context"
            value="Run for you"
            testID="storage-ours"
            control={<RowButton label="Choose" accessibilityLabel="Keep notes with Context" onPress={ours.onChoose} testID="choose-ours" />}
          />
        )}
        {Platform.OS !== "web" || managed === undefined ? null : (
          /* That an early price is held is said on the confirm page, where the charge is agreed to. */
          <SettingsRow
            icon="drive"
            title="With Context"
            value={
              managed.stagingFreeStorage
                ? "50 GB · Free on staging"
                : managed.founding === true
                  ? `Included. ${FOUNDING_NOTES_LINE}`
                  : `50 GB · ${managed.price}`
            }
            wrap
            testID="storage-managed"
            control={<RowButton label="Choose" accessibilityLabel="Keep notes with Context" onPress={managed.onChoose} testID="choose-managed" />}
          />
        )}
        <SettingsRow
          icon="key"
          title={ownTitle}
          value="S3, R2 or any S3-compatible"
          control={
            <RowButton
              label={ownOpen ? "Close" : "Choose"}
              accessibilityLabel={ownOpen ? "Close the bucket form" : `Use ${ownTitle.toLowerCase()}`}
              expanded={ownOpen}
              onPress={() => setOwnOpen((open) => !open)}
              testID="choose-own-storage"
            />
          }
        />
      </SettingsGroup>
      {ownOpen ? (
        <View testID="choose-bucket">
          <ConnectForm connect={connect} onCancel={onCancel ?? (() => setOwnOpen(false))} />
        </View>
      ) : null}
    </View>
  );
}

/** The page's own gap, between the rows and the form that opens under them. */
const APART = { gap: 28 } as const;
