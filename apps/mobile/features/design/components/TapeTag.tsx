import { StyleSheet } from "react-native";
import { useThemedStyles, type Colors } from "../theme";
import { fonts, pointerType, space } from "../tokens";
import { SketchBox } from "./sketch/SketchBox";
import { Text } from "./Text";

/** One word on a strip of masking tape beside a name: the drawn mark for a tag (UI guide, section 2). */
export function TapeTag({ word, seed }: { word: string; /** What it is beside, so it keeps one drawing there. */ seed: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <SketchBox look="tape" color={styles.ink.color} seed={`tag:${seed}:${word}`} style={styles.box}>
      <Text style={styles.word} numberOfLines={1}>{word}</Text>
    </SketchBox>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ink: { color: colors.text },
    box: { flexShrink: 0, paddingHorizontal: space.x3, paddingVertical: 2 },
    word: { fontFamily: fonts.body, fontSize: pointerType.ui, lineHeight: 18, fontWeight: "500", color: colors.text2 },
  });
