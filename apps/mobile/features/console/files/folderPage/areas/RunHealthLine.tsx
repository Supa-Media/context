/**
 * The runner's own check, when the bot needs its person, inside the panel's health block (the bot runner mocks,
 * screen 5, fix 3): "Needs you" with the amber clock (waiting on its person), the reason in a few words, and the one fix for its cause
 * (`runHealth.ts`). Start fresh acts at once, so its Undo line takes the fix's place while it can be taken back.
 */

import { StyleSheet, View } from "react-native";
import { StatusWords } from "../../../../design/components/StatusWords";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useRowLink, useRowVariant } from "./RowText";
import { FIX_LABEL, healthLine, type HealthFix } from "./runHealth";
import type { RunHealth } from "./runSetup";
import { FreshUndo, type FreshControl } from "./WorkspaceRow";

export function RunHealthLine({ health, fresh, onFix, whose }: { health: RunHealth; fresh: FreshControl; onFix: (fix: HealthFix) => void; /** Whose it is, for anybody else: they are told, and only its person has the fix. */ whose?: string }) {
  const line = healthLine(health);
  const variant = useRowVariant();
  const link = useRowLink();
  if (line === null) return null;
  const canFix = whose === undefined && line.fix !== null;
  const asked = line.fix === "fresh" && fresh.fresh !== "no";
  return (
    <View role="alert" testID="bot-run-health">
      <View style={styles.line}>
        {/* One line of words, as the Bots list says it. */}
        <StatusWords tone="waiting" variant={variant} style={styles.words} testID="bot-run-health-reason">
          {`Needs ${whose ?? "you"}: ${line.reason}`}
        </StatusWords>
        {!canFix || asked ? null : <TextLink style={link} label={FIX_LABEL[line.fix]} onPress={() => onFix(line.fix!)} testID="bot-run-health-fix" />}
      </View>
      {canFix && line.fix === "fresh" ? <FreshUndo control={fresh} testID="bot-run-health-undo" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x2 },
  // Level with its fix, whose press area is taller than the words.
  words: { alignSelf: "center" },
});
