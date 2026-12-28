import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { TextField } from "../design/components/Input";
import { RowButton, RowButtons, RowDetail, RowProblem, SettingsRow } from "../console/settings/rows/SettingsRow";
import { FlowButton, FlowField, FlowGroup, FlowNote, FlowPage } from "../flow/Flow";
import { joinedMover } from "../offline/moveFiled";
import { OTP_LENGTH } from "./CodeBoxes";
import { CodeStep } from "./CodeStep";
import { PhoneNumberField } from "./PhoneNumberField";
import { confirmError, sendError } from "./phoneCheck";
import { AccountSetupJoined } from "./AccountSetupJoined";
import { useSwitchAccount } from "./useSwitchAccount";
import { confirmError as emailConfirmError, startError } from "../console/settings/panels/signInEmails";
import { canFinishSetup, finishFailure, initialName, phoneAlreadyDone, NAME_MAX } from "./accountSetupModel";

type Way = "phone" | "email";

/**
 * "Make your account" (board 2 of the domain sign-up, 2026-10-16). Drawn by
 * `app/(app)/_layout.tsx` after the domain join and before onboarding, for
 * somebody who signed in through a shared workspace's email domain and owns no
 * workspace yet. It asks for a name, a phone (texted a code) and a personal
 * email (mailed a code), then makes their own workspace; the layout then draws
 * the link they opened, on the same URL.
 *
 * The page is rows (the settings board's "Other pages", 2026-12-22): the two
 * ways back in say Add until they are confirmed, and each code is typed on its
 * own page (`CodeStep`).
 *
 * Nothing here navigates. The rules are in `accountSetupModel.ts`; the server
 * decides what each step may do (`functions/accountSetup.ts`, `phoneCheck.ts`,
 * `signInEmails.ts`).
 */
export function AccountSetupScreen({ email, suggestedName }: { email: string | null; suggestedName: string }) {
  const check = useQuery(api.functions.phoneCheck.myPhoneCheck, {});
  const sendPhoneText = useAction(api.functions.phoneCheck.sendPhoneCode);
  const checkPhoneText = useAction(api.functions.phoneCheck.confirmPhoneCode);
  const sendEmailCode = useAction(api.functions.signInEmails.startAddEmail);
  const checkEmailCode = useAction(api.functions.signInEmails.confirmAddEmail);
  const finish = useMutation(api.functions.accountSetup.finishSetup);
  const switchAccount = useSwitchAccount();

  const [name, setName] = useState(() => initialName(suggestedName));
  // Which of the two is open under its row, and which one's code is being typed.
  const [adding, setAdding] = useState<Way | null>(null);
  const [checking, setChecking] = useState<Way | null>(null);
  const [phone, setPhone] = useState("");
  const [phoneSentTo, setPhoneSentTo] = useState<string | null>(null);
  const [phoneCode, setPhoneCode] = useState("");
  const [phoneConfirmed, setPhoneConfirmed] = useState(false);
  const [joined, setJoined] = useState(false);
  const [draft, setDraft] = useState("");
  const [emailSentTo, setEmailSentTo] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState("");
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);

  const phoneDone = phoneConfirmed || phoneAlreadyDone(check);

  /** When the last code really went, for "just now". */
  const [sentAt, setSentAt] = useState(0);

  const close = () => {
    setAdding(null);
    setChecking(null);
  };

  async function run(work: () => Promise<void>, onFailure: (message: string) => void) {
    setBusy(true);
    try {
      await work();
    } catch (failure) {
      onFailure(finishFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  const sendPhone = () =>
    run(async () => {
      setPhoneError(null);
      const result = await sendPhoneText({ phone: phoneSentTo ?? phone });
      setPhoneError(sendError(result.status));
      if (result.status === "sent" && result.phone !== undefined) {
        setPhoneSentTo(result.phone);
        setSentAt(Date.now());
        setPhoneCode("");
        setChecking("phone");
      }
    }, setPhoneError);

  const confirmPhone = (value: string) => {
    if (value.length !== OTP_LENGTH || phoneSentTo === null) return;
    return run(async () => {
      setPhoneError(null);
      const move = joinedMover();
      const result = await checkPhoneText({ phone: phoneSentTo, code: value });
      await move(result.account);
      if (result.status === "confirmed") {
        setPhoneConfirmed(true);
        close();
      }
      // A number another account already holds joins the two (`phoneCheck.ts`).
      else if (result.status === "joined") setJoined(true);
      else {
        setPhoneError(confirmError(result.status));
        setPhoneCode("");
      }
    }, setPhoneError);
  };

  const sendEmail = () =>
    run(async () => {
      setEmailError(null);
      const result = await sendEmailCode({ email: emailSentTo ?? draft });
      setEmailError(startError(result.status));
      if (result.status === "sent" && result.email !== undefined) {
        setEmailSentTo(result.email);
        setSentAt(Date.now());
        setEmailCode("");
        setChecking("email");
      }
    }, setEmailError);

  const confirmEmail = (value: string) => {
    if (value.length !== OTP_LENGTH) return;
    return run(async () => {
      setEmailError(null);
      const move = joinedMover();
      const result = await checkEmailCode({ code: value });
      await move(result.account);
      if (result.status === "added" || result.status === "moved") {
        setEmailConfirmed(true);
        close();
      } else {
        setEmailError(emailConfirmError(result.status));
        setEmailCode("");
      }
    }, setEmailError);
  };

  const finishNow = () =>
    run(async () => {
      setFinishError(null);
      await finish({ name: name.trim() });
    }, setFinishError);

  if (joined) return <AccountSetupJoined />;

  if (checking === "phone" && phoneSentTo !== null) {
    return (
      <CodeStep
        way="phone"
        sentTo={phoneSentTo}
        sentAt={sentAt}
        code={phoneCode}
        onCode={setPhoneCode}
        onCheck={(value) => void confirmPhone(value)}
        onResend={() => void sendPhone()}
        onBack={() => {
          setChecking(null);
          setPhoneSentTo(null);
          setPhoneError(null);
        }}
        busy={busy}
        error={phoneError}
        testID="account-setup-phone"
      />
    );
  }
  if (checking === "email" && emailSentTo !== null) {
    return (
      <CodeStep
        way="email"
        sentTo={emailSentTo}
        sentAt={sentAt}
        code={emailCode}
        onCode={setEmailCode}
        onCheck={(value) => void confirmEmail(value)}
        onResend={() => void sendEmail()}
        onBack={() => {
          setChecking(null);
          setEmailSentTo(null);
          setEmailError(null);
        }}
        busy={busy}
        error={emailError}
        testID="account-setup-email"
      />
    );
  }

  return (
    <FlowPage
      title="Make your account"
      testID="account-setup"
      foot={
        <FlowButton
          kind="primary"
          label="Continue"
          disabled={!canFinishSetup({ name, phoneDone, emailDone: emailConfirmed, busy })}
          onPress={() => void finishNow()}
          testID="account-setup-continue"
        />
      }
    >
      <FlowGroup>
        <SettingsRow
          icon="mail"
          title={email ?? "Your account"}
          value="Signed in"
          control={<RowButton label="Switch" accessibilityLabel="Use another account" onPress={() => switchAccount("/")} testID="account-setup-sign-out" />}
        />
      </FlowGroup>
      <FlowGroup>
        <FlowField
          label="Name"
          value={name}
          onChangeText={setName}
          editable={!busy}
          maxLength={NAME_MAX}
          autoComplete="name"
          testID="account-setup-name"
        />
      </FlowGroup>
      <FlowGroup title="So you can always get back in">
        <SettingsRow
          icon="mail"
          title={emailConfirmed && emailSentTo !== null ? emailSentTo : "Personal email"}
          value={emailConfirmed ? "Personal email · checked" : "We mail you a code"}
          testID={emailConfirmed ? "account-setup-email-done" : undefined}
          control={
            emailConfirmed || adding === "email" ? null : (
              <RowButton label="Add" accessibilityLabel="Add a personal email" disabled={busy} onPress={() => setAdding("email")} testID="account-setup-email-add" />
            )
          }
        />
        {adding === "email" ? (
          <RowDetail>
            <TextField
              label="Personal email"
              value={draft}
              onChangeText={setDraft}
              placeholder="you@example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              autoFocus
              editable={!busy}
              onSubmitEditing={() => void sendEmail()}
              testID="account-setup-email"
            />
            {emailError ? <RowProblem>{emailError}</RowProblem> : null}
            <RowButtons>
              <RowButton label="Send code" disabled={busy || draft.trim() === ""} onPress={() => void sendEmail()} testID="account-setup-email-send" />
              <RowButton label="Cancel" disabled={busy} onPress={close} testID="account-setup-email-cancel" />
            </RowButtons>
          </RowDetail>
        ) : null}
        <SettingsRow
          icon="phone"
          title={phoneDone ? (check?.phone ?? phoneSentTo ?? "Phone") : "Phone"}
          value={phoneDone ? "Phone · checked" : check === undefined ? null : "We text you a code"}
          testID={phoneDone ? "account-setup-phone-done" : undefined}
          control={
            phoneDone || check === undefined || adding === "phone" ? null : (
              <RowButton label="Add" accessibilityLabel="Add your phone" disabled={busy} onPress={() => setAdding("phone")} testID="account-setup-phone-add" />
            )
          }
        />
        {adding === "phone" ? (
          <RowDetail>
            <PhoneNumberField value={phone} onChangeText={setPhone} editable={!busy} onSubmitEditing={() => void sendPhone()} testID="account-setup-phone" />
            {phoneError ? <RowProblem>{phoneError}</RowProblem> : null}
            <RowButtons>
              <RowButton label="Text me" disabled={busy || phone.trim() === ""} onPress={() => void sendPhone()} testID="account-setup-phone-send" />
              <RowButton label="Cancel" disabled={busy} onPress={close} testID="account-setup-phone-cancel" />
            </RowButtons>
          </RowDetail>
        ) : null}
      </FlowGroup>
      {adding === null && check !== undefined && !(phoneDone && emailConfirmed) ? (
        <FlowNote testID="account-setup-needs">{phoneDone ? "Add a personal email to continue" : emailConfirmed ? "Add your phone to continue" : "Add both to continue"}</FlowNote>
      ) : null}
      {finishError ? <RowProblem>{finishError}</RowProblem> : null}
    </FlowPage>
  );
}
