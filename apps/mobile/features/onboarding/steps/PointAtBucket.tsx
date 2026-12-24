import { useState } from "react";
import { RowButton, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { ConnectForm } from "../../console/storage/ConnectForm";
import type { ConnectFormValues } from "../../console/storage/connect";
import { FlowGroup, FlowNote } from "../../flow/Flow";

/**
 * For somebody who picked their own bucket: its form, or storage we run after
 * all.
 *
 * The connect probe is not read-only: it writes one temporary object under
 * `.context/probes/` and removes it, because that is the only way to learn
 * whether the bucket honours conditional writes. So this says exactly that,
 * the same sentence the dry-run report repeats afterwards.
 *
 * The vault row has no button. An Obsidian vault needs somewhere to go, so its
 * import runs once a bucket is connected, from Settings › Storage.
 */
export function PointAtBucket({
  connect,
  onPickFree,
}: {
  connect: (values: ConnectFormValues) => Promise<{ status: string }>;
  /** Present only where this owner can start a bucket we run instead. */
  onPickFree?: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <FlowGroup>
        <SettingsRow
          icon="key"
          title="Your bucket"
          value="S3, R2 or any S3-compatible"
          testID="point-at-bucket"
          control={
            <RowButton
              label={open ? "Close" : "Connect"}
              accessibilityLabel={open ? "Close the bucket form" : "Connect your bucket"}
              expanded={open}
              onPress={() => setOpen((now) => !now)}
              testID="point-at-bucket-open"
            />
          }
        />
        <SettingsRow icon="folder" title="Obsidian vault" value="Import it after, from Settings › Storage" testID="point-at-vault" />
        {onPickFree ? (
          <SettingsRow
            icon="drive"
            title="With Context instead"
            value="Run for you"
            control={<RowButton label="Choose" accessibilityLabel="Keep notes with Context instead" onPress={onPickFree} testID="point-at-bucket-free" />}
          />
        ) : null}
      </FlowGroup>
      {open ? <ConnectForm connect={connect} onCancel={() => setOpen(false)} /> : null}
      <FlowNote>We check it with one temporary test object, written and removed. Nothing of yours changes.</FlowNote>
    </>
  );
}
