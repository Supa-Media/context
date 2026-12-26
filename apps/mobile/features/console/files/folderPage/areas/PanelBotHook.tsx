/**
 * How Context reaches a bot, in the Setup section of its own page (Dev,
 * 2026-11-27: "the setup options should be in the bot page"; `BotSetup.tsx`):
 * the bot's webhook, the only way it is reached
 * (`apps/convex/functions/botHooks.ts`, decided by the owner 2026-11-25). A bot sets its own from its setup prompt, sending its secret
 * from its shell; by hand, the address and an optional header are typed here
 * once and sealed on the account server, and nobody reads them back. The
 * signing key is made here and sealed with them, and shown once only for a
 * webhook with no header, the one way such a bot can tell a call is ours. After
 * that the panel shows the host, the header's last four characters, who set
 * it, how the last call went, and Send a test.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useAction, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { mailJoinName } from "@context/shared/src/areaBots.cjs";
import { makeSigningKey } from "@context/shared/src/botHooks.cjs";
import { writeClipboard } from "../../../../design/clipboard";
import { Button } from "../../../../design/components/Button";
import { SolidButton } from "../../../../design/components/SolidButton";
import { TextField } from "../../../../design/components/Input";
import { TextLink } from "../../../../design/components/TextLink";
import { Text } from "../../../../design/components/Text";
import { fonts, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useQueryWhileSignedIn } from "../../../useQueryWhileSignedIn";

/** One saved webhook as the list answers it: never the address or a secret. */
export interface HookRow {
  bot: string;
  host: string;
  headerEnds: string | null;
  setByName: string;
  lastCallAt: number | null;
  lastCallOk: boolean | null;
  lastCallStatus: number | null;
  canReplace: boolean;
}

/** The webhook, as drawn: what is saved and its last call, or the form to save one. */
export function BotHookView({
  bot,
  label = bot,
  row,
  canEdit,
  save,
  test,
  remove,
  extra,
  compact = false,
}: {
  bot: string;
  /** The name to show people, when it is not the mail name `bot` (the copy only; `bot` keys the webhook). */
  label?: string;
  row: HookRow | null | undefined;
  canEdit: boolean;
  save: (address: string, headerLine: string, signingKey: string) => Promise<void>;
  test: () => Promise<{ ok: boolean; status: number }>;
  /**
   * Takes the webhook down (Seyi, 2026-11-30, through Grok Bot). Offered to whoever may replace it, its setter or an
   * owner, the same rule as `manage area { webhook: { bot, remove: true } }`, and asked once more before it runs.
   */
  remove?: () => Promise<void>;
  /** More buttons beside Send a test and Replace (its setup prompt's Copy). */
  extra?: React.ReactNode;
  /** Drawn under a Webhook row that already names its host (the bot panel's Setup): its actions alone. */
  compact?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState("");
  const [header, setHeader] = useState("");
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  if (row === undefined) return null;
  // The bot sets its own webhook from its setup prompt; typing one here is the way by hand, behind a link (the owner, 2026-11-25).
  const showForm = canEdit && editing && (row === null || row.canReplace);

  const onSave = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const key = makeSigningKey((bytes) => globalThis.crypto.getRandomValues(bytes));
    try {
      await save(address.trim(), header.trim(), key);
      // A webhook with a header already proves the call is ours: its key is kept, unseen, and never offered.
      setShownKey(header.trim() === "" ? key : null);
      setCopied(false);
      setEditing(false);
      setAddress("");
      setHeader("");
    } catch (error) {
      const said = (error as { data?: { message?: unknown } })?.data?.message;
      setProblem(typeof said === "string" ? said : "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const onRemove = async () => {
    if (busy || remove === undefined) return;
    setBusy(true);
    setProblem(null);
    try {
      await remove();
      setConfirming(false);
      setTested(null);
    } catch (error) {
      const said = (error as { data?: { message?: unknown } })?.data?.message;
      setProblem(typeof said === "string" ? said : "That didn't remove it. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const onTest = async () => {
    if (busy) return;
    setBusy(true);
    setTested(null);
    try {
      const answer = await test();
      setTested(answer.ok ? `${label} answered (${answer.status}).` : answer.status === 0 ? `${label} couldn't be reached.` : `${label} answered ${answer.status}.`);
    } catch {
      setTested("The test didn't send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.box} testID="area-panel-hook">
      {row === null ? null : (
        <View style={styles.saved}>
          {/* The host alone: the header's last characters and who saved it meant nothing to its person (Dev, 2026-11-27,
              of "Header ends lbM= · set by @seyi": "what does this mean? and why do we have to show it"). */}
          {compact ? null : <Text variant="tree" numberOfLines={1} testID="area-panel-hook-saved">{`Webhook at ${row.host}`}</Text>}
          {canEdit ? (
            <View style={styles.actions}>
              <Button label="Send a test" kind="quiet" size="sm" onPress={() => void onTest()} testID="area-panel-hook-test" />
              {row.canReplace && !editing ? (
                <Button label="Replace" kind="quiet" size="sm" onPress={() => setEditing(true)} testID="area-panel-hook-replace" />
              ) : null}
              {row.canReplace && remove !== undefined && !editing && !confirming ? (
                <Button label="Remove webhook" kind="quiet" size="sm" onPress={() => setConfirming(true)} testID="area-panel-hook-remove" />
              ) : null}
              {extra}
            </View>
          ) : null}
          {confirming ? (
            <View style={styles.confirm} testID="area-panel-hook-remove-confirm">
              <Text variant="treeMeta" style={styles.muted}>{`Remove ${label}'s webhook? Context stops calling it, and ${label} finds new mail only when it checks in.`}</Text>
              <View style={styles.actions}>
                <Button label="Remove" kind="quiet" size="sm" onPress={() => void onRemove()} disabled={busy} testID="area-panel-hook-remove-yes" />
                <Button label="Keep it" kind="quiet" size="sm" onPress={() => setConfirming(false)} testID="area-panel-hook-remove-no" />
              </View>
            </View>
          ) : null}
          {tested === null ? null : <Text variant="treeMeta" style={styles.muted} testID="area-panel-hook-last">{tested}</Text>}
        </View>
      )}
      {row === null && !canEdit && !compact ? <Text variant="treeMeta" style={styles.muted}>No webhook yet.</Text> : null}
      {row === null && canEdit && !editing ? (
        <View style={styles.saved}>
          <TextLink tone="quiet" label="Set the webhook up by hand" onPress={() => setEditing(true)} testID="area-panel-hook-by-hand" />
        </View>
      ) : null}
      {showForm ? (
        <View style={styles.form}>
          <TextField
            label={`${label}'s webhook address`}
            labelHidden
            size="sm"
            value={address}
            onChangeText={setAddress}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={`${label}'s webhook address`}
            placeholder="https://… the bot's webhook"
            testID="area-panel-hook-address"
          />
          <TextField
            label="A header to send, optional"
            labelHidden
            size="sm"
            value={header}
            onChangeText={setHeader}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="A header to send, optional"
            placeholder="Authorization: Bearer … (optional)"
            testID="area-panel-hook-header"
          />
          <Text variant="treeMeta" style={styles.muted}>Saved sealed. Nobody can read it back, you included.</Text>
          <SolidButton label={row === null ? "Save webhook" : "Replace webhook"} size="sm" onPress={() => void onSave()} disabled={busy || address.trim() === ""} testID="area-panel-hook-save" />
        </View>
      ) : null}
      {problem === null ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text>}
      {shownKey === null ? null : (
        <View style={styles.key} testID="area-panel-hook-key">
          <Text variant="treeMeta" style={styles.strong}>Signing key, shown once</Text>
          <Text variant="treeMeta" style={styles.mono} selectable numberOfLines={1}>{shownKey}</Text>
          <Text variant="treeMeta" style={styles.muted}>{`Give it to ${label} to check each call's x-context-signature.`}</Text>
          <Pressable
            role="button"
            onPress={() => {
              void writeClipboard(shownKey).then(() => setCopied(true));
            }}
            style={styles.link}
            testID="area-panel-hook-key-copy"
          >
            <Text variant="treeMeta" style={styles.linkWord}>{copied ? "Copied" : "Copy key"}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** The webhook of one bot in one workspace, read and saved through the account server. */
export function BotHookFields({ workspaceId, bot, label = bot, canEdit, extra, compact = false }: { workspaceId: string; bot: string; label?: string; canEdit: boolean; extra?: React.ReactNode; compact?: boolean }) {
  const id = workspaceId as Id<"workspaces">;
  const rows = useQueryWhileSignedIn(api.functions.botHooks.botHookList, { workspaceId: id });
  const setHook = useAction(api.functions.botHooks.setBotHook);
  const testHook = useAction(api.functions.botHooks.testBotHook);
  const removeHook = useMutation(api.functions.botHooks.removeBotHook);
  const name = mailJoinName(bot);
  const row = rows === undefined ? undefined : (rows.find((entry) => entry.bot === name) ?? null);
  return (
    <BotHookView
      bot={bot}
      label={label}
      row={row}
      canEdit={canEdit}
      save={async (address, headerLine, signingKey) => {
        await setHook({ workspaceId: id, bot, address, signingKey, ...(headerLine === "" ? {} : { headerLine }) });
      }}
      test={() => testHook({ workspaceId: id, bot })}
      remove={async () => {
        await removeHook({ workspaceId: id, bot });
      }}
      extra={extra}
      compact={compact}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x1 },
    saved: { gap: space.x2 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    link: { paddingVertical: 2 },
    linkWord: { color: colors.text, fontWeight: "600" },
    form: { gap: space.x1 },
    key: { gap: 2, paddingVertical: space.x1, borderTopWidth: 1, borderTopColor: colors.line },
    strong: { color: colors.text, fontWeight: "600" },
    mono: { fontFamily: fonts.mono, color: colors.text },
    muted: { color: colors.muted },
    problem: { color: colors.critText },
    confirm: { gap: space.x1 },
  });
