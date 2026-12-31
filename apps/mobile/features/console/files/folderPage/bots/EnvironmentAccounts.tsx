import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { layout, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { titleOf } from "./environments";
import type { BotRunIO } from "./useBotRunIO";

type Account = { account: string; connected: boolean; resting: boolean; restingUntil: number | null };
type SignIn = { harness: string; accounts: Account[] };
const LABEL: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity" };

/** "Dec 24, 2:30 PM": a named month, no seconds. */
const cooldownEnd = (at: number | null) => new Date(at ?? 0).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The start answers seconds after the press, so a browser can block this window; the panel keeps a link to the page. */
const openSignIn = (url: string) => void Linking.openURL(url).catch(() => undefined);

/** The environment's isolated model sign-ins. Provider credentials stay inside the gateway vault. */
export function EnvironmentAccounts({ io, bot, environment, addOpenRouter = false, compact = false }: { compact?: boolean; addOpenRouter?: boolean; io: BotRunIO; bot: string | null; environment: string | null }) {
  const styles = useThemedStyles(makeStyles);
  const size = compact ? "lg" : "md";
  const [signIns, setSignIns] = useState<SignIn[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [login, setLogin] = useState<{ harness: string; loginId: string; account?: string; code?: string; deviceCode?: string; url: string } | null>(null);
  const managed = io.managed;
  const [saved, setSaved] = useState<boolean | null>(null);
  const [keyForm, setKeyForm] = useState<"edit" | "remove" | "share" | null>(addOpenRouter ? "edit" : null);
  const [unread, setUnread] = useState(false);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipient, setRecipient] = useState("");
  const [value, setValue] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const request = useRef(0);
  const edit = (mode: typeof keyForm) => { setKeyForm(mode); setRecipient(""); setValue(""); setKeyError(null); };
  const updateKey = async () => {
    if (!managed || !bot || !environment || busy || !keyForm || saved === null) return;
    const removing = keyForm === "remove";
    if (!removing && !value.trim()) return setKeyError("Paste an OpenRouter key first.");
    request.current++;
    setBusy("openrouter");
    setKeyError(null);
    setValue("");
    try {
      const answer = await managed(removing
        ? { op: "environment-disconnect", harness: "openrouter", bot, environment }
        : { op: "key", billing: "openrouter-key", bot, environment, secret: value.trim() });
      if (answer.ok !== true) throw new Error();
      setSaved(!removing);
      setRecipients([]);
      edit(null);
    } catch {
      setKeyError(removing ? "Couldn’t remove the key. Try again." : "Couldn’t save the key. Try again.");
    } finally {
      setBusy(null);
    }
  };
  const refresh = useCallback(async (clear = false) => {
    if (!managed || !bot || !environment) return;
    const current = ++request.current;
    setSaved(null);
    setUnread(false);
    const answer = await managed({ op: "environment-status", bot, environment }).catch(() => ({ error: "Couldn’t check accounts. Try again." }));
    if (current !== request.current) return;
    if (!("error" in answer) && typeof answer.openRouter?.saved === "boolean") {
      setSaved(answer.openRouter.saved);
      setRecipients(answer.openRouter.recipients ?? []);
    } else setUnread(true);
    if ("error" in answer) setProblem(answer.error ?? "Couldn’t load account status. Try again.");
    else { setSignIns(Array.isArray(answer.signIns) ? answer.signIns as SignIn[] : []); if (clear) setProblem(null); }
  }, [managed, bot, environment]);
  useEffect(() => { void refresh(true); }, [refresh]);
  const share = async (name: string, allow: boolean) => {
    if (!io.shareOpenRouter || !bot || !environment || busy || !saved) return;
    const handle = name.trim().replace(/^@/, "").toLowerCase();
    if (!handle) return setKeyError("Enter a workspace member’s username.");
    setBusy("share");
    setKeyError(null);
    try {
      if (!await io.shareOpenRouter(bot, environment, handle, allow)) throw new Error();
      setRecipient("");
      await refresh();
    } catch {
      setKeyError("Couldn’t change access. Check the username and try again.");
    } finally {
      setBusy(null);
    }
  };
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
    <View style={styles.group} testID="env-openrouter">
      <View style={styles.row}>
        <Text variant="railHead" style={styles.grow}>OpenRouter</Text>
        {saved ? <Text variant="treeMeta">Saved</Text> : null}
      </View>
      {!environment ? <Text variant="treeMeta">Create this environment before adding a key.</Text>
        : !managed || !bot ? <Text variant="treeMeta">Open this environment with one of your bots to add a key.</Text>
        : <>
          <Text variant="treeMeta">Your OpenRouter bots in {titleOf(environment)} use this key unless they have their own.</Text>
          {unread ? <>
            <Text variant="treeMeta">Couldn’t check for an existing key.</Text>
            <Button label="Try again" kind="quiet" size={size} disabled={!!busy} onPress={() => void refresh(true)} testID="env-openrouter-retry" />
          </> : null}
          {keyForm === "edit" ? <>
            {saved && recipients.length ? <Text variant="treeMeta">Replacing this key removes access for {recipients.map(handle => `@${handle}`).join(", ")}.</Text> : null}
            <TextField label={saved ? "New OpenRouter key" : "OpenRouter key"} value={value} secureTextEntry autoFocus
              autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no"
              editable={!busy} onChangeText={setValue} onSubmitEditing={() => void updateKey()}
              testID="env-openrouter-value" />
            <View style={styles.row}>
              <Button label={busy === "openrouter" ? "Saving…" : saved ? "Replace key" : "Save key"} kind="quiet" size={size} disabled={!!busy || saved === null} onPress={() => void updateKey()} testID="env-openrouter-save" />
              <TextLink tone="quiet" label="Cancel" disabled={!!busy} onPress={() => edit(null)} testID="env-openrouter-cancel" />
            </View>
          </> : keyForm === "remove" ? <>
            <Text variant="treeMeta">Remove this key? Bots using it will need another key.</Text>
            <View style={styles.row}>
              <Button label={busy === "openrouter" ? "Removing…" : "Remove key"} kind="quiet" tone="danger" size={size} disabled={!!busy || saved === null} onPress={() => void updateKey()} testID="env-openrouter-confirm" />
              <TextLink tone="quiet" label="Cancel" disabled={!!busy} onPress={() => edit(null)} />
            </View>
          </> : keyForm === "share" ? <>
            <Text variant="treeMeta">Members you allow can charge cloud runs to your OpenRouter account. They can’t see your key.</Text>
            {recipients.map(handle => <View key={handle} style={styles.row}>
              <Text variant="treeMeta" style={styles.grow}>@{handle}</Text>
              <Button label="Revoke" kind="quiet" size={size} disabled={!!busy || !saved} onPress={() => void share(handle, false)} testID={`env-openrouter-revoke-${handle}`} />
            </View>)}
            <TextField label="Workspace member" placeholder="@username" autoCapitalize="none" autoCorrect={false} autoFocus
              value={recipient} editable={!busy} onChangeText={setRecipient} testID="env-openrouter-recipient" />
            <View style={styles.row}>
              <Button label={busy === "share" ? "Updating…" : "Allow use"} kind="quiet" size={size} disabled={!!busy || !saved} onPress={() => void share(recipient, true)} testID="env-openrouter-allow" />
              <TextLink tone="quiet" label="Done" testID="env-openrouter-done" disabled={!!busy} onPress={() => edit(null)} />
            </View>
          </> : saved !== null ? <View style={styles.row}>
            <Button label={saved ? "Replace key" : "Add key"} kind="quiet" size={size} disabled={!!busy} onPress={() => edit("edit")} testID="env-openrouter-add" />
            {saved ? <Button label="Remove" kind="quiet" size={size} disabled={!!busy} onPress={() => edit("remove")} testID="env-openrouter-remove" /> : null}
          </View> : null}
          {saved && !keyForm && io.shareOpenRouter ? <TextLink style={styles.shareLink} label={recipients.length ? `Manage sharing (${recipients.length})` : "Manage sharing"} disabled={!!busy} onPress={() => edit("share")} testID="env-openrouter-share" /> : null}
          {keyError ? <Text variant="treeMeta" role="alert" style={styles.problem}>{keyError}</Text> : null}
        </>}
    </View>
    <Text variant="treeMeta">Any bot in this workspace can use the accounts below. Usage counts toward your plans.</Text>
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

const makeStyles = (colors: Colors) => StyleSheet.create({ box: { gap: space.x3 }, group: { gap: space.x2 }, shareLink: { alignSelf: "flex-start", paddingVertical: space.x3, minHeight: layout.minTouchTarget }, row: { flexDirection: "row", alignItems: "center", gap: space.x2 }, grow: { flex: 1, minWidth: 0 }, reopen: { alignSelf: "flex-start", paddingVertical: space.x2 }, problem: { color: colors.critText } });
