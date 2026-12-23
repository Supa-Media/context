import { StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { radii } from "../../../design/tokens";
import { BotAvatar } from "../../faces/BotAvatar";
import { ClaudeFace, isClaudeApp } from "../../faces/ClaudeFace";
import { PersonFace } from "../../faces/PersonFace";
import { botOf, isApp, shownName, shownSides, useBotCards } from "../data/names";
import type { MailParty } from "../data/types";

/** One side of a chat: a bot by its card's picture, a person by their own, and Claude, where no bot has the name, by its mark. */
export function MailFace({ party, size }: { party: MailParty; size: number }) {
  useBotCards();
  const bot = botOf(party);
  if (party.kind === "person") return <PersonFace name={party.id} size={size} />;
  if (isApp(party) && isClaudeApp(party.name)) return <View style={[styles.round, { width: size, height: size }]}><AppFace size={size} /></View>;
  return <BotAvatar bot={bot ?? { name: shownName(party), src: null }} size={size} />;
}

/** Whether a side is drawn as a bot's character: a bot with no picture of its own. */
const isCharacter = (party: MailParty): boolean => party.kind !== "person" && !(isApp(party) && isClaudeApp(party.name)) && (botOf(party)?.src ?? null) === null;

/** A chat's face: one, or the first two overlapping for a chat with more. `ground` is what they sit on. */
export function ChatFace({ parties, size, ground }: { parties: readonly MailParty[]; size: number; ground: string }) {
  useBotCards();
  const [first, second] = shownSides(parties);
  if (first === undefined) return null;
  if (second === undefined) return <MailFace party={first} size={size} />;
  if (isCharacter(first) || isCharacter(second)) {
    // A character has no ground to be cut out of, so the two stand apart instead of overlapping in a ring.
    const half = Math.round(size * 0.62);
    return (
      <View style={{ width: size, height: size }}>
        <MailFace party={first} size={half} />
        <View style={[styles.beside, { right: 0, bottom: 0 }]}>
          <MailFace party={second} size={half} />
        </View>
      </View>
    );
  }
  const each = Math.round(size * 0.68);
  const ring = 2;
  return (
    <View style={{ width: size, height: size }}>
      <MailFace party={first} size={each} />
      <View style={[styles.second, { borderColor: ground, borderWidth: ring, right: -ring, bottom: -ring }]}>
        <MailFace party={second} size={each} />
      </View>
    </View>
  );
}

/** Tex: its # on its blue. */
export function TexFace({ size }: { size: number }) {
  const themed = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={[themed.tex, { width: size, height: size }]} aria-hidden>
      <Svg width={size * 0.48} height={size * 0.48} viewBox="0 0 1 1" fill="none">
        <Path d="M.4 .12L.3 .88M.7 .12L.6 .88M.14 .36h.74M.1 .66h.74" stroke={colors.switchKnob} strokeWidth={0.13} strokeLinecap="round" />
      </Svg>
    </View>
  );
}

/** Whoever's app wrote for them. */
export function AppFace({ size }: { size: number }) {
  return <ClaudeFace owner={null} size={size} />;
}

const styles = StyleSheet.create({
  beside: { position: "absolute" },
  round: { borderRadius: radii.pill, overflow: "hidden" },
  second: { position: "absolute", borderRadius: radii.pill, overflow: "hidden" },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    tex: { borderRadius: radii.pill, backgroundColor: colors.emptyMark, alignItems: "center", justifyContent: "center" },
  });
