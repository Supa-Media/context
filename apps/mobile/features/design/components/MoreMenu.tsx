import { useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Menu } from "./Menu";
import { useMenuAnchor } from "./menuAnchor";
import type { MenuItem } from "../../console/files/menu";
import type { Anchor } from "./popoverPlacement";

/** The ••• beside a row or at the top right of a page, holding what is not needed at a glance. */
export function MoreMenu({ items, onSelect, label = "More", touch = false, style, testID }: { items: MenuItem<string>[]; onSelect: (id: string) => void; label?: string; touch?: boolean; style?: StyleProp<ViewStyle>; testID: string }) {
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  return (
    <View ref={trigger.ref} style={style}>
      <Button
        kind="icon"
        size={touch ? "lg" : "md"}
        label={label}
        expanded={at !== null}
        onPress={() => trigger.measure(setAt)}
        icon={({ size }) => <Icon name="more" size={size} />}
        testID={testID}
      />
      {at === null ? null : (
        <Menu
          items={items}
          anchor={at}
          onSelect={(id: string) => {
            setAt(null);
            onSelect(id);
          }}
          onDismiss={() => setAt(null)}
        />
      )}
    </View>
  );
}
