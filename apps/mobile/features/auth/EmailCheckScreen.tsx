import { useState } from "react";
import { useRouter } from "expo-router";
import { useAction } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";
import { Text } from "../design/components/Text";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import { FlowButton, FlowField, FlowFields, FlowGroup, FlowPage } from "../flow/Flow";
import { FlowEnd } from "../flow/FlowEnd";
import { forgetSavedCopies } from "../offline/forget";
import { joinedMover } from "../offline/moveFiled";
import { forgetConsoleGrants } from "../agent/forgetConsoleGrants";
import { resetObservabilityUser } from "../observability/client";
import { confirmError, startError } from "../console/settings/panels/signInEmails";
import { OTP_LENGTH } from "./CodeBoxes";
import { CodeStep } from "./CodeStep";

export const EMAIL_CHECK_TITLE = "What's your email?";

/**
 * Asked once of an account a phone made (a number staff let in from the
 * waitlist, Dev2 2026-10-09), before anything else it sees: the address mail
 * and invitations go to, confirmed with a mailed code. Since 2026-10-20 the
 * gate leads with Gmail (`gmailFirst/EmailGate.tsx`) and this is "Type an
 * email instead", with `onUseGmail` going back; drawn by
 * `app/(app)/_layout.tsx` in place of every route, like the phone check.
 *
 * An address that already has its own Context account means the person was
 * here already: their new, empty phone account folds into that one, phone
 * and all (`functions/signInEmails.ts`, "moved"), and they sign in again with
 * the phone to land there.
 */
export function EmailCheckScreen({ onUseGmail }: { onUseGmail?: () => void } = {}) {
  const router = useRouter();
  const { signOut } = useAuthActions();
  const startAdd = useAction(api.functions.signInEmails.startAddEmail);
  const confirmAdd = useAction(api.functions.signInEmails.confirmAddEmail);

  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  /** When the last code really went, for "just now". */
  const [sentAt, setSentAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await startAdd({ email: sentTo ?? email });
      setError(startError(result.status));
      if (result.status === "sent" && result.email !== undefined) {
        setSentTo(result.email);
        setSentAt(Date.now());
        setCode("");
      }
    } catch {
      setError(startError("failed"));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (value = code) => {
    if (busy || value.length !== OTP_LENGTH) return;
    setBusy(true);
    setError(null);
    try {
      const move = joinedMover();
      const result = await confirmAdd({ code: value });
      await move(result.account);
      setError(confirmError(result.status));
      if (result.status === "moved") setMoved(true);
      else if (result.status !== "added") setCode("");
    } catch {
      setError(confirmError("failed"));
    } finally {
      setBusy(false);
    }
  };

  const signInAgain = () => {
    void (async () => {
      await forgetSavedCopies();
      await signOut();
      // Anything asked for while signing out went with it.
      forgetConsoleGrants();
      resetObservabilityUser();
      router.replace("/login");
    })();
  };

  if (moved) {
    return (
      <FlowEnd icon="person" title="Welcome back" testID="email-check" action={{ label: "Sign in again", onPress: signInAgain, testID: "email-check-sign-in" }}>
        {`${sentTo} already had a Context account, so your phone is on it now. Sign in again with your phone to open it.`}
      </FlowEnd>
    );
  }

  if (sentTo !== null) {
    return (
      <CodeStep
        way="email"
        sentTo={sentTo}
        sentAt={sentAt}
        code={code}
        onCode={setCode}
        onCheck={(digits) => void confirm(digits)}
        onResend={() => void send()}
        onBack={() => {
          setSentTo(null);
          setCode("");
          setError(null);
        }}
        busy={busy}
        error={error}
        testID="email-check"
      />
    );
  }

  return (
    <FlowPage
      title={EMAIL_CHECK_TITLE}
      testID="email-check"
      foot={
        <>
          {onUseGmail ? <FlowButton label="Connect Gmail" accessibilityLabel="Connect Gmail instead" onPress={onUseGmail} testID="email-check-use-gmail" /> : null}
          <FlowButton
            kind="primary"
            label={busy ? "Sending…" : "Email me a code"}
            disabled={busy || email.trim() === ""}
            onPress={() => void send()}
            testID="email-check-send"
          />
        </>
      }
    >
      <FlowGroup>
        <SettingsRow icon="mail" title="Your main email on Context" value="Invitations go to it" />
        <SettingsRow icon="key" title="Gets you back in if you lose your phone" value="You can add a backup in Settings › Account" wrap />
      </FlowGroup>
      <FlowFields>
        <FlowField
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          autoComplete="email"
          editable={!busy}
          onSubmitEditing={() => void send()}
          testID="email-check-address"
        />
        {error ? (
          <Text variant="error" role="alert">
            {error}
          </Text>
        ) : null}
      </FlowFields>
    </FlowPage>
  );
}
