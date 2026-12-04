/**
 * A bot's face where a surface draws who did something (Seyi, 2026-12-03: "i need pictures and names"): the logo its
 * card names, else its initial on a tile, never the generic robot. `useBotIdentity` says which bot a name is, drawn
 * again as the directory fills (`botIdentity.ts`, `useBotDirectory.ts`), so a face drawn before its logo was read turns
 * into it.
 */

import { useSyncExternalStore } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";
import { botIdentityFor, botInitial, botsVersion, subscribeBots, type BotIdentity } from "./botIdentity";

/** The bot a name is in this workspace, or undefined (a person, an app, or a workspace whose bots are not read yet). */
export function useBotIdentity(name: string | null | undefined): BotIdentity | undefined {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  return botIdentityFor(name);
}

export function BotAvatar({ bot, size, round = false }: { bot: BotIdentity; size: number; round?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const box = { width: size, height: size, borderRadius: round ? size / 2 : Math.min(7, Math.round(size / 4)) };
  if (bot.src !== null) return <Image source={{ uri: bot.src }} style={[styles.tile, box]} testID="bot-avatar-logo" aria-hidden />;
  return (
    <View style={[styles.tile, styles.plain, box]} testID="bot-avatar-initial" aria-hidden>
      <Text variant="badge" style={[styles.initial, { fontSize: Math.max(9, Math.round(size * 0.46)) }]}>
        {botInitial(bot.name)}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    tile: { overflow: "hidden", alignItems: "center", justifyContent: "center", flexShrink: 0 },
    plain: { backgroundColor: colors.chipFill, borderWidth: 1, borderColor: colors.line },
    initial: { color: colors.text2, fontWeight: "700" },
  });
