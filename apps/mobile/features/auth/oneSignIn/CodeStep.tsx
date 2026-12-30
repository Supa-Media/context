import { useEffect, useState } from "react";
import { View } from "react-native";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles } from "../../design/theme";
import { CodeBoxes, OTP_LENGTH } from "../CodeBoxes";
import { ISSUED_CODE_NOT_MAILED, ISSUED_CODE_NOT_RESENT } from "../email";
import { makeOneSignInStyles } from "./OneSignInFrame";

export const CHECKING = "Checking your code";
/** A quick answer needs no message; past this the screen says it is working (UI guide, section 7). */
const CHECKING_AFTER_MS = 1000;

/** What the code step needs of `useEmailSignIn` or `usePhoneSignIn`. */
export interface CodeFlow {
  code: string;
  error: string | null;
  resent: boolean;
  setCode: (value: string) => void;
  verify: (value?: string) => Promise<void>;
}

/**
 * The one sign-in's code step, for a mailed or a texted code. `mailed` is false for an account whose codes staff
 * issue: nothing was sent, so the screen must not say one was (Billy, 2026-11-30). `onUsePassword` is set only for
 * an account that may sign in with a password. The phone check (`PhoneCheckScreen`) asks for its code here too, under
 * its own `ids`.
 */
export function CodeStep({
  to,
  where,
  flow,
  busy = false,
  mailed = true,
  onResend,
  onUsePassword,
  onChange,
  ids = "login",
}: {
  to: string;
  where: "email" | "texts";
  flow: CodeFlow;
  busy?: boolean;
  mailed?: boolean;
  onResend: () => void;
  onUsePassword?: () => void;
  onChange: () => void;
  /** What the step's test ids start with. */
  ids?: string;
}) {
  const styles = useThemedStyles(makeOneSignInStyles);
  // The last thing asked was "is this code right?", not "send another": only that answer can redden the boxes.
  const [tried, setTried] = useState(false);
  const [slow, setSlow] = useState(false);
  const checking = tried && busy;
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setSlow(true), CHECKING_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [checking]);
  const resend = () => {
    setTried(false);
    onResend();
  };
  return (
    <View testID="one-sign-in-code">
      <Text role="heading" aria-level={1} style={styles.title}>
        {!mailed ? "Enter your code" : where === "email" ? "Check your email" : "Check your texts"}
      </Text>
      {mailed ? (
        <Text variant="rowSub" style={styles.sub}>
          We sent a six-digit code to{" "}
          <Text variant="rowSub" style={styles.strong}>
            {to}
          </Text>
          .
        </Text>
      ) : (
        <Text variant="rowSub" style={styles.sub}>
          {ISSUED_CODE_NOT_MAILED}
        </Text>
      )}
      <View style={[styles.first, styles.codeRow]}>
        <CodeBoxes
          onSheet
          value={flow.code}
          editable={!busy}
          invalid={tried && flow.error !== null}
          onChange={(value) => {
            flow.setCode(value);
            // The sixth digit is the submit.
            if (value.length === OTP_LENGTH && !busy) {
              setTried(true);
              void flow.verify(value);
            }
          }}
          testID={`${ids}-code`}
        />
      </View>
      {slow ? (
        <Text variant="foot" role="status" style={styles.status} testID="one-sign-in-checking">
          {CHECKING}
        </Text>
      ) : flow.resent && flow.error === null ? (
        <Text variant="foot" role="status" style={styles.status}>
          {mailed ? "A new code is on its way. The last one no longer works." : ISSUED_CODE_NOT_RESENT}
        </Text>
      ) : null}
      {flow.error ? (
        <Text variant="error" role="alert" style={styles.error}>
          {flow.error}
        </Text>
      ) : null}
      <View style={styles.links}>
        <TextLink style={styles.plainLink} label="Send a new code" disabled={busy} onPress={resend} testID={`${ids}-resend`} />
        <TextLink
          style={styles.plainLink}
          label={where === "email" ? "Use a different email" : "Use a different number"}
          disabled={busy}
          onPress={onChange}
          testID={`${ids}-change`}
        />
        {onUsePassword ? (
          <TextLink
            style={styles.plainLink}
            label="Sign in with a password instead"
            disabled={busy}
            onPress={onUsePassword}
            testID="login-use-password"
          />
        ) : null}
      </View>
    </View>
  );
}
