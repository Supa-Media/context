import { useState } from "react";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { CodeBoxes, OTP_LENGTH } from "../../../auth/CodeBoxes";
import { PhoneNumberField } from "../../../auth/PhoneNumberField";
import { confirmError, sendError } from "../../../auth/phoneCheck";
import { useSwitchAccount } from "../../../auth/useSwitchAccount";
import { joinedMover } from "../../../offline/moveFiled";
import { readableLine } from "../home/homeModel";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsRow } from "../rows/SettingsRow";

/**
 * The phone you sign in with (board k4, left). Changing it is a big change: the
 * server asks for an emailed code first (`EmailProofHost` shows the box), so a
 * stolen number can't move the account to another phone. The texting
 * assistant follows to the new number.
 */
export function PhoneCard() {
  const { isAuthenticated } = useConvexAuth();
  const check = useQuery(api.functions.phoneCheck.myPhoneCheck, isAuthenticated ? {} : "skip");
  const sessions = useQuery(api.functions.emailProof.mySessions, isAuthenticated ? {} : "skip");
  const sendCode = useAction(api.functions.phoneCheck.sendPhoneCode);
  const confirmCode = useAction(api.functions.phoneCheck.confirmPhoneCode);

  const switchAccount = useSwitchAccount();

  const [changing, setChanging] = useState(false);
  const [draft, setDraft] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setChanging(false);
    setDraft("");
    setSentTo(null);
    setCode("");
    setError(null);
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      const message = (failure as { data?: { message?: string } })?.data?.message;
      setError(message ?? "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const send = () =>
    run(async () => {
      const result = await sendCode({ phone: sentTo ?? draft });
      if (result.status === "not_needed") return reset();
      setError(sendError(result.status));
      if (result.status === "sent" && result.phone !== undefined) {
        setSentTo(result.phone);
        setCode("");
      }
    });

  const confirm = (value: string) =>
    run(async () => {
      if (sentTo === null) return;
      const move = joinedMover();
      const result = await confirmCode({ phone: sentTo, code: value });
      if (result.status === "joined") {
        // This account is closed into the one that had the phone, so they sign in to that one.
        await move(result.account);
        return switchAccount("/login");
      }
      if (result.status === "confirmed") return reset();
      setError(confirmError(result.status));
      setCode("");
    });

  if (check === undefined || check === null || sessions?.length === 0) return null;

  return (
    <>
      <SettingsRow
        icon="phone"
        title="Phone"
        value={check.phone === undefined ? "None yet" : readableLine(check.phone)}
        control={
          changing ? null : (
            <RowButton
              label={check.phone === undefined ? "Add" : "Change"}
              accessibilityLabel={check.phone === undefined ? "Add a phone" : "Change your phone"}
              disabled={busy}
              onPress={() => setChanging(true)}
              testID="account-phone-change"
            />
          )
        }
        testID="account-phone"
      />
      {changing ? (
        <RowDetail>
          {sentTo === null ? (
            <PhoneNumberField value={draft} onChangeText={setDraft} editable={!busy} onSubmitEditing={() => void send()} testID="account-phone-number" />
          ) : (
            <>
              <RowNote>{`Code sent to ${sentTo}.`}</RowNote>
              <CodeBoxes
                value={code}
                editable={!busy}
                onChange={(value) => {
                  setCode(value);
                  if (value.length === OTP_LENGTH) void confirm(value);
                }}
                testID="account-phone-code"
              />
            </>
          )}
          <RowButtons>
            {sentTo === null ? (
              <RowButton label="Text a code" disabled={busy || draft.trim() === ""} onPress={() => void send()} testID="account-phone-send" />
            ) : (
              <RowButton label="New code" disabled={busy} onPress={() => void send()} testID="account-phone-resend" />
            )}
            <RowButton label="Cancel" disabled={busy} onPress={reset} testID="account-phone-cancel" />
          </RowButtons>
        </RowDetail>
      ) : null}
      {error === null ? null : <RowProblem>{error}</RowProblem>}
    </>
  );
}
