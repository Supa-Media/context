/** What the chat header adds after a bot's name and position: one word where something is wrong, and its model. */

import { StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useColors } from "../../../../design/theme";
import { botStateOf, signedSide, useBotStates, WORDS } from "../data/botState";
import type { MailParty } from "../data/types";
import { BotDot } from "./Faces";

/** `dotted`: where the model is set apart by a dot: from the position before it, always, or never. Draws nothing where nothing is known. */
export function BotLine({ parties, size, dotted }: { parties: readonly MailParty[]; size: number; dotted: "position" | "always" | "never" }) {
  useBotStates();
  const colors = useColors();
  const side = signedSide(parties);
  const sign = side === null ? undefined : botStateOf(side);
  if (sign === undefined || (sign.word === undefined && sign.model === undefined)) return null;
  const { word, model } = sign;
  const dot = dotted === "always" || (dotted === "position" && word === undefined);
  return (
    // Never cut: a long position gives way to it.
    <View style={[styles.line, dot && styles.dotted, dot && word === undefined && styles.joined]} testID="agent-mail-bot-line">
      {word === undefined ? null : (
        <View style={styles.word}>
          <View style={styles.dot}>
            <BotDot word={word} size={7} />
          </View>
          <Text style={{ fontSize: size, color: word === "paused" ? colors.warnText : colors.critText }}>{WORDS[word]}</Text>
        </View>
      )}
      {model === undefined ? null : <Text style={{ fontSize: size, color: colors.muted }}>{dot ? `· ${model}` : model}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "baseline", gap: 8, flexShrink: 0 },
  // The dot between two facts, a space from each.
  dotted: { gap: 3 },
  joined: { marginLeft: -3 },
  word: { flexDirection: "row", alignItems: "baseline", gap: 5 },
  dot: { alignSelf: "center" },
});
