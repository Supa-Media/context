import { useRef } from "react";
import { View } from "react-native";

import { Icon } from "../../design/components/Icon";
import { useHoverTitle } from "../../design/useHoverTitle";

/**
 * Where a workspace lives, as a picture: a cloud, or a laptop for one on a Mac (Dev2, 2026-12-31: "could just be
 * cloud and computer icons"). `words` is `placeLine`'s, shown when the pointer rests on it; the row it sits in says
 * them to a screen reader.
 */
export function PlaceIcon({ local, words }: { local: boolean; words: string }) {
  const ref = useRef<View>(null);
  useHoverTitle(ref, words);
  return (
    <View ref={ref} collapsable={false}>
      <Icon name={local ? "laptop" : "cloud"} size={16} />
    </View>
  );
}
