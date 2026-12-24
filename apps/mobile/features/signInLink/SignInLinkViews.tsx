import { StyleSheet, View } from "react-native";
import { Busy } from "../design/components/Busy";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useColors, useThemedStyles } from "../design/theme";
import { space } from "../design/tokens";
import { CodeBoxes, OTP_LENGTH } from "../auth/CodeBoxes";
import { OneSignInFrame, makeOneSignInStyles } from "../auth/oneSignIn/OneSignInFrame";

/**
 * What `/signin/<token>` draws, in the one sign-in's own frame: the button that texts a code, the code boxes, and a
 * link past its day. State and calls are `SignInLinkScreen`'s; `SignInLinkFixture` draws every state for shots.
 */

/** The button. Another way in is offered only once a press sent nothing, which is when its words name one. */
export function LinkAskView({
  sending,
  error,
  onSend,
  onAnotherWay,
}: {
  sending: boolean;
  error: string | null;
  onSend: () => void;
  onAnotherWay: () => void;
}) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();
  return (
    <OneSignInFrame testID="signin-link-page">
      <Text role="heading" aria-level={1} style={styles.title}>
        Sign in to connect Gmail
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        We'll text a six-digit code to your phone.
      </Text>
      <View style={styles.first}>
        <Button
          label="Text me a code"
          kind="primary"
          size="lg"
          disabled={sending}
          onPress={onSend}
          trailing={sending ? <Busy color={colors.primaryDisabledLabel} /> : null}
          style={styles.block}
          testID="signin-link-send"
        />
      </View>
      {error !== null && !sending ? (
        <>
          <Text variant="error" role="alert" style={styles.error}>
            {error}
          </Text>
          <View style={[styles.links, touch.links]}>
            <TextLink style={[styles.plainLink, touch.link]} label="Use email instead" onPress={onAnotherWay} testID="signin-link-other" />
          </View>
        </>
      ) : null}
    </OneSignInFrame>
  );
}

/** The code boxes, worded and laid out as the one sign-in's own code step. */
export function LinkCodeView({
  sentTo,
  code,
  busy,
  error,
  resent,
  onCode,
  onComplete,
  onResend,
  onAnotherWay,
}: {
  sentTo: string;
  code: string;
  busy: boolean;
  error: string | null;
  resent: boolean;
  onCode: (value: string) => void;
  onComplete: (value: string) => void;
  onResend: () => void;
  onAnotherWay: () => void;
}) {
  const styles = useThemedStyles(makeOneSignInStyles);
  return (
    <OneSignInFrame testID="signin-link-page">
      <Text role="heading" aria-level={1} style={styles.title}>
        Check your texts
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        We sent a six-digit code to{" "}
        <Text variant="rowSub" style={styles.strong}>
          {sentTo}
        </Text>
        .
      </Text>
      <View style={[styles.first, styles.codeRow]}>
        <CodeBoxes
          value={code}
          editable={!busy}
          invalid={error !== null}
          onChange={(value) => {
            onCode(value);
            // The sixth digit is the submit.
            if (value.length === OTP_LENGTH && !busy) onComplete(value);
          }}
          testID="login-code"
        />
      </View>
      {resent ? (
        <Text variant="foot" role="status" style={styles.status}>
          A new code is on its way. The last one no longer works.
        </Text>
      ) : null}
      {error ? (
        <Text variant="error" role="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={[styles.links, touch.links]}>
        <TextLink style={[styles.plainLink, touch.link]} label="Send a new code" disabled={busy} onPress={onResend} testID="login-resend" />
        <TextLink style={[styles.plainLink, touch.link]} label="Sign in another way" disabled={busy} onPress={onAnotherWay} testID="signin-link-other" />
      </View>
    </OneSignInFrame>
  );
}

/** A link past its day: signing in with the phone still gets them to the same place. */
export function LinkExpiredView({ onSignIn }: { onSignIn: () => void }) {
  const styles = useThemedStyles(makeOneSignInStyles);
  return (
    <OneSignInFrame testID="signin-link-page">
      <Text role="heading" aria-level={1} style={styles.title}>
        This link has expired
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        Sign in here, or ask Tex for a new link.
      </Text>
      <View style={styles.first}>
        <Button label="Sign in" kind="primary" size="lg" onPress={onSignIn} style={styles.block} testID="signin-link-expired" />
      </View>
    </OneSignInFrame>
  );
}

/** The links under a step are 44 tall for a thumb; the row gives back most of the height that adds. */
const touch = StyleSheet.create({
  link: { minHeight: 44, paddingVertical: 13 },
  links: { marginTop: space.x2 },
});
