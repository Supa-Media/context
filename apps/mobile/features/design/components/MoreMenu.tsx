import { useEffect, useRef, useState } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Menu } from "./Menu";
import { useMenuAnchor } from "./menuAnchor";
import { useColors } from "../theme";
import type { MenuItem } from "../../console/files/menu";
import type { Anchor } from "./popoverPlacement";

/** The ••• beside a row or at the top right of a page, holding what is not needed at a glance. */
export function MoreMenu<Id extends string>({ items, onSelect, onDismiss, openAtOnce = false, label = "More", touch = false, style, testID }: { items: MenuItem<Id>[]; onSelect: (id: Id) => void; /** Closed with nothing chosen. */ onDismiss?: () => void; /** Already open when it arrives: a choice that asks a question of its own. */ openAtOnce?: boolean; label?: string; touch?: boolean; style?: StyleProp<ViewStyle>; testID: string }) {
  const trigger = useMenuAnchor();
  // Under a finger only words that lead somewhere are blue.
  const ink = useColors().text;
  const [at, setAt] = useState<Anchor | null>(null);
  // The menu says it closed after a choice as well; only closing with none is a dismissal.
  const chose = useRef(false);
  useEffect(() => {
    if (openAtOnce) {
      // It came in place of the menu just pressed: the keyboard's place comes with it.
      if (Platform.OS === "web" && document.activeElement === document.body) (trigger.ref.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>("button, [role=button]")?.focus();
      trigger.measure(setAt);
    }
    // Only as it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View ref={trigger.ref} style={style}>
      <Button
        kind="icon"
        size={touch ? "lg" : "md"}
        label={label}
        expanded={at !== null}
        onPress={() => trigger.measure(setAt)}
        icon={({ size, color }) => <Icon name="more" size={size} color={touch ? ink : color} />}
        testID={testID}
      />
      {at === null ? null : (
        <Menu
          items={items}
          anchor={at}
          onSelect={(id: Id) => {
            chose.current = true;
            setAt(null);
            onSelect(id);
          }}
          onDismiss={() => {
            setAt(null);
            if (!chose.current) onDismiss?.();
            chose.current = false;
          }}
        />
      )}
    </View>
  );
}
