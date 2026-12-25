import { Linking, ScrollView, StyleSheet } from "react-native";
import { PRIVACY_POLICY_URL, TRANSCRIPTION_CONSENT_COPY } from "@context/shared";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../design/theme";

/**
 * "Use AI for meeting notes?", asked before any recording audio or meeting
 * notes go to an AI provider (`docs/decisions/meetings/transcription-consent.md`).
 *
 * App Review rejected build 12 under 5.1.1(i)/5.1.2(i): the microphone prompt
 * says the app will hear you, not that a third-party AI service will. So this
 * says, in one line, that audio and notes go to AI providers and what for, and
 * links the privacy policy, which names them, with two choices of equal reach:
 *
 *  - **Allow** records the yes on the account, then records.
 *  - **Not now** writes nothing, sends nothing and opens nothing: the meeting
 *    runs as typed notes only. Dismissing the card (the scrim, Escape, the
 *    Android back button) is the same as Not now, never a yes.
 *
 * It is the shared `Dialog` (Urkel's dialog sweep, Dec 6, 2026): a card on a
 * computer or an iPad, a sheet on a phone. The words scroll inside it, so the
 * whole disclosure and both buttons stay reachable on a small iPhone with the
 * largest text size, and the Dialog keeps both orientations on an iPad.
 */
export function TranscriptionConsent({
  onAllow,
  onDecline,
  busy = false,
  failed = null,
  copy = TRANSCRIPTION_CONSENT_COPY,
  card = false,
}: {
  onAllow: () => void;
  onDecline: () => void;
  /** The yes is being saved: Allow is held so it cannot be sent twice. */
  busy?: boolean;
  /** Why the yes did not save, said under the buttons. */
  failed?: string | null;
  /** The words, where it asks about something other than meetings (`features/voice/phone`). */
  copy?: { [K in keyof typeof TRANSCRIPTION_CONSENT_COPY]: string };
  /** A centred card on a phone too. */
  card?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);

  return (
    <Dialog
      title={copy.title}
      onClose={onDecline}
      {...(card ? { sheet: false } : {})}
      testID="transcription-consent"
      scrimProps={{ testID: "transcription-consent-scrim" }}
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
        <Text variant="rowSub" style={styles.body}>
          {copy.body}
        </Text>
        <TextLink
          label={copy.privacyLink}
          onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})}
          testID="transcription-consent-privacy"
        />
      </ScrollView>
      <DialogActions>
        <Button label={copy.decline} variant="dialog" onPress={onDecline} testID="transcription-consent-decline" />
        <Button
          label={copy.allow}
          variant="dialogPrimary"
          onPress={onAllow}
          disabled={busy}
          testID="transcription-consent-allow"
        />
      </DialogActions>
      {failed !== null ? (
        <Text variant="foot" style={styles.failed} accessibilityLiveRegion="polite">
          {failed}
        </Text>
      ) : null}
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    scroll: { flexGrow: 0, flexShrink: 1 },
    content: { gap: 12 },
    body: { color: colors.text },
    failed: { color: colors.warnText },
  });
