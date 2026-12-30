import { useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { View } from "react-native";
import { Busy } from "../design/components/Busy";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useColors, useThemedStyles } from "../design/theme";
import { joinedMover } from "../offline/moveFiled";
import { AccountSetupJoined } from "./AccountSetupJoined";
import { OTP_LENGTH } from "./CodeBoxes";
import { CodeStep } from "./oneSignIn/CodeStep";
import { phoneForDisplay } from "./oneSignIn/contactShape";
import { OneSignInFrame, makeOneSignInStyles } from "./oneSignIn/OneSignInFrame";
import { PhoneNumberField } from "./PhoneNumberField";
import { useSwitchAccount } from "./useSwitchAccount";
import { PHONE_CHECK_EMPTY, PHONE_CHECK_TITLE, PHONE_CHECK_WHY, confirmError, refusesNumber, sendError } from "./phoneCheck";

/**
 * The phone check (Dev2, 2026-10-09): one screen in front of the whole app
 * until this account has confirmed a phone with a texted code. Drawn by
 * `app/(app)/_layout.tsx` in place of every route, so there is no way round it
 * in the app; AI connections are not affected.
 *
 * It is the sign-in's own page (`OneSignInFrame`) and code step, because it
 * comes straight after them (Dev2, 2026-12-29).
 *
 * Two steps, like sign-in: the number, then the code. Once the code is
 * confirmed the layout's subscription answers "not required" and the app
 * draws on its own; this screen does not navigate.
 *
 * A number another account already holds joins the two when this one owns
 * nothing ("joined", `lib/account/phoneJoin.ts`): this account closes into
 * that one, so the screen says so and the person signs in again to land there.
 *
 * "Skip for now" (board S1, Dev2 2026-10-29) shows when the server says this
 * account may skip (`canSkip`: everyone but a work-domain joiner). The skip is
 * saved on the account, so the layout's subscription answers "not required"
 * on every device and this screen is not drawn again.
 */
export function PhoneCheckScreen({ initialSentTo, canSkip = false }: { initialSentTo?: string; canSkip?: boolean } = {}) {
  const sendCode = useAction(api.functions.phoneCheck.sendPhoneCode);
  const confirmCode = useAction(api.functions.phoneCheck.confirmPhoneCode);
  const skipCheck = useMutation(api.functions.phoneCheck.skipPhoneCheck);

  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(initialSentTo ?? null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  /** Busy with the skip, so the send button does not spin for it. */
  const [skipping, setSkipping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The error is about the number typed, so the field has a red edge. */
  const [badNumber, setBadNumber] = useState(false);
  /** A second code went to the same number, so the step says the first one is dead. */
  const [resent, setResent] = useState(false);
  const [joined, setJoined] = useState(false);

  const send = async () => {
    if (busy) return;
    if (sentTo === null && phone.trim() === "") {
      setError(PHONE_CHECK_EMPTY);
      setBadNumber(true);
      return;
    }
    setBusy(true);
    setError(null);
    setBadNumber(false);
    setResent(false);
    try {
      const result = await sendCode({ phone: sentTo ?? phone });
      setError(sendError(result.status));
      setBadNumber(refusesNumber(result.status));
      if (result.status === "sent" && result.phone !== undefined) {
        setResent(sentTo !== null);
        setSentTo(result.phone);
        setCode("");
      }
    } catch {
      setError(sendError("failed"));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (value = code) => {
    if (busy || sentTo === null || value.length !== OTP_LENGTH) return;
    setBusy(true);
    setError(null);
    try {
      const move = joinedMover();
      const result = await confirmCode({ phone: sentTo, code: value });
      await move(result.account);
      setError(confirmError(result.status));
      if (result.status === "joined") setJoined(true);
      else if (result.status !== "confirmed") setCode("");
    } catch {
      // The boxes send on their sixth digit, so full ones would leave nothing to press.
      setCode("");
      setError(confirmError("failed"));
    } finally {
      setBusy(false);
    }
  };

  /** Typing again answers the last error. */
  const retype = (value: string) => {
    setCode(value);
    setError(null);
  };

  const skip = async () => {
    if (busy) return;
    setBusy(true);
    setSkipping(true);
    setError(null);
    setBadNumber(false);
    try {
      await skipCheck({});
    } catch {
      setError("That didn't work. Try again.");
    } finally {
      setSkipping(false);
      setBusy(false);
    }
  };

  const switchAccount = useSwitchAccount();
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();

  if (joined) return <AccountSetupJoined testID="phone-check" />;
  if (sentTo !== null) {
    return (
      <OneSignInFrame testID="phone-check-page">
        <CodeStep
          to={phoneForDisplay(sentTo)}
          where="texts"
          flow={{ code, error, resent, setCode: retype, verify: confirm }}
          busy={busy}
          onResend={() => void send()}
          onChange={() => {
            setSentTo(null);
            setCode("");
            setError(null);
            setBadNumber(false);
            setResent(false);
          }}
          ids="phone-check"
        />
      </OneSignInFrame>
    );
  }
  return (
    <OneSignInFrame testID="phone-check">
      <Text role="heading" aria-level={1} style={styles.title}>
        {PHONE_CHECK_TITLE}
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        {PHONE_CHECK_WHY}
      </Text>
      <View style={styles.first}>
        <PhoneNumberField
          value={phone}
          onChangeText={(value) => {
            setPhone(value);
            setError(null);
            setBadNumber(false);
          }}
          labelHidden
          invalid={badNumber}
          editable={!busy}
          onSubmitEditing={() => void send()}
          testID="phone-check-number"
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
          disabled={busy}
          onPress={() => void send()}
          trailing={busy && !skipping ? <Busy color={colors.primaryDisabledLabel} /> : null}
          style={styles.block}
          testID="phone-check-send"
        />
      </View>
      <View style={styles.links}>
        {canSkip ? <TextLink style={styles.plainLink} label="Skip for now" disabled={busy} onPress={() => void skip()} testID="phone-check-skip" /> : null}
        <TextLink style={styles.plainLink} label="Use another account" onPress={() => switchAccount("/")} testID="phone-check-sign-out" />
      </View>
    </OneSignInFrame>
  );
}
