import { StyleSheet } from "react-native";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";

/**
 * Why a press of New meeting did not open a microphone.
 *
 * ## What is left of the destination sheet, and why it is only this
 *
 * The sheet asked where the meeting should go, said what happens to the audio,
 * and offered a way to the meetings already recorded. The question is gone —
 * `useMeetingFlow` argues that — and with it the rows, the switch and the
 * heading. What could not go with it is the **refusal**: two states stop a
 * press, and a control that answers one of them by doing nothing is the defect
 * this feature keeps closing at every layer.
 *
 * So this is the sentence and the one thing that can be done about it.
 *
 * ## The title
 *
 * It had none: the heading would restate the sentence under it. It now sits
 * on the shared `Dialog` (Urkel's dialog sweep, audit item A-H2), which
 * always has one, and Steve picked the words (Dec 6, 2026): "This meeting
 * can't start". The sentence under it still says why.
 */
export function MeetingRefusal({
  reason,
  onClaimName,
  onClose,
}: {
  /** The refusal, in words. Never a code, never an apology. */
  reason: string;
  /**
   * Claim an @name, for the one refusal that has something to press.
   *
   * `null` where there is nothing to offer — a device that has not opened a
   * context yet fixes itself a moment later, and a button that said so would
   * be a button whose only effect is to close a dialog that already closes on
   * its scrim. It is also `null` on the demo console, where there is no real
   * account behind the offer.
   */
  onClaimName: (() => void) | null;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);

  return (
    <Dialog title={MEETING_REFUSAL_TITLE} onClose={onClose} testID="meeting-refusal">
      <Text variant="rowSub" style={styles.reason} testID="meeting-refusal-reason">
        {reason}
      </Text>
      <DialogActions>
        <Button label="Not now" variant="dialog" onPress={onClose} testID="meeting-refusal-close" />
        {onClaimName === null ? null : (
          <Button
            label="Claim your @name"
            variant="dialogPrimary"
            onPress={onClaimName}
            testID="meeting-refusal-claim"
          />
        )}
      </DialogActions>
    </Dialog>
  );
}

/** The dialog's title (Steve, Dec 6, 2026). */
export const MEETING_REFUSAL_TITLE = "This meeting can't start";

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    reason: { color: colors.text2 },
  });
