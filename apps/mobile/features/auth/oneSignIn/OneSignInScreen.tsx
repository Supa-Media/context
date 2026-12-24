import { useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Button } from "../../design/components/Button";
import { TextField } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useColors, useThemedStyles } from "../../design/theme";
import { CodeBoxes, OTP_LENGTH } from "../CodeBoxes";
import { GoogleMark } from "../gmailFirst/GoogleMark";
import { ALREADY_HEADING, JOINED_HEADING, WAITLIST_WHY } from "../phoneSignIn";
import { useEmailSignIn } from "../useEmailSignIn";
import { usePhoneSignIn } from "../usePhoneSignIn";
import { WaitlistResult } from "../WaitlistResult";
import { contactShape, phoneForDisplay, phoneFromTyped } from "./contactShape";
import { fromTex, oneSignInNext, welcomeTitle } from "./destination";
import { startGoogleSignIn } from "./googleStart";
import { NameStep } from "./NameStep";
import { OneSignInFrame, OrDivider, makeOneSignInStyles } from "./OneSignInFrame";
import { useAfterSignIn } from "./useAfterSignIn";

export const GOOGLE_UNAVAILABLE = "Google sign-in isn't available right now. Use your phone or email.";
export const NOT_A_CONTACT = "Enter a phone number or an email address.";

/**
 * `/login` when the one sign-in is on (step 3, the sign-in sketch): one question per screen. Welcome ("Continue
 * with Google" on the web when Google is set up, a thin "or", one "Phone or email" field), then the code, then a
 * name for an account with none, then they land: on `next`, or on their Tex page when there is none.
 *
 * The field's shape picks today's flow (`contactShape`): an address runs `useEmailSignIn` (waitlist question, then
 * the mailed code), a number runs `usePhoneSignIn` (the texted code). Both providers are unchanged.
 */
export function OneSignInScreen({ google }: { google: boolean }) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();
  const params = useLocalSearchParams<{ next?: string | string[]; from?: string | string[] }>();
  const next = oneSignInNext(params.next);
  const tex = fromTex(params.from);
  const after = useAfterSignIn(next);

  const email = useEmailSignIn({ source: "login", onSignedIn: after.markSignedIn });
  const [typed, setTyped] = useState("");
  const [using, setUsing] = useState<"email" | "phone" | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const phone = usePhoneSignIn({
    onSignedIn: after.markSignedIn,
    onUnavailable: () => setFieldError("Texted codes aren't available right now. Use your email."),
  });
  const shape = contactShape(typed);
  const busy = email.submitting || phone.submitting;
  const spinner = busy ? <ActivityIndicator color={colors.primaryDisabledLabel} size="small" /> : null;
  const showGoogle = google && Platform.OS === "web";

  function change(value: string) {
    setTyped(value);
    setFieldError(null);
    const now = contactShape(value);
    if (now === "phone") phone.setPhone(phoneFromTyped(value));
    else email.setEmail(value);
  }

  function submit() {
    if (busy) return;
    if (shape === "email") {
      setUsing("email");
      void email.submitEmail();
    } else if (shape === "phone") {
      setUsing("phone");
      void phone.send();
    } else setFieldError(NOT_A_CONTACT);
  }

  async function continueWithGoogle() {
    if (!(await startGoogleSignIn(next, tex))) setFieldError(GOOGLE_UNAVAILABLE);
  }

  function back() {
    setUsing(null);
    email.changeEmail();
    phone.changeNumber();
  }

  if (after.asksName) {
    return (
      <OneSignInFrame testID="login-page">
        <NameStep onDone={after.land} />
      </OneSignInFrame>
    );
  }

  if (using === "email" && (email.step === "joined" || email.step === "already")) {
    return (
      <OneSignInFrame testID="login-page">
        <WaitlistResult flow={email} />
      </OneSignInFrame>
    );
  }

  if (using === "phone" && phone.waitlist !== null) {
    return (
      <OneSignInFrame testID="login-page">
        <Text role="heading" aria-level={1} style={styles.title}>
          {phone.waitlist === "joined" ? JOINED_HEADING : ALREADY_HEADING}
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          {WAITLIST_WHY}
        </Text>
        <View style={styles.links}>
          <TextLink style={styles.plainLink} label="Use a different number or email" onPress={back} testID="one-sign-in-back" />
        </View>
      </OneSignInFrame>
    );
  }

  const codeFor =
    using === "email" && email.step === "verify"
      ? { to: email.email.trim(), where: "email" as const }
      : using === "phone" && phone.sentTo !== null
        ? { to: phoneForDisplay(phone.sentTo), where: "texts" as const }
        : null;

  if (codeFor !== null) {
    const flow = codeFor.where === "email" ? email : phone;
    const error = flow.error;
    return (
      <OneSignInFrame testID="login-page">
        <View testID="one-sign-in-code">
          <Text role="heading" aria-level={1} style={styles.title}>
            {codeFor.where === "email" ? "Check your email" : "Check your texts"}
          </Text>
          <Text variant="rowSub" style={styles.sub}>
            We sent a six-digit code to{" "}
            <Text variant="rowSub" style={styles.strong}>
              {codeFor.to}
            </Text>
            .
          </Text>
          <View style={[styles.first, styles.codeRow]}>
            <CodeBoxes
              onSheet
              value={flow.code}
              editable={!busy}
              invalid={error !== null}
              onChange={(value) => {
                flow.setCode(value);
                // The sixth digit is the submit.
                if (value.length === OTP_LENGTH && !busy) void flow.verify(value);
              }}
              testID="login-code"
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
          <View style={styles.links}>
            <TextLink style={styles.plainLink}
              label="Send a new code"
              disabled={busy}
              onPress={() => void (codeFor.where === "email" ? email.resend() : phone.send(true))}
              testID="login-resend"
            />
            <TextLink style={styles.plainLink}
              label={codeFor.where === "email" ? "Use a different email" : "Use a different number"}
              disabled={busy}
              onPress={back}
              testID="login-change"
            />
          </View>
        </View>
      </OneSignInFrame>
    );
  }

  if (using === "email" && email.step === "password") {
    return (
      <OneSignInFrame testID="login-page">
        <Text role="heading" aria-level={1} style={styles.title}>
          Enter your password
        </Text>
        <View style={styles.first}>
          <TextField
            label="Password"
            size="lg"
            value={email.password}
            onChangeText={email.setPassword}
            secureTextEntry
            autoComplete="current-password"
            editable={!busy}
            onSubmitEditing={() => void email.verifyPassword()}
            testID="login-password"
          />
        </View>
        {email.error ? (
          <Text variant="error" role="alert" style={styles.error}>
            {email.error}
          </Text>
        ) : null}
        <View style={styles.gap}>
          <Button
            label="Sign in"
            kind="primary"
            size="lg"
            disabled={busy || !email.canSubmit}
            onPress={() => void email.verifyPassword()}
            trailing={spinner}
            style={styles.block}
            testID="login-submit"
          />
        </View>
      </OneSignInFrame>
    );
  }

  const error = fieldError ?? (using === "email" ? email.error : using === "phone" ? phone.error : null);
  return (
    <OneSignInFrame testID="login-page" legal>
      <View testID="one-sign-in-welcome">
        <Text role="heading" aria-level={1} style={styles.title}>
          {welcomeTitle(tex)}
        </Text>
        {showGoogle ? (
          <>
            <View style={styles.first}>
              <Button
                label="Continue with Google"
                kind="quiet"
                size="lg"
                disabled={busy}
                onPress={() => void continueWithGoogle()}
                leading={<GoogleMark size={20} />}
                style={styles.block}
                testID="one-sign-in-google"
              />
            </View>
            <OrDivider />
          </>
        ) : null}
        <View style={showGoogle ? undefined : styles.first}>
          <TextField
            label="Phone or email"
            labelHidden
            size="lg"
            value={typed}
            onChangeText={change}
            placeholder="Phone or email"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            editable={!busy}
            onSubmitEditing={submit}
            testID="login-contact"
          />
        </View>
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
            disabled={busy}
            onPress={submit}
            trailing={spinner}
            style={styles.block}
            testID="login-submit"
          />
        </View>
      </View>
    </OneSignInFrame>
  );
}
