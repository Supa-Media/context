import { View } from "react-native";
import { Busy } from "../design/components/Busy";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useColors, useThemedStyles } from "../design/theme";
import { CodeBoxes, OTP_LENGTH } from "./CodeBoxes";
import { makeOneSignInStyles } from "./oneSignIn/OneSignInFrame";
import { PhoneNumberField } from "./PhoneNumberField";
import { ALREADY_HEADING, JOINED_HEADING, PHONE_SIGN_IN_HEADING, WAITLIST_WHY } from "./phoneSignIn";
import type { PhoneSignIn } from "./usePhoneSignIn";

/**
 * The phone half of the sign-in page (board p1): a number, then the texted
 * code. A number not let in yet goes on the waitlist, said here in place
 * ("login and waitlist sign up" by phone, Dev2 2026-10-09). Email stays one
 * small link away. `usePhoneSignIn` is the state; the
 * page around it (`LoginScreen`) draws the #.
 */
export function PhoneSignInForm({
  flow,
  onUseEmail,
  headingLevel = 1,
}: {
  flow: PhoneSignIn;
  onUseEmail: () => void;
  /** The sign-in page's heading is its page's; a landing page has its own h1, so it asks for 2. */
  headingLevel?: 1 | 2;
}) {
  const colors = useColors();
  const shared = useThemedStyles(makeOneSignInStyles);
  // The homepage has a layout of its own and reads from the left.
  const styles = headingLevel === 1 ? shared : { ...shared, ...FROM_THE_LEFT(shared) };
  const { sentTo, submitting, error } = flow;
  const spinner = submitting ? <Busy color={colors.primaryDisabledLabel} /> : null;

  if (flow.waitlist !== null) {
    return (
      <View testID="login-phone-waitlist">
        <Text role="heading" aria-level={headingLevel} style={styles.title}>
          {flow.waitlist === "joined" ? JOINED_HEADING : ALREADY_HEADING}
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          {WAITLIST_WHY}
        </Text>
        <Text variant="foot" style={styles.status}>
          <TextLink label="Use a different number" onPress={flow.changeNumber} testID="login-phone-change" />
          {" · Invited by email? "}
          <TextLink label="Use email instead" onPress={onUseEmail} testID="login-use-email" />
        </Text>
      </View>
    );
  }

  if (sentTo === null) {
    return (
      <View>
        <Text role="heading" aria-level={headingLevel} style={styles.title}>
          {PHONE_SIGN_IN_HEADING}
        </Text>
        <View style={styles.first}>
          <PhoneNumberField
            value={flow.phone}
            onChangeText={flow.setPhone}
            editable={!submitting}
            onSubmitEditing={() => {
              if (flow.canSend && !submitting) void flow.send();
            }}
            testID="login-phone"
          />
        </View>
        {error ? (
          <Text variant="error" role="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <View style={styles.gap}>
          <Button
            label="Text me a code"
            kind="primary"
            size="lg"
            disabled={submitting || !flow.canSend}
            onPress={() => void flow.send()}
            trailing={spinner}
            style={styles.block}
            testID="login-phone-send"
          />
        </View>
        <Text variant="foot" style={styles.status}>
          No phone?{" "}
          <TextLink label="Use email instead" onPress={onUseEmail} testID="login-use-email" />
        </Text>
      </View>
    );
  }

  return (
    <View>
      <Text role="heading" aria-level={headingLevel} style={styles.title}>
        Check your texts
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        We texted a code to <Text style={styles.strong}>{sentTo}</Text>.
      </Text>
      <View style={[styles.first, styles.codeRow]}>
      <CodeBoxes
        onSheet
        value={flow.code}
        editable={!submitting}
        onChange={(value) => {
          flow.setCode(value);
          if (value.length === OTP_LENGTH && !submitting) void flow.verify(value);
        }}
        testID="login-phone-code"
      />
      </View>
      {flow.resent ? (
        <Text variant="foot" role="status" style={styles.status}>
          A new code is on its way. The last one no longer works.
        </Text>
      ) : null}
      {error ? (
        <Text variant="error" role="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.gap}>
        <Button
          label="Continue"
          kind="primary"
            size="lg"
          disabled={submitting || flow.code.length !== OTP_LENGTH}
          onPress={() => void flow.verify()}
          trailing={spinner}
          style={styles.block}
          testID="login-phone-verify"
        />
      </View>
      <Text variant="foot" style={styles.status}>
        <TextLink label="Text a new code" onPress={() => void flow.send(true)} testID="login-phone-resend" />
        {" · "}
        <TextLink label="Use a different number" onPress={flow.changeNumber} testID="login-phone-change" />
      </Text>
    </View>
  );
}

const FROM_THE_LEFT = (shared: ReturnType<typeof makeOneSignInStyles>) => ({
  title: { ...shared.title, textAlign: "left" as const },
  sub: { ...shared.sub, textAlign: "left" as const },
  status: { ...shared.status, textAlign: "left" as const },
  error: { ...shared.error, textAlign: "left" as const },
  codeRow: { alignSelf: "flex-start" as const },
});
