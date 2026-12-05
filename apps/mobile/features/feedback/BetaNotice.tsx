import { StyleSheet, View } from "react-native";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { useRouter } from "expo-router";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";
import { useInAppMessage } from "../messages/useInAppMessage";

/**
 * "Context is in early beta", once per person.
 *
 * Shown the first time the signed-in app opens after this shipped, which
 * covers people finishing sign-up and people who signed up before it — both
 * are told the same thing once. "Got it" is kept on the account through the
 * in-app message path (`features/messages/`), so another browser, the desktop
 * app or cleared site data does not ask again, and it waits its turn behind
 * anything already on screen. The same sentences are in Settings → Privacy &
 * feedback, which is where "Change in Settings" goes.
 */

const SEEN_KEY = "context.betaNotice.seen.v1";

export const BETA_POINTS = [
  "When something breaks, the app sends us a crash report so we can fix it.",
  "We count which screens get opened, linked to your account, not your name or email.",
  "On the web we record some visits with every word and picture hidden, so we can see where people get stuck.",
  "We never collect your notes, their titles, your folder names or your links, unless you put them in a report yourself.",
] as const;

export function BetaNotice() {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const notice = useInAppMessage({ id: "beta-notice", eligible: true, deviceKey: SEEN_KEY });

  if (!notice.visible) return null;

  const close = (then?: () => void) => {
    notice.dismiss();
    then?.();
  };

  return (
    <Dialog title="Context is in early beta" onClose={() => close()} testID="beta-notice">
      <View style={styles.points}>
        {BETA_POINTS.map((point, index) => (
          <Text
            key={point}
            variant="paneSub"
            style={index === BETA_POINTS.length - 1 ? styles.strong : null}
          >
            {`• ${point}`}
          </Text>
        ))}
      </View>
      <DialogActions>
        <Button
          label="Change in Settings"
          variant="dialog"
          onPress={() => close(() => router.setParams({ settings: "feedback" }))}
          testID="beta-notice-settings"
        />
        <Button label="Got it" variant="dialogPrimary" onPress={() => close()} testID="beta-notice-ok" />
      </DialogActions>
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    points: { gap: 8 },
    strong: { color: colors.text },
  });
