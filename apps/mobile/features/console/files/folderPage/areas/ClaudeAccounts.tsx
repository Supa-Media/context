import { useState } from "react";
import { Button } from "../../../../design/components/Button";
import { ClaudeConnect } from "./ClaudeConnect";
import { Note } from "./RunParts";
import type { RunKey } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";

type Props = {
  io: BotRunIO;
  bot: string;
  saved: RunKey;
  reconnect: boolean;
  onSealed: (key: RunKey) => void;
};

export function ClaudeAccounts({ io, bot, saved, reconnect, onSealed }: Props) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [problem, setProblem] = useState("");
  const accounts = saved.claude;
  const request = io.managed;
  const reload = async () => {
    const result = await io.status(bot);
    if (result?.on) onSealed(result.key);
    else setProblem("Reopen Billing to check the saved accounts.");
  };
  const change = async (op: string) => {
    if (!accounts || !request || busy) return;
    setBusy(true);
    setProblem("");
    const result = await request({ op, bot, revision: accounts.revision });
    if (!result.ok) setProblem(result.error || "Check your Claude accounts and try again.");
    setConfirm(false);
    await reload();
    setBusy(false);
  };
  const active = accounts?.usingBackup ? "backup" : "primary";
  return (
    <>
      <ClaudeConnect
        io={io}
        bot={bot}
        autoStart={reconnect}
        label={
          accounts?.hasBackup
            ? "Reconnect " + active + " account"
            : saved.billing === "subscription"
              ? "Reconnect Claude account"
              : "Connect Claude account"
        }
        onDone={(ends) => {
          onSealed({ saved: true, billing: "subscription", ends });
          void reload();
        }}
        testID="bot-run-connect"
      />
      {accounts &&
        request &&
        (accounts.hasBackup ? (
          <>
            <Note>
              {accounts.usingBackup
                ? "The next run uses the backup. Switch back when the primary account has capacity."
                : "The next run uses the primary account. Claude switches to the backup only after a confirmed plan limit."}
            </Note>
            <Button
              kind="quiet"
              size="sm"
              disabled={busy}
              label={accounts.usingBackup ? "Use primary account" : "Use backup account"}
              onPress={() => void change(accounts.usingBackup ? "claude-primary" : "claude-backup")}
              testID="claude-switch"
            />
            {!accounts.usingBackup &&
              (confirm ? (
                <>
                  <Note>Remove the backup from this bot? You’ll need to sign in again to add it back.</Note>
                  <Button
                    label="Remove backup"
                    kind="quiet"
                    size="sm"
                    disabled={busy}
                    onPress={() => void change("claude-remove")}
                    testID="claude-confirm"
                  />
                  <Button label="Cancel" kind="quiet" size="sm" disabled={busy} onPress={() => setConfirm(false)} />
                </>
              ) : (
                <Button
                  label="Remove backup account"
                  kind="quiet"
                  size="sm"
                  disabled={busy}
                  onPress={() => setConfirm(true)}
                  testID="claude-remove"
                />
              ))}
          </>
        ) : (
          <>
            <Note>
              Sign in with a second Claude subscription to switch automatically when the primary account reaches its
              plan limit.
            </Note>
            <ClaudeConnect
              bot={bot}
              label="Add backup account"
              testID="claude-add"
              onDone={() => void reload()}
              io={{
                ...io,
                loginFinish: async (_, loginId, code) => {
                  const answer = await request({ op: "claude-add", bot, revision: accounts.revision, loginId, code });
                  return answer.ok ? { ends: null } : { error: answer.error || "Reopen Billing and sign in again." };
                },
              }}
            />
          </>
        ))}
      {problem ? <Note warn>{problem}</Note> : null}
    </>
  );
}
