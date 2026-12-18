/**
 * A bot's face where a surface draws who did something (Seyi, 2026-12-03: "i need pictures and names"): the logo its
 * card names, else the Supa mark on a ground colour from its name, never the generic robot and never a letter tile
 * (Sayo, Dec 10: no letter tiles for faces; the shared face's fallback, `defaultFace.ts`). `useBotIdentity` says which bot a name is, drawn
 * again as the directory fills (`botIdentity.ts`, `useBotDirectory.ts`), so a face drawn before its logo was read turns
 * into it.
 */

import { useSyncExternalStore } from "react";
import { Image, StyleSheet, View } from "react-native";
import { useThemedStyles } from "../../design/theme";
import { defaultFace } from "./defaultFace";
import { botIdentityFor, botsVersion, subscribeBots, type BotIdentity } from "./botIdentity";

/** The bot a name is in this workspace, or undefined (a person, an app, or a workspace whose bots are not read yet). */
export function useBotIdentity(name: string | null | undefined): BotIdentity | undefined {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  return botIdentityFor(name);
}

export function BotAvatar({ bot, size }: { bot: BotIdentity; size: number; round?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  // Round like every face (the approved mock); `round` is kept for callers and no longer changes the shape.
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (bot.src !== null) return <Image source={{ uri: bot.src }} style={[styles.tile, box]} testID="bot-avatar-logo" aria-hidden />;
  const drawn = defaultFace(bot.name);
  return (
    <View style={[styles.tile, box, { backgroundColor: drawn.ground }]} testID="bot-avatar-drawn" aria-hidden>
      <Image source={{ uri: drawn.logo }} style={{ width: size, height: size }} />
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    tile: { overflow: "hidden", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  });
