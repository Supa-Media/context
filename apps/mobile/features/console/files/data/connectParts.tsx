/** What every form in Connect a source ends with: the problem, if any, then Cancel and the one button that goes on. */

import { RowProblem } from "../../settings/rows/SettingsRow";
import { FlowButton, FlowFoot, FlowNote } from "../../../flow/Flow";

export function Foot({
  note,
  busy,
  ready,
  onMake,
  onClose,
  testID,
  label = "Make source",
  busyLabel = "Making…",
  accessibilityLabel,
}: {
  /** What is happening elsewhere while this waits: GitHub's window, Shopify's page. */
  note?: string | null;
  busy: boolean;
  ready: boolean;
  onMake: () => void;
  onClose: () => void;
  testID: string;
  label?: string;
  busyLabel?: string;
  accessibilityLabel?: string;
}) {
  return (
    <>
      {note === undefined || note === null ? null : <FlowNote>{note}</FlowNote>}
      <FlowFoot>
        <FlowButton label="Cancel" onPress={onClose} testID="connect-cancel" />
        <FlowButton kind="primary" label={busy ? busyLabel : label} accessibilityLabel={busy ? busyLabel : (accessibilityLabel ?? label)} disabled={!ready} onPress={onMake} testID={testID} />
      </FlowFoot>
    </>
  );
}

export function Problem({ text }: { text: string | null }) {
  return text === null ? null : <RowProblem testID="connect-problem">{text}</RowProblem>;
}
