import { useState } from "react";
import { Platform, View } from "react-native";
import { Busy } from "../../design/components/Busy";
import { useLocalSearchParams } from "expo-router";
import { Button } from "../../design/components/Button";
import { TextField } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useColors, useThemedStyles } from "../../design/theme";
import { GoogleMark } from "../gmailFirst/GoogleMark";
import { SHARED_NOTE_INTRO, SHARED_NOTE_TITLE, isSharedNoteNext } from "../sharedNoteNext";
import { ALREADY_HEADING, JOINED_HEADING, WAITLIST_WHY } from "../phoneSignIn";
import { useEmailSignIn } from "../useEmailSignIn";
import { usePhoneSignIn } from "../usePhoneSignIn";
import { WaitlistResult } from "../WaitlistResult";
import { CodeStep } from "./CodeStep";
import { contactShape, phoneForDisplay, phoneFromTyped } from "./contactShape";
import { fromTex, oneSignInNext, welcomeTitle } from "./destination";
import { startGoogleSignIn } from "./googleStart";
import { NameStep } from "./NameStep";
import { OneSignInFrame, OrDivider, makeOneSignInStyles } from "./OneSignInFrame";
import { useAfterSignIn } from "./useAfterSignIn";

export const GOOGLE_UNAVAILABLE = "Google sign-in isn't available right now. Use your phone or email.";
/** This field has no country picker, so a number it cannot read is fixed by typing the country code. */
export const NOT_A_NUMBER = "That number doesn't look right. For a number outside the US, start with + and the country code.";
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
  // A link to a note somebody shared: say so, and which email opens it, before asking (`sharedNoteNext.ts`).
  const sharedNote = isSharedNoteNext(next);
  const after = useAfterSignIn(next);

  const email = useEmailSignIn({ source: "login", onSignedIn: after.markSignedIn, clearsWrongCode: true });
  const [typed, setTyped] = useState("");
  const [using, setUsing] = useState<"email" | "phone" | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const phone = usePhoneSignIn({
    onSignedIn: after.markSignedIn,
    onUnavailable: () => setFieldError("Texted codes aren't available right now. Use your email."),
  });
  const shape = contactShape(typed);
  const busy = email.submitting || phone.submitting;
  const spinner = busy ? <Busy color={colors.primaryDisabledLabel} /> : null;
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
    return (
      <OneSignInFrame testID="login-page">
        <CodeStep
          to={codeFor.to}
          where={codeFor.where}
          flow={codeFor.where === "email" ? email : phone}
          busy={busy}
          mailed={codeFor.where !== "email" || email.mailsCode}
          onResend={() => void (codeFor.where === "email" ? email.resend() : phone.send(true))}
          onUsePassword={codeFor.where === "email" && email.offersPassword ? email.usePassword : undefined}
          onChange={back}
        />
      </OneSignInFrame>
    );
  }

  if (using === "email" && email.step === "password") {
    return (
      <OneSignInFrame testID="login-page">
        <Text role="heading" aria-level={1} style={styles.title}>
          Enter your password
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          <Text variant="rowSub" style={styles.strong}>
            {email.email.trim()}
          </Text>{" "}
          signs in with the password you were given.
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
            onSubmitEditing={() => {
              if (!busy) void email.verifyPassword();
            }}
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
        <View style={styles.links}>
          <TextLink style={styles.plainLink} label="Use a different email" disabled={busy} onPress={back} testID="login-change" />
        </View>
      </OneSignInFrame>
    );
  }

  const error = fieldError ?? (using === "email" ? email.error : using === "phone" ? (phone.startStatus === "invalid_phone" && phone.error ? NOT_A_NUMBER : phone.error) : null);
  return (
    <OneSignInFrame testID="login-page" legal>
      <View testID="one-sign-in-welcome">
        <Text role="heading" aria-level={1} style={styles.title}>
          {sharedNote ? SHARED_NOTE_TITLE : welcomeTitle(tex)}
        </Text>
        {sharedNote ? (
          <Text variant="rowSub" style={styles.sub} testID="one-sign-in-shared-note">
            {SHARED_NOTE_INTRO}
          </Text>
        ) : null}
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
