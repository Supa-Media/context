/**
 * The runner's own check, when the bot needs its person, inside the panel's health block (the bot runner mocks,
 * screen 5, fix 3): "Needs you" with the amber pencil underline (waiting on its person; the compact panel, Dev 2026-12-12), the reason in a few words, and the one fix for its cause
 * (`runHealth.ts`). Start fresh acts at once, so its Undo line takes the fix's place while it can be taken back.
 */

import { StyleSheet, View } from "react-native";
import { StatusWords } from "../../../../design/components/StatusWords";
import { TextLink } from "../../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { RowText, useRowLink, useRowVariant } from "./RowText";
import { FIX_LABEL, healthLine, type HealthFix } from "./runHealth";
import type { RunHealth } from "./runSetup";
import { FreshUndo, type FreshControl } from "./WorkspaceRow";

export function RunHealthLine({ health, fresh, onFix }: { health: RunHealth; fresh: FreshControl; onFix: (fix: HealthFix) => void }) {
  const styles = useThemedStyles(makeStyles);
  const line = healthLine(health);
  const variant = useRowVariant();
  const link = useRowLink();
  if (line === null) return null;
  const asked = line.fix === "fresh" && fresh.fresh !== "no";
  return (
    <View role="alert" testID="bot-run-health">
      <View style={styles.line}>
        {/* One Text, as the Bots list draws it, so the swipe and the reason share a baseline. */}
        <RowText style={styles.reason} testID="bot-run-health-reason">
          <StatusWords tone="waiting" variant={variant} testID="bot-run-health-word">
            Needs you
          </StatusWords>
          {` ${line.reason.charAt(0).toLowerCase()}${line.reason.slice(1)}${line.fix === null || asked ? "" : " "}`}
        </RowText>
        {line.fix === null || asked ? null : <TextLink style={link} label={FIX_LABEL[line.fix]} onPress={() => onFix(line.fix!)} testID="bot-run-health-fix" />}
      </View>
      {line.fix === "fresh" ? <FreshUndo control={fresh} testID="bot-run-health-undo" /> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    line: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline" },
    reason: { color: colors.text2 },
  });
