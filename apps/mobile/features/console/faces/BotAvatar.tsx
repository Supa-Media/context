/**
 * A bot's face where a surface draws who did something (Seyi, 2026-12-03: "i need pictures and names"): the logo its
 * card names, else its own character, a keyboard mark with eyes in one of twelve inks (Seyi, 2026-12-22;
 * `botCharacter.ts`), never the generic robot and never a letter tile. A character has no ground and is not cut round. `useBotIdentity` says which bot a name is, drawn
 * again as the directory fills (`botIdentity.ts`, `useBotDirectory.ts`). Until a logo its card names is here the face is
 * a plain circle, never a character that then turns into it.
 */

import { useSyncExternalStore } from "react";
import { Image, StyleSheet, View } from "react-native";
import { Ellipse, Path, Svg } from "react-native-svg";
import { useScheme, useThemedStyles, type Colors } from "../../design/theme";
import { EYE_WHITE, inkOf, isTex, PUPIL, shapeOf } from "./botCharacter";
import { botIdentityFor, botLookFor, botsVersion, botWaiting, subscribeBots, type BotIdentity } from "./botIdentity";
import { BreathingPicture } from "./BreathingPicture";
import { TexFace } from "./TexFace";
import { pupilAt, useWorkingLook } from "./workingEyes";

/** The bot a name is in this workspace, or undefined (a person, an app, or a workspace whose bots are not read yet). */
export function useBotIdentity(name: string | null | undefined): BotIdentity | undefined {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  return botIdentityFor(name);
}

/** `working`: the bot is at work on something now, so its eyes move (`workingEyes.ts`). */
export function BotAvatar({ bot, size, working = false }: { bot: BotIdentity; size: number; round?: boolean; working?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  // Round like every face (the approved mock); `round` is kept for callers and no longer changes the shape.
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (bot.src !== null && working) return <BreathingPicture src={bot.src} style={[styles.tile, box] as never} />;
  if (bot.src !== null) return <Image source={{ uri: bot.src }} style={[styles.tile, box]} testID="bot-avatar-logo" aria-hidden />;
  if (isTex(bot.name)) return <TexFace size={size} />;
  if (botWaiting(bot.name)) return <View style={[styles.tile, styles.waiting, box]} testID="bot-avatar-waiting" aria-hidden />;
  return <BotCharacter name={bot.name} size={size} working={working} />;
}

function BotCharacter({ name, size, working }: { name: string; size: number; working: boolean }) {
  const scheme = useScheme();
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const look = botLookFor(name);
  const { body, eyes } = shapeOf(look);
  const { turn, open } = useWorkingLook(working);
  return (
    <Svg width={size} height={size} viewBox="0 0 200 200" style={drawn.character} testID="bot-avatar-drawn" aria-hidden>
      <Path d={body} fill={inkOf(look, scheme)} fillRule="evenodd" />
      {eyes.map(([x, y, rx, ry]) => (
        <Ellipse key={`${x} ${y}`} cx={x} cy={y} rx={rx} ry={ry * open} fill={EYE_WHITE} />
      ))}
      {eyes.map((eye) => {
        const [x, y, , , , py, r] = eye;
        return <Ellipse key={`${x} ${y}`} cx={pupilAt(eye, turn)} cy={y + (py - y) * open} rx={r} ry={r * open} fill={PUPIL} />;
      })}
    </Svg>
  );
}

const drawn = StyleSheet.create({ character: { flexShrink: 0 } });

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    waiting: { backgroundColor: colors.surface3 },
    tile: { overflow: "hidden", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  });
