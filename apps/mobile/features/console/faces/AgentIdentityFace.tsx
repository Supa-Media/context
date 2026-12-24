/**
 * An agent's face wherever its activity is listed: its bot's own picture (or character), else, unbound, its person's face
 * faded inside a dashed ring, never the app it runs in, a robot or a colour square (Seyi, 2026-12-03), and never the
 * person's own plain face, which is how a person is drawn (Seyi, 2026-12-05: "I'm not an agent"). Which is decided by
 * `agentShown` (`botIdentity.ts`), drawn again as the bot directory fills.
 */

import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { useThemedStyles, type Colors } from "../../design/theme";
import { BotAvatar } from "./BotAvatar";
import { PersonFace } from "./PersonFace";
import { agentShown, botsVersion, subscribeBots } from "./botIdentity";

export function AgentIdentityFace({ name, bot, size, round = false }: { name: string; bot?: string | null; size: number; round?: boolean }) {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const shown = agentShown(name, bot);
  return shown.kind === "unbound" ? <UnboundFace person={shown.person} size={size} /> : <BotAvatar bot={shown.bot} size={size} round={round} />;
}

/**
 * An agent on a person's grant that no bot says it is: the person's face, faded, in a dashed ring. The mark is the
 * ring and the fade; the words beside it say "(unbound)". Its accessible name is the row's, as for every face.
 */
export function UnboundFace({ person, size }: { person: string; size: number }) {
  const styles = useThemedStyles(sheet);
  const ring = Math.max(1, Math.round(size / 12));
  return (
    <View
      aria-hidden
      testID="agent-unbound-mark"
      style={[styles.ring, { width: size, height: size, borderRadius: size / 2, borderWidth: ring }]}
    >
      <PersonFace name={person} size={size - ring * 2} style={styles.faded} />
    </View>
  );
}

/** The name beside that face, redrawn with it: the bot's, or "@seyi (unbound)". */
export function useAgentShownName(name: string, bot?: string | null): string {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const shown = agentShown(name, bot);
  return shown.kind === "unbound" ? shown.name : shown.bot.name;
}

const sheet = (colors: Colors) =>
  StyleSheet.create({
    ring: { borderStyle: "dashed", borderColor: colors.chromeMuted, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    faded: { opacity: 0.6 },
  });
