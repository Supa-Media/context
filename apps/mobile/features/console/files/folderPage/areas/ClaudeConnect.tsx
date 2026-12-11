/**
 * "Connect Claude account" (`projects/bot-runner`, Seyi 6:52 AM ET Dec 11: the login is "a button" that runs
 * `claude setup-token` under the hood and "opens up a window for the user to log in"). The gateway starts the sign-in
 * and answers Claude's page; the person signs in there and pastes the code Claude shows; the gateway finishes it and
 * seals the token in the vault. Nobody, this app included, ever sees the token.
 *
 * `hold`: in the Add a bot flow the bot isn't created yet, so the code is handed up and finished on Create.
 */

import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { BotRunIO } from "./useBotRunIO";

export interface ClaudeConnectProps {
  io: BotRunIO;
  /** The bot's mail name. */
  bot: string;
  /** Starts the sign-in as it is drawn (Reconnect). */
  autoStart?: boolean;
  /** Hands the code up instead of finishing it here. */
  hold?: (login: { loginId: string; code: string } | null) => void;
  onDone?: (ends: string | null) => void;
  label?: string;
  testID?: string;
}

const open = (url: string) => void Linking.openURL(url).catch(() => undefined);

export function ClaudeConnect({ io, bot, autoStart = false, hold, onDone, label = "Connect Claude account", testID = "claude-connect" }: ClaudeConnectProps) {
  const styles = useThemedStyles(makeStyles);
  const [login, setLogin] = useState<{ loginId: string; url: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    const answer = await io.loginStart(bot);
    setBusy(false);
    if ("error" in answer) return setProblem(answer.error);
    setProblem(null);
    setLogin(answer);
    open(answer.url);
  };
  const started = useRef(false);
  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    void start();
    // Once, as it is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);
  const finish = async () => {
    if (login === null || code.trim() === "") return setProblem("Paste the code Claude shows first.");
    setBusy(true);
    const answer = await io.loginFinish(bot, login.loginId, code.trim());
    setBusy(false);
    if ("error" in answer) return setProblem(answer.error);
    setProblem(null);
    setDone(true);
    onDone?.(answer.ends);
  };
  if (done) {
    return (
      <Text variant="treeMeta" style={styles.ok} testID={`${testID}-done`}>
        Connected. The token is sealed in the vault.
      </Text>
    );
  }
  return (
    <View style={styles.box} testID={testID}>
      {login === null ? (
        <Button label={busy ? "Starting…" : label} kind="quiet" size="sm" disabled={busy} style={styles.start} onPress={() => void start()} testID={`${testID}-start`} />
      ) : (
        <>
          <TextField
            label="Paste the code Claude shows"
            size="sm"
            value={code}
            onChangeText={(next) => {
              setCode(next);
              hold?.(next.trim() === "" ? null : { loginId: login.loginId, code: next.trim() });
            }}
            onSubmitEditing={() => (hold === undefined ? void finish() : undefined)}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Paste the code Claude shows"
            testID={`${testID}-code`}
          />
          <View style={styles.row}>
            <TextLink label="Open Claude's sign-in again" onPress={() => open(login.url)} testID={`${testID}-reopen`} />
            <View style={styles.grow} />
            {hold === undefined ? <Button label={busy ? "Saving…" : "Save"} kind="primary" size="sm" disabled={busy} onPress={() => void finish()} testID={`${testID}-save`} /> : null}
          </View>
        </>
      )}
      <Text variant="treeMeta">{hold === undefined ? "Sign in to Claude in the window that opens. The token is sealed in the vault and never shown." : "Sign in to Claude in the window that opens and paste the code here. It is sealed in the vault when the bot is created."}</Text>
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    start: { alignSelf: "flex-start" },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    grow: { flexGrow: 1 },
    ok: { color: colors.okText },
    problem: { color: colors.critText },
  });
