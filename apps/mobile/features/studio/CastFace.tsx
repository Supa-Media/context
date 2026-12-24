import type { CastActor } from "@context/shared";
import { StyleSheet, View } from "react-native";
import { BotAvatar, useBotIdentity } from "../console/faces/BotAvatar";
import { PersonFace } from "../console/faces/PersonFace";

/**
 * Someone in a cast scene, drawn as the shared face (the approved mock, Dec 9: round faces, never a letter tile): a
 * person as their own face, an agent as its bot's picture, else a brush drawing on a ground from its name. A scene's
 * names are often made up, so an agent no bot answers to is still drawn as a bot, never as an unbound person.
 */
export function CastFace({ actor, size, faded = false }: { actor: CastActor; size: number; faded?: boolean }) {
  const bot = useBotIdentity(actor.kind === "agent" ? actor.name : null);
  const face =
    actor.kind === "agent" ? <BotAvatar bot={bot ?? { name: actor.name, src: null }} size={size} /> : <PersonFace name={actor.name} size={size} testID="studio-cast-face" />;
  return faded ? <View style={styles.faded}>{face}</View> : face;
}

const styles = StyleSheet.create({ faded: { opacity: 0.5 } });
