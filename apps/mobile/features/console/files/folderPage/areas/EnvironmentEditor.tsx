/**
 * A Cloudflare bot's Environment row, opened (`projects/bot-runner/environments-brief.md`, SUPA-208, and its mocks,
 * screen 2): which of its person's environments its runs get, picked from a list, or No environment (the full network
 * and no repositories). Picking writes the card's `environment:` line. The environments themselves, their network,
 * secrets, setup and repositories, are edited from the Bots page's Environments list (`EnvironmentPanel.tsx`), which
 * "Edit environments" opens.
 */

import { useEffect, useState } from "react";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { StyleSheet } from "react-native";
import type { PropertyChanges } from "../useFolderPage";
import { summaryWords, titleOf, type EnvironmentSummary } from "./environments";
import { EditFoot, Note, OptionRows } from "./RunParts";
import { lostWords } from "./runOrder";
import { useSecretCounts } from "./EnvironmentsList";
import type { BotRunIO } from "./useBotRunIO";

export const NO_ENVIRONMENT = "No environment";
export const NEXT_RUN = "Applies on next run";
const NONE = "-none";

export interface EnvironmentEditorProps {
  /** The environment its card names, or null. */
  environment: string | null;
  environments: readonly EnvironmentSummary[];
  /** Reads the environments other people here keep, once the row is open; absent, only its person's are listed. */
  others?: () => Promise<readonly EnvironmentSummary[]>;
  write: (changes: PropertyChanges) => Promise<string | null>;
  close: () => void;
  /** Opens the environment in the Bots page's editor (the picked one, or a new one); absent where there is none. */
  onEdit?: (name: string | null) => void;
  /** The runner's IO and this bot, to count each environment's sealed secrets; absent, none are counted. */
  io?: BotRunIO;
  bot?: string;
  /** Whether the bot has a run order (`RunOrderRow.tsx`): a pick that would lose a backup says so before it is saved. */
  ranked?: boolean;
}

/** The row's value: the environment's name as words, or No environment. */
export const environmentWords = (environment: string | null) => (environment === null ? NO_ENVIRONMENT : titleOf(environment));

export function EnvironmentEditor({ environment, environments, others, write, close, onEdit, io, bot, ranked = false }: EnvironmentEditorProps) {
  const styles = useThemedStyles(makeStyles);
  const [picked, setPicked] = useState(environment ?? NONE);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const secrets = useSecretCounts(io, bot ?? null, environments);
  const lost = useLostBackups(picked === (environment ?? NONE) ? undefined : picked === NONE ? null : picked, ranked ? io : undefined, bot);
  // A card can name an environment whose note is gone: it stays a choice, so saving keeps what the card says.
  const theirs = useOthers(others);
  const names = [...environments, ...theirs].map((each) => each.name);
  const options = [
    { id: NONE, label: NO_ENVIRONMENT, meta: "Full network, no repositories" },
    ...environments.map((each) => ({ id: each.name, label: titleOf(each.name), meta: summaryWords(each, secrets.get(each.name)) })),
    ...theirs.map((each) => ({ id: each.name, label: titleOf(each.name), meta: summaryWords(each) })),
    ...(environment !== null && !names.includes(environment) ? [{ id: environment, label: titleOf(environment), meta: environment.includes("/") ? `Includes @${environment.split("/")[0]}'s logins` : "Not found" }] : []),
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
        {"Every bot in this workspace can use it, logins included. "}
        {onEdit === undefined || picked.includes("/") ? null : <TextLink label="Edit environments" onPress={() => onEdit(picked === NONE ? null : picked)} testID="bot-run-environment-edit" />}
      </Note>
      {lost.words === null ? null : <Note testID="bot-run-environment-lost">{lost.words}</Note>}
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      <EditFoot busy={busy} waiting={lost.checking} note={NEXT_RUN} onCancel={close} onSave={() => void save()} testID="bot-run-environment" />
    </>
  );
}

/** Read when the row opens, not with the page: most bots stay in their own person's environments. */
function useOthers(read: (() => Promise<readonly EnvironmentSummary[]>) | undefined): readonly EnvironmentSummary[] {
  const [found, setFound] = useState<readonly EnvironmentSummary[]>([]);
  useEffect(() => {
    let live = true;
    void read?.().then((each) => { if (live) setFound(each); }, () => undefined);
    return () => { live = false; };
    // Once an opening: the caller's function is a new one on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return found;
}

/**
 * The backups in use now that have no login in the picked environment (undefined: the card's own, nothing to say). Both
 * orders are asked of the gateway at the pick, so a backup added a moment ago in the Run order row is counted.
 */
function useLostBackups(picked: string | null | undefined, io: BotRunIO | undefined, bot: string | undefined) {
  const [found, setFound] = useState<{ for: string | null; words: string | null } | null>(null);
  const asks = picked !== undefined && io?.order !== undefined && bot !== undefined;
  useEffect(() => {
    if (!asks) return;
    let live = true;
    void Promise.all([io!.order!(bot!), io!.order!(bot!, picked)]).then(([now, then]) => {
      if (!live) return;
      const words = "error" in now || "error" in then
        ? "Couldn’t check which backups have a login there."
        : lostWords(then.drops.filter((each) => now.backups.some((used) => used.id === each.id)), picked === null ? null : titleOf(picked!));
      setFound({ for: picked!, words });
    });
    return () => {
      live = false;
    };
    // The pick is what is asked about; the rest is the same bot while this row is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks, picked]);
  const known = asks && found !== null && found.for === picked;
  return { words: known ? found.words : null, checking: asks && !known };
}

const makeStyles = (colors: Colors) => StyleSheet.create({ problem: { color: colors.critText } });
