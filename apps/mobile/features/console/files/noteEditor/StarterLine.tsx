import { View } from "react-native";
import { Text } from "../../../design/components/Text";
import { useThemedStyles } from "../../../design/theme";
import { makeStyles } from "./styles";
import { starterLineWords } from "./starterLine";

/** The starter note's one plain line. See `starterLine.ts`. */
export function StarterLine({ frontmatter, path, gutter }: { frontmatter: string; path: string | null; gutter: number }) {
  const styles = useThemedStyles(makeStyles);
  const words = starterLineWords(frontmatter, path);
  if (words === null) return null;
  return (
    <View style={[styles.starterLine, { paddingLeft: gutter, paddingRight: gutter }]} testID="note-starter-line">
      <Text variant="meta" style={styles.starterLineText}>
        {words}
      </Text>
    </View>
  );
}
