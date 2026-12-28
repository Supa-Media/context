import { View, type ViewStyle } from "react-native";
import { useColors } from "../theme";
import { GLASS_FILL, type GlassProps } from "./glassStyle";

/**
 * The phone's glass, in a browser: what is under it shows through, blurred, inside a hairline. It is drawn behind what
 * it carries (its parent's other children), so a press goes to them.
 */
export function Glass({ radius, deep = false, shadow }: GlassProps) {
  const colors = useColors();
  const through = `saturate(1.8) blur(${deep ? 24 : 18}px)`;
  const edge = `inset 0 0 0 0.5px ${colors.lineStrong}`;
  return (
    <View
      aria-hidden
      pointerEvents="none"
      style={[
        GLASS_FILL,
        {
          borderRadius: radius,
          backgroundColor: colors.glass,
          boxShadow: shadow === undefined ? edge : `${edge}, ${shadow}`,
          backdropFilter: through,
          WebkitBackdropFilter: through,
        } as unknown as ViewStyle,
      ]}
    />
  );
}
