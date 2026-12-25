import { Pressable, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Glass } from "../../design/components/Glass";
import { Icon, type IconName } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useColors, useTheme, useThemedStyles, type Colors, type Shadows } from "../../design/theme";
import type { SelectBar } from "./selectActions";

/**
 * The bottom bar while rows are picked on a phone's folder page (board 16):
 * Move, Tags, Pin and Archive, each with its word under it, and More for the
 * rest of what the tree's selection menu offers. Nothing is pressable with
 * nothing picked; a button these rows cannot take is dimmed in its place. Over
 * the phone's Notes it is the tab bar's own glass, in ink (`glass`).
 */
export function SelectActionsBar({ bar, glass = false }: { bar: SelectBar; glass?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { shadows } = useTheme();
  const ink = glass ? colors.text : colors.accent;
  const none = bar.count === 0;
  const { move, tags, pin, archive, more } = bar.actions;
  const keys: { id: string; label: string; icon: IconName; run: ((event: GestureResponderEvent) => void) | undefined }[] = [
    { id: "move", label: "Move", icon: "folder", run: move },
    { id: "tags", label: "Tags", icon: "tag", run: tags },
    { id: "pin", label: pin?.pinned ? "Unpin" : "Pin", icon: "pin", run: pin?.run },
    { id: "archive", label: "Archive", icon: "archive", run: archive },
    {
      id: "more",
      label: "More",
      icon: "more",
      run: (event) => more({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }),
    },
  ];
  return (
    <View style={[styles.bar, glass && styles.barGlass]} role="toolbar" aria-label={`Actions for ${bar.count} selected`} testID="select-actions">
      {glass ? <Glass radius={layout.phoneTabBar / 2} deep shadow={shadows.glassBar} /> : null}
      {keys.map((key) => {
        const off = none || key.run === undefined;
        return (
          <Pressable
            key={key.id}
            onPress={off ? undefined : key.run}
            disabled={off}
            accessibilityRole="button"
            accessibilityState={{ disabled: off }}
            accessibilityLabel={key.label}
            style={({ pressed }) => [styles.key, pressed && !off ? styles.pressed : null]}
            testID={`select-${key.id}`}
          >
            <Icon name={key.icon} size={22} color={off ? colors.muted : ink} />
            <Text style={[styles.label, { color: off ? colors.muted : ink }]}>{key.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      height: layout.bottomBarHeight,
      marginHorizontal: space.x1,
      borderRadius: radii.sheet,
      backgroundColor: colors.cardSurface,
      boxShadow: shadows.floating,
    },
    barGlass: { height: layout.phoneTabBar, marginHorizontal: 0, paddingHorizontal: space.x2, borderRadius: radii.pill, backgroundColor: "transparent", boxShadow: "none" },
    key: {
      flex: 1,
      alignSelf: "stretch",
      alignItems: "center",
      justifyContent: "center",
      gap: 2,
      minHeight: layout.minTouchTarget,
      borderRadius: radii.md,
    },
    pressed: { backgroundColor: colors.surface2 },
    label: { fontFamily: fonts.body, fontSize: touchType.meta, fontWeight: "500" },
  });
