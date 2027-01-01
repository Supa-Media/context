import { memo } from "react";
import { View } from "react-native";
import { Ellipse, Svg } from "react-native-svg";
import { useColors } from "../../../design/theme";
import { BotAvatar, useBotIdentity } from "../../faces/BotAvatar";
import { PersonFace } from "../../faces/PersonFace";
import type { OrgHolder } from "./model";

/** Whoever holds a position: the person's picture, the bot's, or a dashed ring where nobody does. The words beside it name them. */
export const HolderFace = memo(function HolderFace({ holder, size }: { holder: OrgHolder | null; size: number }) {
  const colors = useColors();
  const bot = useBotIdentity(holder?.kind === "bot" ? holder.id : null);
  if (holder === null)
    return (
      <Svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
        <Ellipse cx={50} cy={50} rx={45} ry={46} fill="none" stroke={colors.chromeMuted} strokeWidth={(100 / size) * 1.5} strokeDasharray="11 9" strokeLinecap="round" />
      </Svg>
    );
  return (
    <View aria-hidden style={{ width: size, height: size }}>
      {holder.kind === "bot" && bot !== undefined ? <BotAvatar bot={bot} size={size} /> : <PersonFace name={holder.name} size={size} />}
    </View>
  );
});
