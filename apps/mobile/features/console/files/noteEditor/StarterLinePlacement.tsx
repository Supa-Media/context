import { View } from "react-native";
import { StarterLine, type StarterLineProps } from "./StarterLine";

/** The starter line on native, over the editor where the details line goes (`chips/ChipsPlacement.tsx`). */
export function StarterLinePlacement({ host: _host, gutter, ...line }: StarterLineProps & { host: HTMLElement | null; gutter: number }) {
  return (
    <View style={{ paddingHorizontal: gutter, paddingTop: 8, paddingBottom: line.followed ? 0 : 16 }}>
      <StarterLine {...line} />
    </View>
  );
}
