import { StyleSheet, View, type ViewStyle } from "react-native";
import { Path, Svg } from "react-native-svg";
import { useColors } from "../theme";
import { FILLED_ICONS, iconStrokes } from "./icons/strokes";
import { ICON_NAMES, type IconName } from "./icons/names";

/**
 * The icon set: one hand-drawn family, in the brush of the folders' icons
 * (Dev, 2026-12-24, SUPA-337). It replaces the ruled set drawn from rectangles,
 * which sat beside the drawn folders and settings rows as a second family.
 *
 * - **One colour.** An icon is the app's blue (`accent`) unless it sits on a
 *   filled button, or on something red. So `color` is for those, and is
 *   otherwise left out.
 * - **One box.** Every icon occupies exactly `size` by `size`, and nothing
 *   draws outside it, so a row of them lines up.
 * - **One stroke.** `strokeFor` gives the weight from the size: a little
 *   heavier at 16 and under, where a thin brush line breaks up.
 * - **Decorative, always.** `aria-hidden`, with no `label` prop: the control
 *   around it carries the name.
 * - **It says which icon it is, in the DOM** (`data-icon="chevronDown"`), so a
 *   test can tell one drawing from another.
 *
 * The names are in `icons/names.ts` and the drawings in `icons/strokes.ts`.
 */

export { ICON_NAMES, type IconName };

/** The brush's width for an icon of this size, in the drawing's own units (a box of 100). */
export function strokeFor(size: number): number {
  return size <= 16 ? 12 : 10.5;
}

/** The brush leaned on, in the same units. */
const BOLD = 12.5;

/**
 * `dataSet`, spread rather than written as a prop.
 *
 * react-native-web turns `dataSet={{ icon: "search" }}` into
 * `data-icon="search"` and React Native drops it as an unknown prop, which is
 * the behaviour wanted on both — but it is not in React Native's `ViewProps`,
 * so the type has to be widened somewhere. Widened here, in one named place,
 * the way `AppFrame` handles `inert` and `css.ts` handles gradients, rather
 * than with an `as any` at the call site.
 */
function iconData(name: IconName): Record<string, unknown> {
  return { dataSet: { icon: name } };
}

export function Icon({
  name,
  size = 20,
  color,
  bold = false,
  style,
}: {
  name: IconName;
  size?: number;
  /** Only on a filled button or something red; the app's blue otherwise. */
  color?: string;
  /** Pressed harder: the drawing of the tab you are on. */
  bold?: boolean;
  style?: ViewStyle;
}) {
  const colors = useColors();
  const ink = color ?? colors.accent;
  const width = bold ? BOLD : strokeFor(size);
  return (
    <View
      style={[styles.box, { width: size, height: size }, style]}
      {...iconData(name)}
      aria-hidden
      // Native's half of the same claim: `aria-hidden` is a web attribute and
      // is dropped on iOS and Android, where an unlabelled `View` inside a
      // labelled control is still walked by VoiceOver unless it is told not to.
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <Svg width={size} height={size} viewBox="0 0 100 100" fill="none">
        {iconStrokes(name).map(({ d, weight }, index) => (
          <Path
            key={index}
            d={d}
            stroke={ink}
            strokeWidth={width * weight}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill={FILLED_ICONS.has(name) ? ink : "none"}
          />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: "relative" },
});
