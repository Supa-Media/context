import { Fragment, useState } from "react";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { TextField } from "../../../design/components/Input";
import { CodeBoxes, OTP_LENGTH } from "../../../auth/CodeBoxes";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsRow } from "../rows/SettingsRow";
import { useSwitchAccount } from "../../../auth/useSwitchAccount";
import { joinedMover } from "../../../offline/moveFiled";
import { confirmError, startError } from "./signInEmails";

/**
 * "Emails you sign in with" (Dev2, 2026-10-09, board s5): one account per
 * person, with every email they sign in with. Adding one mails a code to it.
 * The server decides what an address may join (`functions/signInEmails.ts`);
 * this only asks and says what it answered.
 */
export function SignInEmailsCard() {
  const { isAuthenticated } = useConvexAuth();
  const emails = useQuery(api.functions.signInEmails.myEmails, isAuthenticated ? {} : "skip");
  const startAdd = useAction(api.functions.signInEmails.startAddEmail);
  const confirmAdd = useAction(api.functions.signInEmails.confirmAddEmail);
  const remove = useMutation(api.functions.signInEmails.removeEmail);
  const setMail = useMutation(api.functions.signInEmails.setMailEmail);

  const switchAccount = useSwitchAccount();

  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      const result = await startAdd({ email: sentTo ?? draft });
      setError(startError(result.status));
      if (result.status === "sent" && result.email !== undefined) {
        setSentTo(result.email);
        setCode("");
      }
    });

  const confirm = (value = code) =>
    run(async () => {
      if (value.length !== OTP_LENGTH) return;
      const move = joinedMover();
      const result = await confirmAdd({ code: value });
      if (result.status === "moved") {
        // This account is closed into the one that had the address, so they sign in to that one.
        await move(result.account);
        return switchAccount("/login");
      }
      setError(confirmError(result.status));
      if (result.status === "added") reset();
      else setCode("");
    });

  function reset() {
    setAdding(false);
    setDraft("");
    setSentTo(null);
    setCode("");
  }

  return (
    <>
      {emails === undefined ? (
        <SettingsRow icon="mail" title="Email" value="Loading" />
      ) : (
        emails.map((row, index) => (
          <Fragment key={row.email}>
            <SettingsRow
              icon="mail"
              title={row.email}
              value={row.mail ? "Mail goes here" : null}
              control={
                row.mail ? null : (
                  <RowButton
                    label={open === row.email ? "Close" : "Change"}
                    accessibilityLabel={`Change ${row.email}`}
                    expanded={open === row.email}
                    onPress={() => setOpen(open === row.email ? null : row.email)}
                    testID={`sign-in-email-change-${index}`}
                  />
                )
              }
            />
            {open === row.email && !row.mail ? (
              <RowDetail>
                <RowButtons>
                  <RowButton
                    label="Send mail here"
                    disabled={busy}
                    onPress={() => void run(() => setMail({ email: row.email }).then(() => setOpen(null)))}
                    testID={`sign-in-email-mail-${index}`}
                  />
                  <RowButton
                    label="Remove"
                    accessibilityLabel={`Remove ${row.email}`}
                    tone="danger"
                    disabled={busy}
                    onPress={() => void run(() => remove({ email: row.email }).then(() => setOpen(null)))}
                    testID={`sign-in-email-remove-${index}`}
                  />
                </RowButtons>
              </RowDetail>
            ) : null}
          </Fragment>
        ))
      )}
      <SettingsRow
        icon="mail"
        title={emails !== undefined && emails.length === 1 ? "Backup email" : "Another email"}
        control={
          adding ? null : (
            <RowButton label="Add" accessibilityLabel="Add an email you sign in with" onPress={() => setAdding(true)} testID="sign-in-email-add" />
          )
        }
      />
      {adding ? (
        <RowDetail>
          {sentTo === null ? (
            <>
              <TextField
                label="Email to add"
                value={draft}
                onChangeText={setDraft}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                editable={!busy}
                onSubmitEditing={() => void send()}
                testID="sign-in-email-draft"
              />
              <RowButtons>
                <RowButton label="Send code" disabled={busy || draft.trim() === ""} onPress={() => void send()} testID="sign-in-email-send" />
                <RowButton label="Cancel" disabled={busy} onPress={reset} />
              </RowButtons>
            </>
          ) : (
            <>
              <RowNote>{`Code sent to ${sentTo}. It lasts ten minutes.`}</RowNote>
              <CodeBoxes
                value={code}
                editable={!busy}
                onChange={(value) => {
                  setCode(value);
                  if (value.length === OTP_LENGTH) void confirm(value);
                }}
                testID="sign-in-email-code"
              />
              <RowButtons>
                <RowButton label="New code" disabled={busy} onPress={() => void send()} />
                <RowButton label="Cancel" disabled={busy} onPress={reset} />
              </RowButtons>
            </>
          )}
        </RowDetail>
      ) : null}
      {error === null ? null : <RowProblem>{error}</RowProblem>}
    </>
  );
}
