import { useState } from "react";
import { FormError } from "../../design/components/Input";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FOUNDING_NOTES_LINE, FOUNDING_ROW_LINE } from "../../console/settings/panels/founding";
import { FlowButton, FlowFoot, FlowGroup } from "../../flow/Flow";

/**
 * What "With Context" can offer, decided by the control plane — never assumed.
 *
 * `free` where this owner can start a bucket we run, with nothing to pay;
 * `paid` only where the deployment sells managed storage (dormant while
 * Context is free, decided by the owner 2026-10-20); `null` where it can do
 * neither (a self-hoster), in which case the only row is bringing what you
 * have.
 */
export type ForkOffer =
  | { kind: "free" }
  | { kind: "paid"; price: string; founding?: boolean }
  | null;

/**
 * "Where should notes live?": storage we run, a bucket of their own, what the
 * difference is, or later. Each row's Choose is the whole answer; nothing is
 * picked for them and there is no second button to confirm it.
 */
export function ForkStep({
  offer,
  starting = false,
  failure,
  onPickManaged,
  onPickBYO,
  onLater,
}: {
  offer: ForkOffer;
  /** The bucket has been asked for and the answer is on its way. */
  starting?: boolean;
  /** Our sentence for a start that did not go through. */
  failure?: string;
  onPickManaged: () => void;
  onPickBYO: () => void;
  onLater?: () => void;
}) {
  const [explaining, setExplaining] = useState(false);

  return (
    <>
      <FlowGroup>
        {offer === null ? null : (
          <SettingsRow
            icon="drive"
            title="With Context"
            value={
              offer.kind === "free"
                ? "Run for you"
                : offer.founding === true
                  ? FOUNDING_ROW_LINE
                  : `50 GB · ${offer.price}`
            }
            wrap
            testID="welcome-fork-fresh"
            control={
              <RowButton
                label={starting ? "Starting…" : "Choose"}
                accessibilityLabel="Keep notes with Context"
                disabled={starting}
                onPress={onPickManaged}
                testID="welcome-fork-primary"
              />
            }
          />
        )}
        <SettingsRow
          icon="key"
          title="Your own bucket"
          value="S3, R2 or any S3-compatible"
          control={<RowButton label="Choose" accessibilityLabel="Keep notes in your own bucket" disabled={starting} onPress={onPickBYO} testID="welcome-fork-own" />}
        />
        {offer === null ? null : (
          <>
            <SettingsRow
              icon="chat"
              title="What's the difference?"
              control={
                <RowButton
                  label={explaining ? "Close" : "Read"}
                  accessibilityLabel="What's the difference?"
                  expanded={explaining}
                  onPress={() => setExplaining((open) => !open)}
                  testID="welcome-fork-difference"
                />
              }
            />
            {explaining ? (
              <RowDetail testID="welcome-fork-explained">
                <RowNote>
                  {offer.kind === "free"
                    ? "With Context, we run the storage. "
                    : offer.founding === true
                      ? `With Context, we run the storage. ${FOUNDING_NOTES_LINE} `
                      : "With Context, we run the storage and bill for it. "}
                  Your own bucket is storage you already have. Either way your notes are plain Markdown files, and you can download them all at
                  any time.
                </RowNote>
              </RowDetail>
            ) : null}
          </>
        )}
      </FlowGroup>

      {failure ? <FormError headline={failure} /> : null}

      {onLater === undefined ? null : (
        <FlowFoot>
          <FlowButton label="Later" accessibilityLabel="Do this later" disabled={starting} onPress={onLater} testID="welcome-fork-later" />
        </FlowFoot>
      )}
    </>
  );
}
