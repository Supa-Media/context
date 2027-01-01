import { StyleSheet, View } from "react-native";
import { radii } from "../../../../design/tokens";
import { useColors } from "../../../../design/theme";
import { BotAvatar } from "../../../faces/BotAvatar";
import { ClaudeFace, isClaudeApp } from "../../../faces/ClaudeFace";
import { botWaiting } from "../../../faces/botIdentity";
import { PersonFace } from "../../../faces/PersonFace";
import { botStateOf, useBotStates } from "../data/botState";
import { botOf, isApp, shownName, shownSides, useBotCards } from "../data/names";
import type { SignWord } from "@context/shared/src/botSign.cjs";
import type { MailParty } from "../data/types";

export { TexFace } from "../../../faces/TexFace";

/** One side of a chat: a bot by its card's picture, a person by their own, and Claude, where no bot has the name, by its mark. */
export function MailFace({ party, size, working = false }: { party: MailParty; size: number; /** Its eyes move: it is at work now. */ working?: boolean }) {
  useBotCards();
  const bot = botOf(party);
  if (party.kind === "person") return <PersonFace name={party.name.startsWith("@") ? party.name : party.id} size={size} />;
  if (isApp(party) && isClaudeApp(party.name)) return <View style={[styles.round, { width: size, height: size }]}><AppFace size={size} /></View>;
  return <BotAvatar bot={bot ?? { name: shownName(party), src: null }} size={size} working={working} />;
}

/** Whether a side is drawn as a bot's character: a bot with no picture of its own. */
const isCharacter = (party: MailParty): boolean => party.kind !== "person" && !(isApp(party) && isClaudeApp(party.name)) && (botOf(party)?.src ?? null) === null && !botWaiting(botOf(party)?.name ?? shownName(party));

/** One plain dot for a bot with a problem: amber while it is paused, red once it has stopped or is offline. */
export function BotDot({ word, size }: { word: SignWord; size: number }) {
  const colors = useColors();
  return <View style={{ width: size, height: size, borderRadius: radii.pill, backgroundColor: word === "paused" ? colors.statusWarn : colors.crit }} />;
}

/** A bot's face with its dot where something is wrong, and nothing where nothing is. The row says the reason. */
function SignedFace({ party, size, ground }: { party: MailParty; size: number; ground: string }) {
  useBotStates();
  const word = botStateOf(party)?.word;
  if (word === undefined) return <MailFace party={party} size={size} />;
  return (
    <View style={{ width: size, height: size }}>
      <MailFace party={party} size={size} />
      <View style={[styles.dot, { backgroundColor: ground }]} testID={`agent-mail-dot-${word}`}>
        <BotDot word={word} size={8} />
      </View>
    </View>
  );
}

/** A chat's face: one, or the first two overlapping for a chat with more. `ground` is what they sit on. `plain` leaves the dot out, where the word is said beside it. */
export function ChatFace({ parties, size, ground, plain = false }: { parties: readonly MailParty[]; size: number; ground: string; plain?: boolean }) {
  useBotCards();
  const [first, second] = shownSides(parties);
  if (first === undefined) return null;
  if (second === undefined) return plain ? <MailFace party={first} size={size} /> : <SignedFace party={first} size={size} ground={ground} />;
  if (isCharacter(first) || isCharacter(second)) {
    // A character has no ground to be cut out of, so the two stand corner to corner, clear of each other, instead of overlapping in a ring.
    const half = Math.round(size * 0.54);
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

/** Whoever's app wrote for them. */
export function AppFace({ size }: { size: number }) {
  return <ClaudeFace owner={null} size={size} />;
}

const styles = StyleSheet.create({
  beside: { position: "absolute" },
  // The dot stands in a thin ring of the ground, a little past the face.
  dot: { position: "absolute", right: -3.5, bottom: -2.5, padding: 1.5, borderRadius: radii.pill },
  round: { borderRadius: radii.pill, overflow: "hidden" },
  second: { position: "absolute", borderRadius: radii.pill, overflow: "hidden" },
});
