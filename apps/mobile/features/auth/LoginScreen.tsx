import { useState } from "react";
import { View } from "react-native";
import { Busy } from "../design/components/Busy";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button } from "../design/components/Button";
import { TextField } from "../design/components/Input";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useColors, useThemedStyles } from "../design/theme";
import { landAfterSignIn } from "./landing";
import { LOGIN_ROUTE, safeNextRoute } from "./redirect";
import { JOIN_HELPER, signInView, WRONG_EMAIL, type JoinVariant } from "./joinInvite";
import { JoinHeading } from "./JoinHeading";
import { useEmailSignIn } from "./useEmailSignIn";
import { ISSUED_CODE_NOT_MAILED, ISSUED_CODE_NOT_RESENT } from "./email";
import { WaitlistResult } from "./WaitlistResult";
import { CodeBoxes, OTP_LENGTH } from "./CodeBoxes";
import { OneSignInFrame, makeOneSignInStyles } from "./oneSignIn/OneSignInFrame";
import { PhoneSignInForm } from "./PhoneSignInForm";
import { SHARED_NOTE_FOOT, SHARED_NOTE_INTRO, SHARED_NOTE_TITLE, isSharedNoteNext } from "./sharedNoteNext";
import { usePhoneSignIn } from "./usePhoneSignIn";

/**
 * A-01 and A-02 — sign in, then the code. Or the waitlist.
 *
 * Context is invite-only: the address is asked about first, and only one that
 * has been let in goes on to the code. Anybody else sees "you're on the list"
 * right here (`useEmailSignIn`, `WaitlistResult`), and the homepage's
 * `JoinCard` runs the same flow in the page.
 *
 * Two steps against `@convex-dev/auth`'s email provider, configured by
 * `createSupaAuth` in `apps/convex/auth.ts`, which sends a six-digit code that
 * expires in ten minutes — the only reason this screen may say either. The one
 * password is the YC review account's, set by staff for its reviewers
 * (`apps/convex/functions/lib/reviewerPassword.ts`): that address alone gets a
 * password box instead of a code.
 *
 * A `?next=` parameter survives the round trip, narrowed by `safeNextRoute` on
 * the way through. It exists for the consent screen: an AI client sends someone
 * to `/authorize?request_id=…`, and dropping them on the console afterwards
 * would strand the OAuth attempt with nothing to retry.
 *
 * On a wide window the form sits beside a picture of the product (A-01) or of
 * the email just sent (A-02); on a phone it is the form alone, because the
 * picture is decoration and the keyboard already takes half the screen.
 *
 * `/join/<token>` is this screen too, with `join` set: a friend's invite puts
 * who invited them (or that the link no longer works) above the same field, and
 * on a working invite an address that is not let in is the wrong address, said
 * as an error rather than as a place on the waitlist (`joinInvite.ts`).
 *
 * The page opens on email (Dev2, 2026-11-04), as the homepage has since
 * 2026-10-28: context.lc markets Context and tex.lc markets Tex. "Sign in with
 * your phone instead" swaps in `PhoneSignInForm` (board p1, 2026-10-09): a
 * phone an account holds, or one staff let in, signs in with a texted code,
 * and any other number joins the waitlist in place.
 */
export function LoginScreen({ join }: { join?: JoinVariant }) {
  const colors = useColors();
  const styles = useThemedStyles(makeOneSignInStyles);
  const router = useRouter();
  const params = useLocalSearchParams<{ next?: string | string[] }>();
  const next = safeNextRoute(Array.isArray(params.next) ? params.next[0] : params.next);

  // A real navigation on the web, not a client-side replace — see
  // `landAfterSignIn` for the URL that hop was measured losing.
  const onSignedIn = () => landAfterSignIn(next, (href) => router.replace(href));
  const flow = useEmailSignIn({ source: "login", onSignedIn });
  // A link to a note in a workspace open to somebody's email domain: email
  // first, and the copy says what happens next (`sharedNoteNext.ts`).
  const sharedNote = join === undefined && isSharedNoteNext(next);
  // Email first (Dev2, 2026-11-04: "for context right now the default sign in
  // should be email"), the homepage's order since 2026-10-28; the phone is the
  // link under the field.
  const [mode, setMode] = useState<"phone" | "email">("email");
  const phoneFlow = usePhoneSignIn({ onSignedIn, onUnavailable: () => setMode("email") });
  const { step, email, code, password, submitting, error, resent, canSubmit } = flow;
  const view = signInView(join, step);
  const asking = view === "request" || view === "wrongEmail";

  const spinner = submitting ? <Busy color={colors.primaryDisabledLabel} /> : null;
  const submit = (label: string, press: () => Promise<void>) => (
    <View style={styles.gap}>
      <Button
        label={label}
        kind="primary"
        size="lg"
        disabled={submitting || !canSubmit}
        onPress={() => void press()}
        trailing={spinner}
        style={styles.block}
        testID="login-submit"
      />
    </View>
  );
  const problem = error ? (
    <Text variant="error" role="alert" style={styles.error}>
      {error}
    </Text>
  ) : null;

  if (mode === "phone") {
    return (
      <OneSignInFrame testID="login-page">
        <PhoneSignInForm flow={phoneFlow} onUseEmail={() => setMode("email")} />
      </OneSignInFrame>
    );
  }

  if (view === "waitlist") {
    return (
      <OneSignInFrame testID="login-page">
        <WaitlistResult flow={flow} />
        {problem}
      </OneSignInFrame>
    );
  }

  if (asking) {
    return (
      <OneSignInFrame testID="login-page">
        {join ? (
          <JoinHeading variant={join} />
        ) : (
          <>
            <Text role="heading" aria-level={1} style={styles.title}>
              {sharedNote ? SHARED_NOTE_TITLE : "Notes for your team and your AI tools"}
            </Text>
            {sharedNote ? (
              <Text variant="rowSub" style={styles.sub}>
                {SHARED_NOTE_INTRO}
              </Text>
            ) : null}
          </>
        )}
        <View style={styles.first}>
          <TextField
            label="Email"
            labelHidden
            size="lg"
            value={email}
            onChangeText={(value) => {
              // Editing the address after "wrong email" is the retry.
              if (view === "wrongEmail") flow.changeEmail();
              flow.setEmail(value);
            }}
            placeholder="you@example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            editable={!submitting}
            onSubmitEditing={() => {
              if (canSubmit && !submitting) void flow.submitEmail();
            }}
            testID="login-email"
          />
        </View>
        {problem}
        {view === "wrongEmail" ? (
          <View testID="join-wrong-email">
            <Text variant="error" role="alert" style={styles.error}>
              {WRONG_EMAIL}
            </Text>
            <View style={styles.links}>
              <TextLink label="Sign in with another email" style={styles.plainLink} onPress={() => router.replace(LOGIN_ROUTE)} testID="join-waitlist-instead" />
            </View>
          </View>
        ) : null}
        {submit("Continue", flow.submitEmail)}
        <Text variant="foot" style={styles.status}>
          {join?.kind === "invite" ? JOIN_HELPER : sharedNote ? SHARED_NOTE_FOOT : "We'll email you a code to sign in or create your account."}
        </Text>
        {join === undefined && view === "request" ? (
          <View style={styles.links}>
            <TextLink
              label={sharedNote ? "Use my phone instead" : "Sign in with your phone instead"}
              style={styles.plainLink}
              onPress={() => setMode("phone")}
              testID="login-use-phone"
            />
          </View>
        ) : null}
      </OneSignInFrame>
    );
  }

  if (view === "password") {
    return (
      <OneSignInFrame testID="login-page">
        <Text role="heading" aria-level={1} style={styles.title}>
          Enter your password
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          <Text variant="rowSub" style={styles.strong}>
            {email.trim()}
          </Text>{" "}
          signs in with the password you were given.
        </Text>
        <View style={styles.first}>
          <TextField
            label="Password"
            labelHidden
            size="lg"
            value={password}
            onChangeText={flow.setPassword}
            placeholder="Password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            editable={!submitting}
            onSubmitEditing={() => {
              if (canSubmit && !submitting) void flow.verifyPassword();
            }}
            testID="login-password"
          />
        </View>
        {problem}
        {submit("Sign in", flow.verifyPassword)}
        <View style={styles.links}>
          <TextLink label="Change email" style={styles.plainLink} onPress={flow.changeEmail} testID="login-change-email" />
        </View>
      </OneSignInFrame>
    );
  }

  /*
    The code screen promises no next step: what follows depends on the account (a phone, a Gmail, a name, or
    straight into the notes). It once said "pick the name your notes live under" and the next page asked for
    a phone number (Urkel's onboarding audit, 2026-12-01).
  */
  return (
    <OneSignInFrame testID="login-page">
      <Text role="heading" aria-level={1} style={styles.title}>
        {flow.mailsCode ? "Check your email" : "Enter your code"}
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        {flow.mailsCode ? (
          <>
            We sent a six-digit code to{" "}
            <Text variant="rowSub" style={styles.strong}>
              {email.trim()}
            </Text>
            . It expires in ten minutes.
          </>
        ) : (
          ISSUED_CODE_NOT_MAILED
        )}
      </Text>
      <View style={[styles.first, styles.codeRow]}>
        <CodeBoxes
          onSheet
          value={code}
          editable={!submitting}
          onChange={(value) => {
            flow.setCode(value);
            // The sixth digit is the submit: a person who typed the whole
            // code has said everything this screen asks for.
            if (value.length === OTP_LENGTH && !submitting) void flow.verify(value);
          }}
          testID="login-code"
        />
      </View>
      {resent ? (
        <Text variant="foot" role="status" style={styles.status}>
          {flow.mailsCode ? "A new code is on its way. The last one no longer works." : ISSUED_CODE_NOT_RESENT}
        </Text>
      ) : null}
      {problem}
      {submit("Continue", () => flow.verify())}
      <View style={styles.links}>
        <TextLink label="Send a new code" style={styles.plainLink} disabled={submitting} onPress={() => void flow.resend()} testID="login-resend" />
        {flow.offersPassword ? (
          <TextLink label="Sign in with a password instead" style={styles.plainLink} onPress={flow.usePassword} testID="login-use-password" />
        ) : null}
        <TextLink label="Change email" style={styles.plainLink} onPress={flow.changeEmail} testID="login-change-email" />
      </View>
    </OneSignInFrame>
  );
}
