import { useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { RowButton, RowProblem, SettingsRow } from "../console/settings/rows/SettingsRow";
import { FlowButton, FlowGroup, FlowNote, FlowPage } from "../flow/Flow";
import { joinedMover } from "../offline/moveFiled";
import { AccountSetupJoined } from "./AccountSetupJoined";
import { OTP_LENGTH } from "./CodeBoxes";
import { CodeStep } from "./CodeStep";
import { PhoneNumberField } from "./PhoneNumberField";
import { useSwitchAccount } from "./useSwitchAccount";
import { PHONE_CHECK_LATER, PHONE_CHECK_TITLE, PHONE_CHECK_WHY, PHONE_CHECK_WHY_SKIPPABLE, confirmError, sendError } from "./phoneCheck";

/**
 * The phone check (Dev2, 2026-10-09): one screen in front of the whole app
 * until this account has confirmed a phone with a texted code. Drawn by
 * `app/(app)/_layout.tsx` in place of every route, so there is no way round it
 * in the app; AI connections are not affected.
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
  const [error, setError] = useState<string | null>(null);
  /** When the last code really went, for "just now". */
  const [sentAt, setSentAt] = useState(0);
  const [joined, setJoined] = useState(false);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendCode({ phone: sentTo ?? phone });
      setError(sendError(result.status));
      if (result.status === "sent" && result.phone !== undefined) {
        setSentTo(result.phone);
        setSentAt(Date.now());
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
      setError(confirmError("failed"));
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await skipCheck({});
    } catch {
      setError("That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const switchAccount = useSwitchAccount();

  if (joined) return <AccountSetupJoined testID="phone-check" />;
  if (sentTo !== null) {
    return (
      <CodeStep
        way="phone"
        sentTo={sentTo}
        sentAt={sentAt}
        code={code}
        onCode={setCode}
        onCheck={(value) => void confirm(value)}
        onResend={() => void send()}
        onBack={() => {
          setSentTo(null);
          setCode("");
          setError(null);
        }}
        busy={busy}
        error={error}
        testID="phone-check"
      />
    );
  }
  return (
    <FlowPage
      title={PHONE_CHECK_TITLE}
      testID="phone-check"
      foot={
        <>
          {canSkip ? <FlowButton label="Skip" accessibilityLabel="Skip for now" disabled={busy} onPress={() => void skip()} testID="phone-check-skip" /> : null}
          <FlowButton kind="primary" label="Text me a code" disabled={busy || phone.trim() === ""} onPress={() => void send()} testID="phone-check-send" />
        </>
      }
    >
      <FlowGroup>
        <PhoneNumberField value={phone} onChangeText={setPhone} editable={!busy} onSubmitEditing={() => void send()} testID="phone-check-number" />
      </FlowGroup>
      {error ? <RowProblem>{error}</RowProblem> : null}
      <FlowNote>{canSkip ? `${PHONE_CHECK_WHY_SKIPPABLE}. ${PHONE_CHECK_LATER}` : PHONE_CHECK_WHY}</FlowNote>
      <FlowGroup>
        <SettingsRow
          icon="out"
          title="Not you?"
          value="Use another account"
          control={<RowButton label="Sign out" onPress={() => switchAccount("/")} testID="phone-check-sign-out" />}
        />
      </FlowGroup>
    </FlowPage>
  );
}
