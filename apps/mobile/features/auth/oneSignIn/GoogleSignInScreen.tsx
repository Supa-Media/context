import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMutation, useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useColors, useThemedStyles } from "../../design/theme";
import { CodeBoxes, OTP_LENGTH } from "../CodeBoxes";
import { PhoneNumberField } from "../PhoneNumberField";
import { ALREADY_HEADING, JOINED_HEADING, WAITLIST_WHY } from "../phoneSignIn";
import { usePhoneSignIn } from "../usePhoneSignIn";
import { phoneForDisplay } from "./contactShape";
import { fromTex, oneSignInNext } from "./destination";
import { storedGoogleKey } from "./googleStart";
import { googleStep, type GoogleState } from "./googleStep";
import { NameStep } from "./NameStep";
import { OneSignInFrame, makeOneSignInStyles } from "./OneSignInFrame";
import { useAfterSignIn } from "./useAfterSignIn";

/** The provider `apps/convex/auth.ts` registers for finishing a Google sign-in. */
export const GOOGLE_PROVIDER = "google";
export const EMAIL_CODE_WRONG = "That code isn't right. Check the newest email.";
export const PHONE_CODE_WRONG = "That code isn't right. Check the newest text.";
export const SIGN_IN_FAILED = "That didn't go through. Start again from the sign-in page.";
export const NEW_ACCOUNT_FAILED = "We couldn't make an account with that Google address. Use your phone number.";
export const ATTACH_FAILED = "You're signed in, but Google wasn't added to your account. You can add it by signing in with Google again later.";

/** Back to `/login`, keeping `next` and `from`. */
export function loginAgainHref(next: string | undefined, tex: boolean): string {
  const query = new URLSearchParams();
  if (next !== undefined && next !== "") query.set("next", next);
  if (tex) query.set("from", "tex");
  const text = query.toString();
  return text === "" ? "/login" : `/login?${text}`;
}

type Local = "idle" | "signingIn" | "waitAttach" | "attaching" | "attachFailed" | "failed" | "done";

/**
 * `/login/google` (step 3 contract): where Google's callback lands with `g`. Reads this tab's key, asks
 * `oneSignIn.googleState`, and runs the matching step: sign in at once; a mailed code; the phone (texted code,
 * and "I'm new" when allowed); Google's emailed proof after a phone sign-in into an account with an email; or a
 * refusal in plain words with the way back to `/login`.
 */
export function GoogleSignInScreen() {
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ g?: string | string[]; next?: string | string[]; from?: string | string[] }>();
  const g = (Array.isArray(params.g) ? params.g[0] : params.g) ?? "";
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const next = oneSignInNext(rawNext);
  const tex = fromTex(params.from);
  const [key] = useState(storedGoogleKey);
  const asks = g !== "" && key !== null;
  const state = useQuery(api.functions.oneSignIn.googleState, asks ? { g, key: key! } : "skip") as GoogleState | undefined;
  const step = googleStep(state, { g: g !== "", key: key !== null });

  const { signIn } = useAuthActions();
  const attachGoogle = useMutation(api.functions.oneSignIn.attachGoogle);
  const [local, setLocal] = useState<Local>("idle");
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const after = useAfterSignIn(next, local !== "done");
  const phone = usePhoneSignIn({ onSignedIn: () => undefined, onUnavailable: () => setError("Texted codes aren't available right now.") });
  const started = useRef(false);

  async function finish(args: Record<string, unknown>, then: Local, wrong: string): Promise<void> {
    setError(null);
    setLocal("signingIn");
    try {
      const result = await signIn(GOOGLE_PROVIDER, { g, key: key!, ...args });
      if (result.signingIn) {
        setLocal(then);
        after.markSignedIn();
        return;
      }
    } catch {
      // Said below in plain words; never the provider's own error.
    }
    setError(wrong);
    setCode("");
    setLocal("idle");
  }

  // Ready: sign in at once, once.
  useEffect(() => {
    if (step.step !== "signingIn" || started.current) return;
    started.current = true;
    void finish({}, "done", SIGN_IN_FAILED).then(() => setLocal((now) => (now === "idle" ? "failed" : now)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.step]);

  // After a phone sign-in: attach Google through the emailed proof, or go on when the row was spent.
  useEffect(() => {
    if (local !== "waitAttach" || state === undefined) return;
    if (state.kind === "attach_needs_email_proof") {
      setLocal("attaching");
      attachGoogle({ g, key: key! })
        .then(() => setLocal("done"))
        .catch(() => setLocal("attachFailed"));
    } else if (state.kind !== "phone") setLocal("done");
  }, [local, state, attachGoogle, g, key]);

  const back = () => router.replace(loginAgainHref(rawNext, tex));

  if (after.asksName) {
    return (
      <OneSignInFrame testID="google-sign-in">
        <NameStep onDone={after.land} />
      </OneSignInFrame>
    );
  }

  if (local === "attachFailed") {
    return (
      <OneSignInFrame testID="google-sign-in">
        <Text role="heading" aria-level={1} style={styles.title}>
          You're signed in
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          {ATTACH_FAILED}
        </Text>
        <View style={styles.first}>
          <Button label="Continue" kind="primary" size="lg" onPress={() => setLocal("done")} style={styles.block} testID="google-continue" />
        </View>
      </OneSignInFrame>
    );
  }

  if (local === "failed" || step.step === "refused") {
    const title = step.step === "refused" ? step.title : "That Google sign-in didn't finish";
    const message = step.step === "refused" ? step.message : SIGN_IN_FAILED;
    // A spent row reads "expired" once this screen has signed in: that is not a refusal.
    if (local === "idle" || local === "failed") {
      return (
        <OneSignInFrame testID="google-sign-in">
          <View testID="google-refused">
            <Text role="heading" aria-level={1} style={styles.title}>
              {title}
            </Text>
            <Text variant="rowSub" style={styles.sub}>
              {message}
            </Text>
            <View style={styles.first}>
              <Button label="Back to sign in" kind="primary" size="lg" onPress={back} style={styles.block} testID="google-back" />
            </View>
          </View>
        </OneSignInFrame>
      );
    }
  }

  if (local !== "idle" || step.step === "loading" || step.step === "signingIn" || step.step === "attach") {
    return (
      <OneSignInFrame testID="google-sign-in">
        <View testID="google-working" style={styles.working}>
          <Text role="heading" aria-level={1} style={styles.title}>
            {local === "attaching" ? "Adding Google to your account" : "Signing you in"}
          </Text>
          <ActivityIndicator color={colors.text2} size="small" />
        </View>
      </OneSignInFrame>
    );
  }

  const errorLine = error ?? phone.error;
  const errorView = errorLine ? (
    <Text variant="error" role="alert" style={styles.error}>
      {errorLine}
    </Text>
  ) : null;

  if (step.step === "emailCode") {
    return (
      <OneSignInFrame testID="google-sign-in">
        <View testID="google-email-code">
          <Text role="heading" aria-level={1} style={styles.title}>
            Check your email
          </Text>
          <Text variant="rowSub" style={styles.sub}>
            To finish with Google, enter the six-digit code we sent to{" "}
            <Text variant="rowSub" style={styles.strong}>
              {step.masked}
            </Text>
            .
          </Text>
          <View style={[styles.first, styles.codeRow]}>
            <CodeBoxes
              onSheet
              value={code}
              onChange={(value) => {
                setCode(value);
                setError(null);
                if (value.length === OTP_LENGTH) void finish({ emailCode: value }, "done", EMAIL_CODE_WRONG);
              }}
              invalid={error !== null}
              testID="google-email-code-boxes"
            />
          </View>
          {errorView}
          <View style={styles.links}>
            <TextLink style={styles.plainLink} label="Sign in another way" onPress={back} testID="google-back" />
          </View>
        </View>
      </OneSignInFrame>
    );
  }

  // The phone step: the number, then its texted code; or the waitlist for a number nobody let in.
  if (phone.waitlist !== null) {
    return (
      <OneSignInFrame testID="google-sign-in">
        <Text role="heading" aria-level={1} style={styles.title}>
          {phone.waitlist === "joined" ? JOINED_HEADING : ALREADY_HEADING}
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          {WAITLIST_WHY}
        </Text>
        <View style={styles.links}>
          <TextLink style={styles.plainLink} label="Use a different number" onPress={phone.changeNumber} testID="google-phone-change" />
        </View>
      </OneSignInFrame>
    );
  }

  if (phone.sentTo !== null) {
    return (
      <OneSignInFrame testID="google-sign-in">
        <View testID="google-phone-code">
          <Text role="heading" aria-level={1} style={styles.title}>
            Check your texts
          </Text>
          <Text variant="rowSub" style={styles.sub}>
            We sent a six-digit code to{" "}
            <Text variant="rowSub" style={styles.strong}>
              {phoneForDisplay(phone.sentTo)}
            </Text>
            .
          </Text>
          <View style={[styles.first, styles.codeRow]}>
            <CodeBoxes
              onSheet
              value={code}
              onChange={(value) => {
                setCode(value);
                setError(null);
                if (value.length === OTP_LENGTH) void finish({ phone: phone.sentTo, code: value }, "waitAttach", PHONE_CODE_WRONG);
              }}
              invalid={errorLine !== null}
              testID="google-phone-code-boxes"
            />
          </View>
          {errorView}
          <View style={styles.links}>
            <TextLink style={styles.plainLink} label="Send a new code" disabled={phone.submitting} onPress={() => void phone.send(true)} testID="google-phone-resend" />
            <TextLink style={styles.plainLink} label="Use a different number" onPress={phone.changeNumber} testID="google-phone-change" />
          </View>
        </View>
      </OneSignInFrame>
    );
  }

  const allowNew = step.step === "phone" && step.allowNew;
  return (
    <OneSignInFrame testID="google-sign-in" legal>
      <View testID="google-phone">
        <Text role="heading" aria-level={1} style={styles.title}>
          What's your phone number?
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          We don't know that Google email yet. Your phone number finds your account, or starts a new one.
        </Text>
        <View style={styles.first}>
          <PhoneNumberField
            value={phone.phone}
            onChangeText={phone.setPhone}
            editable={!phone.submitting}
            onSubmitEditing={() => {
              if (phone.canSend && !phone.submitting) void phone.send();
            }}
            testID="google-phone-field"
          />
        </View>
        {errorView}
        <View style={styles.gap}>
          <Button
            label="Text me a code"
            kind="primary"
            size="lg"
            disabled={phone.submitting || !phone.canSend}
            onPress={() => void phone.send()}
            trailing={phone.submitting ? <ActivityIndicator color={colors.primaryDisabledLabel} size="small" /> : null}
            style={styles.block}
            testID="google-phone-send"
          />
        </View>
        <View style={styles.links}>
          {allowNew ? (
            <TextLink style={styles.plainLink} label="I'm new here" onPress={() => void finish({ newAccount: true }, "done", NEW_ACCOUNT_FAILED)} testID="google-new" />
          ) : null}
          <TextLink style={styles.plainLink} label="Sign in another way" onPress={back} testID="google-back" />
        </View>
      </View>
    </OneSignInFrame>
  );
}
