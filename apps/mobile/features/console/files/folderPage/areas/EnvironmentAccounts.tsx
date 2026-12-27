import { useCallback, useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { EVERYONES_LOGINS } from "./environments";
import type { BotRunIO } from "./useBotRunIO";

type Account = { account: string; connected: boolean; resting: boolean; restingUntil: number | null };
type SignIn = { harness: string; accounts: Account[] };
const LABEL: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity" };

/** "Dec 24, 2:30 PM": a named month, no seconds. */
const cooldownEnd = (at: number | null) => new Date(at ?? 0).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The start answers seconds after the press, so a browser can block this window; the panel keeps a link to the page. */
const openSignIn = (url: string) => void Linking.openURL(url).catch(() => undefined);

/** The environment's isolated model sign-ins. Provider credentials stay inside the gateway vault. */
export function EnvironmentAccounts({ io, bot, environment }: { io: BotRunIO; bot: string | null; environment: string | null }) {
  const styles = useThemedStyles(makeStyles);
  const [signIns, setSignIns] = useState<SignIn[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [login, setLogin] = useState<{ harness: string; loginId: string; account?: string; code?: string; deviceCode?: string; url: string } | null>(null);
  const managed = io.managed;
  const refresh = useCallback(async (clear = false) => {
    if (!managed || !bot || !environment) return;
    const answer = await managed({ op: "environment-status", bot, environment });
    if ("error" in answer) setProblem(answer.error ?? "Couldn’t load account status. Try again.");
    else { setSignIns(Array.isArray(answer.signIns) ? answer.signIns as SignIn[] : []); if (clear) setProblem(null); }
  }, [managed, bot, environment]);
  useEffect(() => { void refresh(true); }, [refresh]);
  const act = async (key: string, body: Record<string, string>) => {
    if (!managed || !bot || !environment) return;
    setBusy(key); setProblem(null); setStatus(null);
    const answer = await managed({ ...body, bot, environment });
    if ("error" in answer) setProblem(answer.error ?? "Couldn’t complete that account action. Try again.");
    else if (body.op === "environment-login-start" && typeof answer.url === "string" && typeof answer.loginId === "string") {
      setLogin({ harness: body.harness!, loginId: answer.loginId, ...(typeof answer.account === "string" ? { account: answer.account } : {}), ...(typeof answer.code === "string" ? { deviceCode: answer.code } : {}), url: answer.url });
      openSignIn(answer.url);
    } else setProblem(null);
    await refresh(); setBusy(null);
  };
  const finish = async () => {
    if (!login || !managed || !bot || !environment) return;
    if (login.harness === "claude-code" && !login.code?.trim()) return setProblem("Paste the code shown by Claude first.");
    setBusy(login.harness);
    const answer = await managed({ op: "environment-login-finish", bot, environment, harness: login.harness, loginId: login.loginId, ...(login.account ? { account: login.account } : {}), ...(login.code ? { code: login.code.trim() } : {}) });
    if ("error" in answer) setProblem(answer.error ?? "Couldn’t complete sign-in. Try again.");
    else if (answer.state === "connected") { setLogin(null); setProblem(null); setStatus("Account connected."); }
    else setProblem(answer.state === "pending" ? "Sign-in is still pending. Check again shortly." : "Sign-in ended. Start again.");
    await refresh(); setBusy(null);
  };
  return <View style={styles.box} testID="env-accounts">
    <Text variant="treeMeta">Each account is stored separately. Status and cooldown are checked by Context; credentials are never shown here. {EVERYONES_LOGINS}</Text>
    {(["claude-code", "codex", "antigravity"] as const).map((harness) => {
      const accounts = signIns.find((entry) => entry.harness === harness)?.accounts ?? [];
      return <View key={harness} style={styles.group} testID={`env-accounts-${harness}`}>
        <Text variant="railHead">{LABEL[harness]}</Text>
        {accounts.map((account) => <View key={account.account} style={styles.row}>
          <Text variant="treeMeta" style={styles.grow}>{account.account} · {account.connected ? "Connected" : "Disconnected"}{account.resting ? ` · Cooldown until ${cooldownEnd(account.restingUntil)}` : ""}</Text>
          <Button label="Disconnect" kind="quiet" size="sm" disabled={busy !== null || !account.connected} onPress={() => void act(`${harness}-${account.account}`, { op: "environment-disconnect", harness, account: account.account })} testID={`env-account-disconnect-${harness}-${account.account}`} />
        </View>)}
        {accounts.length === 0 ? <Text variant="treeMeta">No accounts connected.</Text> : null}
        <Button label={busy === harness ? "Starting…" : `Add ${LABEL[harness]} account`} kind="quiet" size="sm" disabled={!bot || !environment || busy !== null} onPress={() => void act(harness, { op: "environment-login-start", harness })} testID={`env-account-add-${harness}`} />
      </View>;
    })}
    {login ? <View style={styles.group} testID="env-account-login">
      <Text variant="treeMeta">{login.deviceCode ? `Enter device code ${login.deviceCode} in the opened window.` : "Complete sign-in in the opened window."}</Text>
      <TextLink label="Open the sign-in page" onPress={() => openSignIn(login.url)} style={styles.reopen} testID="env-account-reopen" />
      {login.harness === "claude-code" || login.harness === "antigravity" ? <TextField label={login.harness === "antigravity" ? "One-time Google code" : "Paste the code Claude shows"} value={login.code ?? ""} onChangeText={(code) => setLogin((old) => old ? { ...old, code } : old)} autoCapitalize="none" autoCorrect={false} testID="env-account-code" /> : null}
      <View style={styles.row}><Button label={busy === login.harness ? "Checking…" : login.harness === "claude-code" ? "Save account" : "Check sign-in"} kind="quiet" size="sm" disabled={busy !== null} onPress={() => void finish()} testID="env-account-finish" /><Button label="Cancel" kind="quiet" size="sm" disabled={busy !== null} onPress={() => { setLogin(null); setProblem(null); setStatus("Sign-in closed. Add the account again to get a new code."); }} testID="env-account-cancel" /></View>
    </View> : null}
    {problem ? <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text> : null}
    {status ? <Text variant="treeMeta" testID="env-accounts-status">{status}</Text> : null}
    <Button label="Refresh account status" kind="quiet" size="sm" disabled={busy !== null || !bot || !environment} onPress={() => void refresh(true)} testID="env-accounts-refresh" />
  </View>;
}

const makeStyles = (colors: Colors) => StyleSheet.create({ box: { gap: space.x3 }, group: { gap: space.x2 }, row: { flexDirection: "row", alignItems: "center", gap: space.x2 }, grow: { flex: 1 }, reopen: { alignSelf: "flex-start", paddingVertical: space.x2 }, problem: { color: colors.critText } });
