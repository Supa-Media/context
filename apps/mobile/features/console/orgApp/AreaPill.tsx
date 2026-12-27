import { memo } from "react";
import { StyleSheet } from "react-native";
import { PickedName } from "../../design/components/PickedName";
import { Text } from "../../design/components/Text";
import { layout, pointerType, radii, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { Tape, toneOf } from "./chart/Tape";
import { RING, TAPE_TALL } from "./chart/sizes";
import type { OrgMetric } from "./model";
import { hasNumber, numberWords, shortName, standingOf, type Reading } from "./readingWords";
import { StandingMark } from "./StandingMark";

export interface AreaPillProps {
  name: string;
  /** Its main metric; an area that has none shows its name alone. */
  metric: OrgMetric | undefined;
  reading: Reading;
  /** Its number against the target, after the name. */
  numbers: boolean;
  look: "rings" | "color";
  /** False where there is no room for what the number is called. */
  short?: boolean;
  /** As tall as a thumb needs. */
  touch?: boolean;
  /** Open in the side panel: its name is highlighted, as every pick is. */
  picked?: boolean;
  /** Something is held over it that can be dropped here. */
  drop?: boolean;
  /** Under the pointer. */
  lit?: boolean;
}

/** An area on its strip of masking tape: how it stands, its name, and its main number. Drawn only; whatever holds it is what is pressed. */
export const AreaPill = memo(function AreaPill({ name, metric, reading, numbers, look, short = true, touch = false, picked = false, drop = false, lit = false }: AreaPillProps) {
  const styles = useThemedStyles(makeStyles);
  const standing = metric === undefined ? "none" : standingOf(reading);
  const said = numbers && metric !== undefined && hasNumber(reading);
  const [now, goal] = said ? numberWords(reading, metric) : ["", ""];
  const size = touch ? styles.touchWords : styles.words;
  return (
    <Tape tone={drop ? "drop" : toneOf(standing, look)} strong={drop || lit} seed={`area:${name}`} style={[styles.pill, look === "color" && styles.plain, touch && styles.touch]}>
      {look === "rings" ? <StandingMark reading={reading} metric={metric} size={RING} look="rings" /> : null}
      <PickedName on={picked} seed={name}>
        <Text numberOfLines={1} style={[size, styles.name, standing === "none" && styles.quiet, picked && styles.picked]}>{name}</Text>
      </PickedName>
      {said ? (
        <>
          <Text style={[size, styles.said]}>·</Text>
          <Text numberOfLines={1} style={[size, styles.said, look === "color" && styles.inked]}>
            <Text style={[size, styles.now]}>{now}</Text>
            {goal}
            {short ? ` ${shortName(metric)}` : ""}
          </Text>
        </>
      ) : null}
    </Tape>
  );
});

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pill: { flexDirection: "row", alignItems: "center", gap: space.x1 + 1, height: TAPE_TALL, maxWidth: "100%", paddingLeft: space.x1 + 1, paddingRight: space.x2, borderRadius: radii.xs },
    plain: { paddingLeft: space.x2 },
    touch: { height: layout.minTouchTarget, paddingLeft: space.x2 + 2, paddingRight: space.x3 },
    words: { fontSize: pointerType.ui, lineHeight: TAPE_TALL },
    touchWords: { fontSize: touchType.ui, lineHeight: TAPE_TALL },
    name: { flexShrink: 1, minWidth: 0, fontWeight: "500", color: colors.text },
    quiet: { color: colors.muted },
    picked: { color: colors.pickInk, fontWeight: "600" },
    said: { flexShrink: 0, color: colors.muted, fontVariant: ["tabular-nums"] },
    inked: { color: colors.text2 },
    now: { fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
  });
