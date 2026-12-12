/**
 * A Cloudflare bot's Environment row, opened (`projects/bot-runner/environments-brief.md`, SUPA-208): which of its
 * person's environments its runs get (the card's `environment:` line; the environment itself is the note
 * `bots/<you>/environments/<name>.md`), and that environment's network secrets: each host's header, listed without its
 * value, and a new one pasted here and sealed in the vault by the gateway. Cloudflare adds it to the bot's requests to
 * that host, so the bot never sees it. An agent's `secret-link` brings the person here.
 *
 * The smallest form on the row's existing parts; the UI builder's mocks may replace it.
 */

import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { validName } from "@context/shared/src/botEnvironment.cjs";
import type { PropertyChanges } from "../useFolderPage";
import { EditFoot, Note } from "./RunParts";
import type { BotRunIO, NetworkSecret } from "./useBotRunIO";

export interface EnvironmentEditorProps {
  slug: string;
  environment: string | null;
  io: BotRunIO;
  write: (changes: PropertyChanges) => Promise<string | null>;
  close: () => void;
}

export const NAME_WORDS = "Lower-case letters, digits and dashes, like web.";

export function EnvironmentEditor({ slug, environment, io, write, close }: EnvironmentEditorProps) {
  const styles = useThemedStyles(makeStyles);
  const [name, setName] = useState(environment ?? "");
  const [host, setHost] = useState("");
  const [header, setHeader] = useState("");
  const [value, setValue] = useState("");
  const [secrets, setSecrets] = useState<readonly NetworkSecret[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (environment === null) return;
    let live = true;
    void io.secrets(slug, environment).then((answer) => {
      if (live) setSecrets("error" in answer ? [] : answer.secrets);
    });
    return () => {
      live = false;
    };
  }, [io, slug, environment]);

  const remove = async (gone: string) => {
    if (environment === null) return;
    const answer = await io.removeSecret(slug, environment, gone);
    if ("error" in answer) setProblem(answer.error);
    else setSecrets((secrets ?? []).filter((each) => each.host !== gone));
  };

  const save = async () => {
    const typed = name.trim().toLowerCase();
    if (typed !== "" && !validName(typed)) return setProblem(NAME_WORDS);
    setBusy(true);
    let why: string | null = null;
    if (typed !== (environment ?? "")) why = await write([["environment", typed === "" ? null : typed]]);
    if (why === null && environment !== null && typed === environment && (host.trim() !== "" || value.trim() !== "")) {
      if (host.trim() === "" || value.trim() === "") why = "Fill in the host and the secret.";
      else {
        const answer = await io.saveSecret(slug, { environment, host: host.trim(), secret: value.trim(), ...(header.trim() === "" ? {} : { header: header.trim() }) });
        if ("error" in answer) why = answer.error;
      }
    }
    setBusy(false);
    setProblem(why);
    if (why === null) close();
  };

  return (
    <>
      <TextField label="Environment" size="sm" value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false} placeholder="None" accessibilityLabel="Environment" testID="bot-run-environment-name" />
      <Note>{`Its runs get bots/<you>/environments/${name.trim() === "" ? "<name>" : name.trim().toLowerCase()}.md: network, hosts, repos, setup and variables.`}</Note>
      {environment !== null ? (
        <>
          <View style={styles.list} testID="bot-run-environment-secrets">
            <Text variant="treeMeta">Network secrets</Text>
            {(secrets ?? []).length === 0 ? <Note>{secrets === null ? "Reading…" : "None yet"}</Note> : null}
            {(secrets ?? []).map((each) => (
              <View key={each.host} style={styles.secret}>
                <Text variant="tree" style={styles.host} numberOfLines={1}>{`${each.host} · ${each.header}`}</Text>
                <TextLink label="Remove" onPress={() => void remove(each.host)} testID={`bot-run-environment-remove-${each.host}`} />
              </View>
            ))}
          </View>
          <TextField label="Host" size="sm" value={host} onChangeText={setHost} autoCapitalize="none" autoCorrect={false} placeholder="api.example.com" accessibilityLabel="Host" testID="bot-run-environment-host" />
          <TextField label="Header" size="sm" value={header} onChangeText={setHeader} autoCapitalize="none" autoCorrect={false} placeholder="Authorization" accessibilityLabel="Header" testID="bot-run-environment-header" />
          <TextField label="Secret" labelHidden size="sm" value={value} onChangeText={setValue} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Paste the secret" accessibilityLabel="Secret" testID="bot-run-environment-value" />
          <Note>Kept sealed in the vault. Cloudflare adds it to the bot's requests to that host; the bot never sees it.</Note>
        </>
      ) : null}
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      <EditFoot busy={busy} onCancel={close} onSave={() => void save()} testID="bot-run-environment" />
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { gap: space.x1 },
    secret: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    host: { flexShrink: 1, flexGrow: 1 },
    problem: { color: colors.critText },
  });
