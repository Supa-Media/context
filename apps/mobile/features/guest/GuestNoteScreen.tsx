import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Busy } from "../design/components/Busy";
import { useRouter } from "expo-router";
import { useAction } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useColors, useThemedStyles } from "../design/theme";
import { CodeBoxes, OTP_LENGTH } from "../auth/CodeBoxes";
import { PhoneNumberField } from "../auth/PhoneNumberField";
import { PHONE_VERIFY_PROVIDER } from "../auth/usePhoneSignIn";
import { loginHref } from "../auth/redirect";
import { canonicalHrefFor, type NoteAddress } from "../console/noteLink";
import { FlowGroup, FlowPage } from "../flow/Flow";
import { FlowEnd, FlowWait } from "../flow/FlowEnd";
import { OneSignInFrame, makeOneSignInStyles } from "../auth/oneSignIn/OneSignInFrame";
import { RowButton, SettingsRow } from "../console/settings/rows/SettingsRow";
import { NoteBody } from "../share/NoteBody";
import { noteTitle, parseNote } from "../share/markdown";
import { linkLabel } from "../share/share";
import {
  forgetGuestPass,
  guestStartError,
  guestVerifyError,
  readGuestPass,
  type GuestStartStatus,
  type GuestVerifyStatus,
} from "./guestPass";

/**
 * A note link from a Tex group chat, opened by somebody who isn't signed in (the owner, 2026-10-27: "an easy screen
 * for them to verify their number and open the artifact, and keep them logged in"; board: the "Guest Phone Pass"
 * mock).
 *
 * A guest in the chat has no account. They type the number they text the group from, get a code, and the note
 * opens; the pass the code gave is kept in this browser (`guestPass.ts`), so the next link opens with no code. The
 * server decides everything (`apps/convex/functions/guestPass.ts`): which numbers are texted, and what each pass
 * reads, worked out again on every read. A number an account holds is texted a sign-in code instead (`account`), and
 * the code signs that account in here: the route then opens the note in the console, with everything it may see
 * (the owner, 2026-10-27: "I should already be signed in").
 *
 * Read only: edits go through Tex in the chat.
 */
type Step =
  | { kind: "opening" }
  | { kind: "phone" }
  | { kind: "code"; phone: string; account: boolean }
  | { kind: "note"; path: string; text: string }
  | { kind: "unavailable" };

export function GuestNoteScreen({ address }: { address: NoteAddress }) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();
  const router = useRouter();
  const { signIn: signInWithCode } = useAuthActions();
  const start = useAction(api.functions.guestPass.start);
  const verify = useAction(api.functions.guestPass.verify);
  const readNote = useAction(api.functions.guestPass.readNote);
  const signOut = useAction(api.functions.guestPass.signOut);

  const [step, setStep] = useState<Step>(() => (readGuestPass() === null ? { kind: "phone" } : { kind: "opening" }));
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  const open = useCallback(
    async (pass: string) => {
      try {
        const result = await readNote({ pass, slug: address.slug, path: address.path });
        if (result.status === "ok") setStep({ kind: "note", path: result.path, text: result.text });
        else if (result.status === "unavailable") setStep({ kind: "unavailable" });
        else {
          forgetGuestPass();
          setStep({ kind: "phone" });
        }
      } catch {
        setError("The note didn't open. Check your connection and try again.");
        setStep({ kind: "unavailable" });
      }
    },
    [address.path, address.slug, readNote],
  );

  useEffect(() => {
    const pass = readGuestPass();
    if (pass !== null) void open(pass);
  }, [open]);

  async function send(again = false) {
    setError(null);
    setSubmitting(true);
    try {
      const result = (await start({ phone: step.kind === "code" ? step.phone : phone, slug: address.slug })) as {
        status: GuestStartStatus;
        phone?: string;
        account?: boolean;
      };
      setError(guestStartError(result.status));
      if (result.status === "sent" && result.phone !== undefined) {
        setStep({ kind: "code", phone: result.phone, account: result.account === true });
        setCode("");
        setResent(again);
      }
    } catch {
      setError(guestStartError("failed"));
    } finally {
      setSubmitting(false);
    }
  }

  async function check(value = code) {
    if (step.kind !== "code" || value.length !== OTP_LENGTH) return;
    setError(null);
    setSubmitting(true);
    if (step.account) {
      try {
        // Signed in, the route swaps this page for the note in the console. A refused code answers "not signed in".
        const result = await signInWithCode(PHONE_VERIFY_PROVIDER, { phone: step.phone, code: value });
        if (!result.signingIn) {
          setError(guestVerifyError("wrong"));
          setCode("");
        }
      } catch {
        setError(guestVerifyError("wrong"));
        setCode("");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    try {
      const result = (await verify({ phone: step.phone, code: value })) as { status: GuestVerifyStatus; code?: string };
      if (result.status === "ok" && result.code !== undefined) {
        // The number's account was made for it (`guestPass.ts`): it signs in as a number an account holds does.
        const signedIn = await signInWithCode(PHONE_VERIFY_PROVIDER, { phone: step.phone, code: result.code });
        if (!signedIn.signingIn) {
          setError(guestVerifyError("wrong"));
          setCode("");
        }
      } else {
        setError(guestVerifyError(result.status));
        setCode("");
      }
    } catch {
      setError(guestVerifyError("wrong"));
      setCode("");
    } finally {
      setSubmitting(false);
    }
  }

  async function leave() {
    const pass = readGuestPass();
    forgetGuestPass();
    setStep({ kind: "phone" });
    setPhone("");
    if (pass !== null) await signOut({ pass }).catch(() => undefined);
  }

  const signIn = () => router.push(loginHref(canonicalHrefFor(address)));
  const spinner = submitting ? <Busy color={colors.primaryDisabledLabel} /> : null;
  const failure =
    error === null ? null : (
      <Text variant="error" role="alert" style={styles.error}>
        {error}
      </Text>
    );

  if (step.kind === "opening") return <FlowWait words="Opening the note…" testID="guest-note" />;
  if (step.kind === "note") return <GuestNote path={step.path} text={step.text} onSignOut={() => void leave()} />;
  if (step.kind === "unavailable") {
    return (
      <FlowEnd
        icon="lock"
        title="This note isn't open to your chat"
        testID="guest-note"
        action={{ label: "Use a different number", onPress: () => void leave(), testID: "guest-other-number" }}
        second={{ label: "Sign in", onPress: signIn }}
      >
        {error ?? "It may not be shared with the group, or you may have left the chat. Ask Tex in the chat to share it again."}
      </FlowEnd>
    );
  }

  if (step.kind === "phone") {
    return (
      <OneSignInFrame testID="guest-note">
        <Text role="heading" aria-level={1} style={styles.title}>
          Open the note from your group chat
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          Enter the number you text the group from. We'll text you a code. If it's your Context number, the code signs
          you in.
        </Text>
        <View style={styles.first}>
          <PhoneNumberField
            value={phone}
            onChangeText={(value) => {
              setPhone(value);
              setError(null);
            }}
            editable={!submitting}
            onSubmitEditing={() => {
              if (phone.trim().length >= 7 && !submitting) void send();
            }}
            testID="guest-phone"
          />
        </View>
        {failure}
        <View style={styles.gap}>
          <Button
            label="Text me a code"
            kind="primary"
            size="lg"
            disabled={submitting || phone.trim().length < 7}
            onPress={() => void send()}
            trailing={spinner}
            style={styles.block}
            testID="guest-phone-send"
          />
        </View>
        <Text variant="foot" style={styles.status}>
          No account needed.
        </Text>
        <View style={styles.links}>
          <TextLink label="Have an account? Sign in" style={styles.plainLink} onPress={signIn} testID="guest-sign-in" />
        </View>
      </OneSignInFrame>
    );
  }

  return (
    <OneSignInFrame testID="guest-note">
      <Text role="heading" aria-level={1} style={styles.title}>
        Enter the code
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        {step.account ? (
          <>
            A code is on its way to <Text variant="rowSub" style={styles.strong}>{step.phone}</Text>. It signs you in to your account.
          </>
        ) : (
          <>
            If <Text variant="rowSub" style={styles.strong}>{step.phone}</Text> is in the chat, a code is on its way to it.
          </>
        )}
      </Text>
      <View style={[styles.first, styles.codeRow]}>
        <CodeBoxes
          onSheet
          value={code}
          editable={!submitting}
          onChange={(value) => {
            setCode(value);
            setError(null);
            if (value.length === OTP_LENGTH && !submitting) void check(value);
          }}
          testID="guest-code"
        />
      </View>
      {resent ? (
        <Text variant="foot" role="status" style={styles.status}>
          A new code is on its way. The last one no longer works.
        </Text>
      ) : null}
      {failure}
      <View style={styles.gap}>
        <Button
          label={step.account ? "Sign in and open" : "Open the note"}
          kind="primary"
          size="lg"
          disabled={submitting || code.length !== OTP_LENGTH}
          onPress={() => void check()}
          trailing={spinner}
          style={styles.block}
          testID="guest-code-verify"
        />
      </View>
      <View style={styles.links}>
        <TextLink label="Send a new code" style={styles.plainLink} onPress={() => void send(true)} testID="guest-code-resend" />
        <TextLink
          label="Use a different number"
          style={styles.plainLink}
          onPress={() => {
            setStep({ kind: "phone" });
            setError(null);
          }}
          testID="guest-code-change"
        />
      </View>
    </OneSignInFrame>
  );
}

/** The note itself, read only, its own first heading as its title. */
export function GuestNote({ path, text, onSignOut }: { path: string; text: string; onSignOut: () => void }) {
  const parsed = useMemo(() => parseNote(text), [text]);
  const heading = noteTitle(parsed.blocks);
  const body = heading === null ? parsed.blocks : parsed.blocks.slice(1);
  return (
    <FlowPage title={heading ?? linkLabel(path)} testID="guest-note">
      <FlowGroup testID="guest-note-body">
        <SettingsRow
          icon="people"
          title="Shared with your group chat"
          value="Text Tex in the chat to change anything here"
          wrap
          control={<RowButton label="Sign out" onPress={onSignOut} testID="guest-sign-out" />}
        />
      </FlowGroup>
      <NoteBody blocks={body} />
    </FlowPage>
  );
}
