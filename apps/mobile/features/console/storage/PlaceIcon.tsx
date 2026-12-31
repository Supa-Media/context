import { View } from "react-native";

import { Icon } from "../../design/components/Icon";
import { hoverName } from "../../design/hoverNames";

/**
 * Where a workspace lives, as a picture: a cloud, or a laptop for one on somebody's computer (Dev2, 2026-12-31: "could just be
 * cloud and computer icons"). `words` is `placeLine`'s, shown when the pointer rests on it; the row it sits in says
 * them to a screen reader.
 */
export function PlaceIcon({ local, words }: { local: boolean; words: string }) {
  return (
    <View {...hoverName(words)}>
      <Icon name={local ? "laptop" : "cloud"} size={16} />
    </View>
  );
}
