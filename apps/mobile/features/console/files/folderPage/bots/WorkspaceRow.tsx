/**
 * A Cloudflare bot's Workspace row, opened (the bot runner mocks, screens 3 and 4, fix 2): whether its last run's
 * files, installs and checkouts carry over, and one quiet "Start fresh next run" that acts at once, with the Undo line
 * under it while the ask can still be taken back (`useBotRun.ts` `startFresh`). The health line's fix for a stuck
 * bot is the same action (`RunHealthLine.tsx`).
 */

import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { UndoLine } from "../../../../design/components/UndoLine";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { Fresh } from "./useBotRun";
import type { KeptWorkspace } from "./runHealth";
import { Note } from "./RunParts";

export const FRESH_UNDO = "Next run starts fresh";

export interface FreshControl {
  readonly fresh: Fresh;
  readonly freshProblem: string | null;
  startFresh(): void;
  undoFresh(): void;
}

/** The Undo line while Start fresh can be taken back; nothing otherwise. */
export function FreshUndo({ control, testID }: { control: FreshControl; testID: string }) {
  if (control.fresh !== "pending") return null;
  return <UndoLine message={FRESH_UNDO} onUndo={control.undoFresh} testID={testID} undoTestID={`${testID}-undo`} />;
}

export function WorkspaceEditor({ workspace, control }: { workspace: KeptWorkspace | undefined; control: FreshControl }) {
  const styles = useThemedStyles(makeStyles);
  const kept = workspace?.kept === true && control.fresh === "no";
  return (
    <View style={styles.box} testID="bot-run-workspace">
      <Note>{control.fresh !== "no" ? "Its next run starts empty and clones its repositories again." : kept ? "Its files, installs and checkouts carry over to the next run." : "Nothing is kept yet. Its next run starts empty."}</Note>
      {kept ? <Button label="Start fresh next run" kind="quiet" size="sm" style={styles.button} onPress={control.startFresh} testID="bot-run-workspace-fresh" /> : null}
      <FreshUndo control={control} testID="bot-run-workspace-undo" />
      {control.freshProblem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {control.freshProblem}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    button: { alignSelf: "flex-start" },
    problem: { color: colors.critText },
  });
