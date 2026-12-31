/**
 * An environment's network secrets, in its editor (the bot runner mocks, screens 9 and 10, fixes 4, 10 and 11): each
 * host's header, listed without its value, with Remove; and a new one pasted here and sealed in the vault by the
 * gateway at once (`useBotRunIO.ts` `saveSecret`). Cloudflare adds it to the bot's requests to that host, so the bot
 * never sees it. The gateway asks for one of its person's Cloudflare bots to check whose vault it is.
 */

import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { radii, space } from "../../../../design/tokens";
import { fonts } from "../../../../design/tokens/typography";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { BotRunIO, NetworkSecret } from "./useBotRunIO";

export const SECRET_HELP = "Sealed in your vault. Any bot in this workspace can use it here, and none ever sees it.";

export interface EnvironmentSecretsProps {
  io?: BotRunIO;
  /** One of its person's Cloudflare bots, which the gateway checks the vault against; null with none. */
  bot: string | null;
  /** The environment's file name, or null until it has a valid one. */
  environment: string | null;
  /** An environment already saved: its secrets are read. */
  saved: boolean;
  compact: boolean;
  /** Opened on the Add secret form, its Value focused: a link named this environment (`bot_run`'s secret-link). */
  startAdding?: boolean;
}

export function EnvironmentSecrets({ io, bot, environment, saved, compact, startAdding = false }: EnvironmentSecretsProps) {
  const styles = useThemedStyles(makeStyles);
  const [secrets, setSecrets] = useState<readonly NetworkSecret[]>([]);
  const [adding, setAdding] = useState(startAdding);
  const [host, setHost] = useState("");
  const [header, setHeader] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (io === undefined || bot === null || environment === null || !saved) return;
    let live = true;
    void io.secrets(bot, environment).then((answer) => {
      if (live && !("error" in answer)) setSecrets(answer.secrets);
    });
    return () => {
      live = false;
    };
  }, [io, bot, environment, saved]);

  if (io === undefined || bot === null) {
    return <Text variant="treeMeta" style={styles.muted}>Add a bot that runs on Cloudflare to add secrets.</Text>;
  }

  const remove = async (gone: string) => {
    if (environment === null) return;
    const answer = await io.removeSecret(bot, environment, gone);
    if ("error" in answer) setProblem(answer.error);
    else setSecrets(secrets.filter((each) => each.host !== gone));
  };
  const add = async () => {
    if (environment === null) return setProblem("Name the environment first.");
    if (host.trim() === "" || value.trim() === "") return setProblem("Fill in the host and the value.");
    setBusy(true);
    const answer = await io.saveSecret(bot, { environment, host: host.trim(), secret: value.trim(), ...(header.trim() === "" ? {} : { header: header.trim() }) });
    setBusy(false);
    if ("error" in answer) return setProblem(answer.error);
    setSecrets([...secrets.filter((each) => each.host !== answer.host), { environment, host: answer.host, header: header.trim() || "Authorization", scheme: "" }]);
    setHost("");
    setHeader("");
    setValue("");
    setProblem(null);
    setAdding(false);
  };

  return (
    <View style={styles.box} testID="env-secrets">
      {secrets.length === 0 ? null : (
        <View>
          {secrets.map((each) => (
            <View key={each.host} style={styles.row} testID={`env-secret-${each.host}`}>
              <Text variant="tree" style={styles.grow} numberOfLines={1}>
                {`${each.host} · ${each.header} header`}
              </Text>
              <TextLink label="Remove" accessibilityLabel={`Remove the secret for ${each.host}`} onPress={() => void remove(each.host)} testID={`env-secret-remove-${each.host}`} />
            </View>
          ))}
        </View>
      )}
      {adding ? (
        <View style={styles.adding} testID="env-secret-adding">
          {/* The boxes inside the adding card are named in the regular weight, as the mock draws them. */}
          <View style={compact ? styles.stack : styles.twocol}>
            <View style={[styles.grow, styles.field]}>
              <Text variant="treeMeta" style={styles.muted}>Host</Text>
              <TextField label="Host" labelHidden size="md" value={host} onChangeText={setHost} autoCapitalize="none" autoCorrect={false} placeholder="api.example.com" style={styles.mono} testID="env-secret-host" />
            </View>
            <View style={[styles.grow, styles.field]}>
              <Text variant="treeMeta" style={styles.muted}>Header</Text>
              <TextField label="Header" labelHidden size="md" value={header} onChangeText={setHeader} autoCapitalize="none" autoCorrect={false} placeholder="Authorization" testID="env-secret-header" />
            </View>
          </View>
          <View style={styles.field}>
            <Text variant="treeMeta" style={styles.muted}>Value</Text>
            <TextField label="Value" labelHidden size="md" value={value} onChangeText={setValue} secureTextEntry autoCapitalize="none" autoCorrect={false} autoFocus placeholder="Paste the value" hint={SECRET_HELP} testID="env-secret-value" />
          </View>
          {problem === null ? null : (
            <Text variant="treeMeta" role="alert" style={styles.problem}>
              {problem}
            </Text>
          )}
          <View style={styles.foot}>
            <TextLink label="Cancel" onPress={() => { setAdding(false); setProblem(null); }} testID="env-secret-cancel" />
            <Button label={busy ? "Adding…" : "Add secret"} kind="quiet" size="sm" disabled={busy} onPress={() => void add()} testID="env-secret-add" />
          </View>
        </View>
      ) : (
        <>
          <TextLink label="+ Add secret" onPress={() => setAdding(true)} style={styles.addWord} testID="env-secret-open" />
          <Text variant="treeMeta" style={styles.muted}>{SECRET_HELP}</Text>
          {problem === null ? null : (
            <Text variant="treeMeta" role="alert" style={styles.problem}>
              {problem}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 40, borderBottomWidth: 1, borderBottomColor: colors.line },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    adding: { gap: space.x2, padding: space.x3, borderRadius: radii.card, backgroundColor: colors.chipFill },
    twocol: { flexDirection: "row", gap: space.x2 },
    stack: { gap: space.x2 },
    field: { gap: space.x1 },
    mono: { fontFamily: fonts.mono },
    foot: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: space.x3 },
    addWord: { alignSelf: "flex-start", paddingVertical: space.x2 },
    muted: { color: colors.muted },
    problem: { color: colors.critText },
  });
