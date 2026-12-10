import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../design/components/Icon";
import type { IconName } from "../../design/components/icons/names";
import { Menu } from "../../design/components/Menu";
import type { Anchor } from "../../design/components/popoverPlacement";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { HoldLayout, HoldPreview } from "./holdLayout";
import { liftTap } from "./liftTap";
import type { MenuActionId, MenuItem } from "./menu";

const GLYPH: Partial<Record<MenuActionId, IconName>> = {
  share: "share",
  moveTo: "folder",
  delete: "trash",
  restore: "undo",
  pin: "pin",
  unpin: "pin",
  rename: "pencil",
  duplicate: "copy",
  newNote: "plus",
  setIcon: "smile",
};

type HoldId = MenuActionId | "select" | "more";

/**
 * Press and hold on a phone row, as Apple Notes does it (the owner's board,
 * 2026-10-16): the row's preview sits at the top of a menu, and the menu opens
 * at the press point. Tapping the preview opens what it shows. What the menu
 * offers is `holdLayout`'s arrangement of the row menu's own items, so nothing
 * here decides a verb.
 *
 * The shared `Menu` (UI guide 3-components, Menu): the preview is its heading
 * on a phone, and the rest is its rows. "More" pushes the rest of the row menu
 * as a page in the caller's menu, so the menu stays where it opened.
 */
export function HoldMenu({
  preview,
  layout,
  anchor,
  onOpen,
  onSelectMany,
  onRun,
  onMore,
  onDismiss,
}: {
  preview: HoldPreview;
  layout: HoldLayout;
  /** Where the row was pressed. Absent where the caller does not know, and the menu then sits at the top. */
  anchor?: Anchor;
  onOpen: () => void;
  /** Start picking several, with this row picked. Absent where there is nothing to pick among. */
  onSelectMany?: () => void;
  onRun: (id: MenuActionId) => void;
  /** The rest of the row menu, as today's sheet. Absent when there is no rest. */
  onMore?: () => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  // The little tap a finger feels on iPhone as the row lifts (the owner, 2026-10-16).
  useEffect(liftTap, []);
  // "More" hands the menu to the caller, which swaps in the rest: that is not a dismissal.
  const moreChosen = useRef(false);

  const icon = (id: MenuActionId) => <Icon name={GLYPH[id] ?? "more"} size={18} color={colors.text} />;
  const top: MenuItem<HoldId>[] = layout.top.map((item) => ({
    id: item.id,
    label: item.label,
    danger: item.id === "delete",
    leading: icon(item.id),
  }));
  const main: MenuItem<HoldId>[] = layout.main.map((item, index) => ({
    id: item.id,
    label: item.label,
    danger: item.id === "delete",
    leading: icon(item.id),
    ...(index === 0 && top.length > 0 ? { separatorBefore: true } : {}),
  }));
  const items: MenuItem<HoldId>[] = [
    ...top,
    ...main,
    ...(onSelectMany === undefined ? [] : [{ id: "select" as const, label: "Select", leading: <Icon name="check" size={18} color={colors.text} />, separatorBefore: true }]),
    ...(onMore === undefined ? [] : [{ id: "more" as const, label: "More", leading: <Icon name="more" size={18} color={colors.text} />, separatorBefore: true }]),
  ];

  const header = (
    <Pressable
      onPress={() => {
        onDismiss();
        onOpen();
      }}
      accessibilityRole="button"
      accessibilityLabel={`Open ${preview.title}`}
      style={styles.preview}
      testID="hold-menu-preview"
    >
      <PreviewBody preview={preview} styles={styles} colors={colors} />
    </Pressable>
  );

  return (
    <Menu<HoldId>
      items={items}
      {...(anchor === undefined ? {} : { anchor })}
      sheet={{ items, header }}
      onSelect={(id) => {
        if (id === "more") {
          moreChosen.current = true;
          onMore?.();
        } else if (id === "select") onSelectMany?.();
        else onRun(id);
      }}
      onDismiss={() => {
        if (moreChosen.current) return;
        onDismiss();
      }}
    />
  );
}

type Styles = ReturnType<typeof makeStyles>;

function PreviewBody({ preview, styles, colors }: { preview: HoldPreview; styles: Styles; colors: Colors }) {
  if (preview.kind === "note") {
    return (
      <>
        <Text variant="noteTitle" numberOfLines={2} style={styles.title}>
          {preview.title}
        </Text>
        {preview.meta === null ? null : (
          <Text variant="rowSub" numberOfLines={1} style={styles.meta}>
            {preview.meta}
          </Text>
        )}
        {preview.text === null ? null : (
          <Text variant="body" numberOfLines={9} style={styles.text}>
            {preview.text}
          </Text>
        )}
      </>
    );
  }
  return (
    <>
      <View style={styles.folderHead}>
        <Icon name="folder" size={22} color={colors.accent} />
        <Text variant="noteTitle" numberOfLines={1} style={[styles.title, styles.folderTitle]}>
          {preview.title}
        </Text>
      </View>
      <Text variant="rowSub" numberOfLines={1} style={styles.meta}>
        {preview.meta}
      </Text>
      {preview.notes.map((note) => (
        <View key={note.path} style={styles.folderNote}>
          <Text variant="rowTitle" numberOfLines={1} style={styles.noteName}>
            {note.title}
          </Text>
          {note.text === null ? null : (
            <Text variant="rowSub" numberOfLines={1} style={styles.meta}>
              {note.text}
            </Text>
          )}
        </View>
      ))}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    preview: { padding: space.x3 },
    title: { color: colors.text },
    meta: { color: colors.muted, marginTop: 2 },
    text: { color: colors.text2, marginTop: space.x3, lineHeight: 22 },
    folderHead: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    folderTitle: { flexShrink: 1 },
    folderNote: {
      marginTop: space.x3,
      paddingTop: space.x3,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    noteName: { color: colors.text },
  });
