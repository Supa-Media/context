import { useState, type ReactNode } from "react";
import { RowButton, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowGroup, FlowModal } from "../../flow/Flow";

/**
 * The guide's page: one action per screen, over the workspace, in the frame
 * every page outside the console has (`features/flow/Flow.tsx`).
 *
 * The steps are numbered lines and what is being waited for is a row under
 * them. The picture of the other app is one press away under "See each step",
 * on every window. The count is in the bar and nowhere else.
 */
export function GuideFrame({
  title,
  count,
  picture,
  onBack,
  children,
  rows,
  foot,
  onClose,
}: {
  title: string;
  /** `[n, of]`, or `undefined` on the finish screens. */
  count?: readonly [number, number];
  picture?: ReactNode;
  onBack?: () => void;
  children: ReactNode;
  /** Rows over "See each step", in its own group. */
  rows?: ReactNode;
  foot?: ReactNode;
  onClose: () => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <FlowModal
      title={title}
      testID="agent-setup"
      onRequestClose={onClose}
      foot={foot}
      bar={{
        ...(onBack === undefined ? {} : { back: { label: "Back", onPress: onBack, testID: "agent-setup-back" } }),
        ...(count === undefined ? {} : { progress: `${count[0]} of ${count[1]}`, progressTestID: "agent-setup-count" }),
        onClose,
        closeLabel: "Close the guide",
        closeTestID: "agent-setup-close",
      }}
    >
      {children}
      {rows === undefined && picture === undefined ? null : (
        <FlowGroup>
          {rows}
          {picture === undefined ? null : (
            <SettingsRow
              icon="video"
              title="See each step"
              control={
                <RowButton
                  label={shown ? "Close" : "Show me"}
                  accessibilityLabel={shown ? "Close the picture" : "Show me each step"}
                  expanded={shown}
                  onPress={() => setShown((open) => !open)}
                  testID="agent-setup-show-me"
                />
              }
            />
          )}
          {shown ? picture : null}
        </FlowGroup>
      )}
    </FlowModal>
  );
}
