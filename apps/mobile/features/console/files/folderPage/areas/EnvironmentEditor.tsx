/**
 * A Cloudflare bot's Environment row, opened (`projects/bot-runner/environments-brief.md`, SUPA-208, and its mocks,
 * screen 2): which of its person's environments its runs get, picked from a list, or No environment (the full network
 * and no repositories). Picking writes the card's `environment:` line. The environments themselves, their network,
 * secrets, setup and repositories, are edited from the Bots page's Environments list (`EnvironmentPanel.tsx`), which
 * "Edit environments" opens.
 */

import { useState } from "react";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { StyleSheet } from "react-native";
import type { PropertyChanges } from "../useFolderPage";
import { summaryWords, titleOf, type EnvironmentSummary } from "./environments";
import { EditFoot, Note, OptionRows } from "./RunParts";
import { useSecretCounts } from "./EnvironmentsList";
import type { BotRunIO } from "./useBotRunIO";

export const NO_ENVIRONMENT = "No environment";
export const NEXT_RUN = "Applies on next run";
const NONE = "-none";

export interface EnvironmentEditorProps {
  /** The environment its card names, or null. */
  environment: string | null;
  environments: readonly EnvironmentSummary[];
  write: (changes: PropertyChanges) => Promise<string | null>;
  close: () => void;
  /** Opens the environment in the Bots page's editor (the picked one, or a new one); absent where there is none. */
  onEdit?: (name: string | null) => void;
  /** The runner's IO and this bot, to count each environment's sealed secrets; absent, none are counted. */
  io?: BotRunIO;
  bot?: string;
}

/** The row's value: the environment's name as words, or No environment. */
export const environmentWords = (environment: string | null) => (environment === null ? NO_ENVIRONMENT : titleOf(environment));

export function EnvironmentEditor({ environment, environments, write, close, onEdit, io, bot }: EnvironmentEditorProps) {
  const styles = useThemedStyles(makeStyles);
  const [picked, setPicked] = useState(environment ?? NONE);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const secrets = useSecretCounts(io, bot ?? null, environments);
  // A card can name an environment whose note is gone: it stays a choice, so saving keeps what the card says.
  const names = environments.map((each) => each.name);
  const options = [
    { id: NONE, label: NO_ENVIRONMENT, meta: "Full network, no repositories" },
    ...environments.map((each) => ({ id: each.name, label: titleOf(each.name), meta: summaryWords(each, secrets.get(each.name)) })),
    ...(environment !== null && !names.includes(environment) ? [{ id: environment, label: titleOf(environment), meta: "Not found" }] : []),
  ];
  const save = async () => {
    setBusy(true);
    const why = picked === (environment ?? NONE) ? null : await write([["environment", picked === NONE ? null : picked]]);
    setBusy(false);
    setProblem(why);
    if (why === null) close();
  };
  return (
    <>
      <OptionRows<string> label="Environment" options={options} value={picked} onPick={setPicked} testID="bot-run-environment" />
      <Note>
        {"Shared by your bots. "}
        {onEdit === undefined ? null : <TextLink label="Edit environments" onPress={() => onEdit(picked === NONE ? null : picked)} testID="bot-run-environment-edit" />}
      </Note>
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      <EditFoot busy={busy} note={NEXT_RUN} onCancel={close} onSave={() => void save()} testID="bot-run-environment" />
    </>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({ problem: { color: colors.critText } });
