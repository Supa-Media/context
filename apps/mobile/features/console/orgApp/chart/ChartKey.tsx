import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, leading, pointerType, space, touchType } from "../../../design/tokens";
import { useOrg } from "../orgUi";
import { STANDING_WORDS, type Standing } from "../readingWords";
import { StandingDrawing } from "../StandingMark";

const SHOWN: readonly [Standing, number][] = [["good", 1], ["off", 0.4], ["none", 0]];

/** The two ways to draw how an area stands, and what each drawing means. */
export function ChartKey({ meanings = true, touch = false }: { meanings?: boolean; touch?: boolean }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.key, touch && styles.wraps]} testID="org-key">
      <ViewSwitch
        options={[{ value: "rings", label: "Rings" }, { value: "color", label: "Color" }]}
        value={ui.pills}
        onChange={ui.setPills}
        label="Show how areas stand as"
        role="radiogroup"
        testID="org-pills"
        {...(touch ? { minOptionHeight: layout.minTouchTarget, labelSize: touchType.ui } : {})}
      />
      {meanings ? (
        <View style={[styles.key, styles.means, touch && styles.wraps]}>
          {SHOWN.map(([standing, part]) => (
            <View key={standing} style={styles.one}>
              <StandingDrawing standing={standing} part={part} seed={`key:${standing}`} size={18} look={ui.pills} />
              <Text style={[styles.words, touch && styles.touch]}>{STANDING_WORDS[standing]}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    key: { flexDirection: "row", alignItems: "center", gap: space.x4 },
    means: { gap: space.x3 + 2 },
    wraps: { flexWrap: "wrap", rowGap: 0 },
    one: { flexDirection: "row", alignItems: "center", gap: space.x1 + 1 },
    words: { fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.5), color: colors.muted },
    touch: { fontSize: layout.phoneRowSub, lineHeight: leading(touchType.ui, 1.5) },
  });
