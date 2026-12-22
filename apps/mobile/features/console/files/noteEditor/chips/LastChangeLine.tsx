import { Pressable } from "react-native";
import { Text } from "../../../../design/components/Text";
import { fonts, pointerType } from "../../../../design/tokens";
import { useColors } from "../../../../design/theme";

/**
 * "Claude changed this at 9:31", on the note's details line, when somebody
 * other than the reader's own hand changed it last (board 3, option A;
 * `activity/lastChange.ts`). A fact about the note, said once; pressing it
 * opens the activity list, where the rest is. A long name is cut, never the line.
 */
export function LastChangeLine({ text, onOpen, touch }: { text: string; onOpen?: () => void; touch: boolean }) {
  const colors = useColors();
  const line = (
    <Text
      numberOfLines={1}
      style={{ fontFamily: fonts.body, fontSize: touch ? 14 : pointerType.ui, lineHeight: touch ? 22 : 20, color: colors.muted, flexShrink: 1 }}
      testID="note-last-change"
    >
      {text}
    </Text>
  );
  if (onOpen === undefined) return line;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="link"
      accessibilityLabel={`${text}. See activity`}
      hitSlop={touch ? 11 : 4}
      style={{ flexShrink: 1, minWidth: 0 }}
    >
      {line}
    </Pressable>
  );
}
