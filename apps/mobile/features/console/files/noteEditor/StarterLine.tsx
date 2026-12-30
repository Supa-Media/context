import { View } from "react-native";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { useThemedStyles } from "../../../design/theme";
import { makeStyles } from "./styles";
import { STARTER_OFFER, STARTER_TRASH } from "./starterLine";

export interface StarterLineProps {
  /** The line's own words (`starterLineWords`). */
  words: string;
  /** Move the note to the trash, with the menu's own Undo. Absent for somebody who can't, who reads only `words`. */
  onTrash?: () => void;
  /** Another line of details follows it. */
  followed: boolean;
}

/**
 * The starter note's one plain line: what it is, that it can be changed, and
 * the way to be rid of it (Dev2, 2026-12-29: "do people know they can delete
 * them?"). The link asks nothing first, because the Undo line covers it.
 */
export function StarterLine({ words, onTrash, followed }: StarterLineProps) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.starterLine, followed && styles.starterLineFollowed]} testID="note-starter-line">
      <Text variant="meta" style={styles.starterLineText}>
        {onTrash === undefined ? words : `${words}${STARTER_OFFER}`}
      </Text>
      {onTrash === undefined ? null : (
        <TextLink label={STARTER_TRASH} accessibilityLabel="Move this note to trash" onPress={onTrash} style={styles.starterLineLink} testID="note-starter-trash" />
      )}
    </View>
  );
}
