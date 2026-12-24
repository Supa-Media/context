/** The microphone beside a box: press to speak, press again to stop. Absent where this surface can't listen. */

import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { useColors } from "../../../design/theme";
import type { useComposerDictation } from "../../../tex/chat/useComposerDictation";

export type Dictation = ReturnType<typeof useComposerDictation>;

/** What the box says while it listens, or why it can't. */
export const heardLine = (dictation: Dictation): string | null => dictation.error ?? (dictation.live ? (dictation.interim === "" ? "Listening…" : dictation.interim) : null);

export function MicKey({ dictation, side, onPress, testID }: { dictation: Dictation; side: number; onPress: () => void; testID: string }) {
  const colors = useColors();
  if (!dictation.available) return null;
  const { live } = dictation;
  return (
    <Button
      kind="icon"
      size={side >= 44 ? "lg" : "sm"}
      label={live ? "Stop dictating" : "Dictate"}
      onPress={onPress}
      style={{ width: side, height: side, flexShrink: 0, alignSelf: "flex-end", ...(live ? { backgroundColor: colors.primaryFill } : {}) }}
      icon={({ color }) => <Icon name="mic" size={side >= 44 ? 20 : 16} color={live ? colors.primaryLabel : color} />}
      testID={testID}
    />
  );
}
