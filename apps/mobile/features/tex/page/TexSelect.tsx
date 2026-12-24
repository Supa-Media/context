import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../design/components/Icon";
import { Menu } from "../../design/components/Menu";
import { TouchSlop } from "../../design/components/TouchSlop";
import type { Anchor } from "../../design/components/popoverPlacement";
import { useThemedStyles, type Colors } from "../../design/theme";
import { T } from "./TexPageParts";
import { radii } from "../../design/tokens/radii";

export interface SelectOption {
  key: string;
  label: string;
}

/** The menu draws an icon for an action id it knows, and a chat keyed `me` was given a person beside two bare rows. */
const OPTION = "option:";

/** Above and below the drawn 30, from inside its border, to the 44 a thumb wants. The drawing stays its size. */
const REACH = 9;

/**
 * The mock's `<select>`, two looks: `sel` (a setting's value) and
 * `pick` (the chat picker in the header, outlined and quiet).
 *
 * Its list is the kit's `Menu` (UI guide 3-components: never a custom
 * dropdown), which opens from the control, stays on the screen whichever side
 * the control is on, and has 44pt rows for a thumb. The list drawn here before
 * was lined up by its right edge only, so on a phone History's day menu, whose
 * control is at the left, opened past the edge of the screen.
 */
export function TexSelect({
  options,
  selected,
  onPick,
  label,
  look = "sel",
  testID,
}: {
  options: readonly SelectOption[];
  selected: string;
  onPick: (key: string) => void;
  /** What a screen reader says the control is for. */
  label: string;
  look?: "sel" | "pick";
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const at = useRef<View>(null);
  // Opened once measured, so the menu never starts somewhere else and jumps.
  const open = () => at.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  const current = options.find((o) => o.key === selected)?.label ?? selected;
  return (
    <View ref={at} collapsable={false} style={styles.wrap}>
      <Pressable
        role="button"
        accessibilityLabel={label}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onPress={open}
        hitSlop={{ top: REACH, bottom: REACH }}
        style={[styles.trigger, look === "pick" ? styles.pick : styles.sel]}
        testID={testID}
      >
        <T size={13} tone={look === "pick" ? "text2" : "text"} numberOfLines={1} line={1.35} style={{ flexShrink: 1 }}>
          {current}
        </T>
        <Icon name="chevronDown" size={11} />
        <TouchSlop y={REACH} />
      </Pressable>
      {anchor === null ? null : (
        <Menu<string>
          items={options.map((o) => ({ id: OPTION + o.key, label: o.label, checked: o.key === selected, testID: `${testID}-option-${o.key}` }))}
          anchor={anchor}
          title={label}
          onSelect={(id) => {
            const key = id.slice(OPTION.length);
            if (key !== selected) onPick(key);
          }}
          onDismiss={() => setAnchor(null)}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { position: "relative", alignSelf: "flex-start", flexShrink: 0 },
    trigger: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: radii.control, borderWidth: 1, paddingVertical: 5, paddingHorizontal: 10 },
    sel: { borderColor: colors.lineStrong },
    pick: { backgroundColor: "transparent", borderColor: colors.lineStrong, maxWidth: 108 },
  });
