import { Linking, StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../design/theme";
import { MAC_APP_URL, browserName } from "../capture";

/**
 * What the browser is about to ask, said once, before it asks.
 *
 * Pressing Record in a browser used to open the screen picker at once, with
 * nothing from us first. People read "share your screen" as Context recording
 * their screen, missed the sound switch, and got the same picker at every
 * meeting (Supa Leadership Weekly, 2026-10-17). So the first time — until a
 * share has carried sound in this browser (`callAudioMemory`) — this says what
 * to pick, in the picker's own words, and that only the sound is used.
 *
 * **Continue is the press the picker rides.** `getDisplayMedia` needs a fresh
 * user activation, and this button is one; the original Record press is spent
 * on opening this card.
 *
 * "Nobody on a call? Record the room" starts this one meeting without the
 * picker. It is not a setting: the next meeting asks again, and the call's
 * audio stays on by default (Dev2, 2026-10-01; kept as an option on board m2).
 *
 * It is the shared `Dialog` (Urkel's dialog sweep, Dec 6, 2026): centred on a
 * computer, a sheet on a phone. It used to sit low on the right of the window.
 */
export function CallAudioPrimer({
  onContinue,
  onRoom,
  onClose,
}: {
  onContinue: () => void;
  onRoom: () => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const browser = browserName();
  const asker = browser === "This browser" ? "Your browser" : browser;

  return (
    <Dialog
      title="Record both sides of the call"
      onClose={onClose}
      closable
      testID="meeting-call-audio-primer"
    >
      <Text variant="rowSub" style={styles.body}>
        {`${asker} will ask to share your screen. That's how a browser hears a call in your headphones.`}
      </Text>
      <View style={styles.steps}>
        <Text variant="rowSub" style={styles.body}>
          {"Pick "}
          <Text variant="rowSub" style={styles.strong}>
            Entire screen
          </Text>
          {", then turn on "}
          <Text variant="rowSub" style={styles.strong}>
            Also share system audio
          </Text>
          .
        </Text>
      </View>
      <Text variant="rowSub" style={styles.muted}>
        Only the sound is used. Your screen is never recorded.
      </Text>
      <DialogActions>
        <Button
          label="Continue"
          variant="dialogPrimary"
          onPress={onContinue}
          testID="meeting-call-audio-primer-continue"
        />
      </DialogActions>
      <View style={styles.foot}>
        <TextLink
          label="Nobody on a call? Record the room"
          onPress={onRoom}
          testID="meeting-call-audio-primer-room"
        />
        <Text variant="foot" style={styles.muted}>
          {"No prompt at all in the "}
          <TextLink
            label="Mac app"
            onPress={() => void Linking.openURL(MAC_APP_URL).catch(() => {})}
            testID="meeting-call-audio-primer-mac-app"
          />
          .
        </Text>
      </View>
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    body: { color: colors.text2 },
    strong: { color: colors.text, fontWeight: "700" },
    steps: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      paddingVertical: 10,
    },
    muted: { color: colors.muted },
    foot: { gap: 6 },
  });
