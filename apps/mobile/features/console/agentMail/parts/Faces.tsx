import { StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { radii } from "../../../design/tokens";
import { BotAvatar, useBotIdentity } from "../../faces/BotAvatar";
import { ClaudeFace } from "../../faces/ClaudeFace";
import { PersonFace } from "../../faces/PersonFace";
import type { MailParty } from "../data/types";

/** One side of a chat: a bot by its card's picture, a person by their own. */
export function MailFace({ party, size }: { party: MailParty; size: number }) {
  const bot = useBotIdentity(party.name);
  if (party.kind === "person") return <PersonFace name={party.id} size={size} />;
  return <BotAvatar bot={bot ?? { name: party.name, src: null }} size={size} />;
}

/** A chat's face: one, or two overlapping for a chat between two others. `ground` is what they sit on. */
export function ChatFace({ parties, size, ground }: { parties: readonly MailParty[]; size: number; ground: string }) {
  if (parties.length === 1) return <MailFace party={parties[0]!} size={size} />;
  const each = Math.round(size * 0.68);
  const ring = 2;
  return (
    <View style={{ width: size, height: size }}>
      <MailFace party={parties[0]!} size={each} />
      <View style={[styles.second, { borderColor: ground, borderWidth: ring, right: -ring, bottom: -ring }]}>
        <MailFace party={parties[1]!} size={each} />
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
  second: { position: "absolute", borderRadius: radii.pill, overflow: "hidden" },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    tex: { borderRadius: radii.pill, backgroundColor: colors.emptyMark, alignItems: "center", justifyContent: "center" },
  });
