import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { FileBrowser } from "../files/browser";
import { useChatHomeTitles, withChatHomeTitles } from "../files/chatHomeTitles";
import { relabelled } from "../files/linkedTitle";
import { macOutOfReach } from "../storage/macHost";
import { buildTreeRows, type TreeRow } from "../files/tree";
import { foldersToReveal, treeRowTap } from "../files/phoneTree";
import { SwitcherMenu } from "../SwitcherMenu";

/**
 * The files, one swipe right of Notes or of an open note: search, the whole tree, and the workspace at the foot. The
 * tree is the sidebar's own rows (`buildTreeRows`), so a folder opened here is open there.
 */
export function PhoneFiles({
  files,
  open,
  onSearch,
  onOpened,
  switcherProps,
}: {
  files: FileBrowser;
  /** Whether it is on screen; it stays drawn while it is not. */
  open: boolean;
  onSearch: () => void;
  /** A note was chosen. */
  onOpened: () => void;
  switcherProps: ComponentProps<typeof SwitcherMenu>;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  // Counted by the last walk of the workspace, and only an owner is told; nothing is said otherwise.
  const noteCount = switcherProps.data.storage?.noteCount;
  const { listings, expanded, selectedPath, titleEdit } = files;

  // Open the branch the note on screen is in, once each time the drawer is opened.
  const revealed = useRef(false);
  useEffect(() => {
    if (!open) revealed.current = false;
    if (!open || revealed.current) return;
    revealed.current = true;
    for (const folder of foldersToReveal(files.selectedPath, files.expanded)) files.toggleFolder(folder);
  }, [open, files]);

  const titles = useChatHomeTitles();
  const unread = macOutOfReach(files);
  const rows = useMemo(() => withChatHomeTitles(relabelled(buildTreeRows({ listings, expanded, selectedPath, unread }), titleEdit), titles), [listings, expanded, selectedPath, unread, titleEdit, titles]);
  const press = (row: TreeRow) => {
    const tap = treeRowTap(row);
    if (tap === "toggle") files.toggleFolder(row.path);
    if (tap === "open" && files.select(row.path) !== false) onOpened();
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top + space.x2 }]} accessibilityLabel="Files">
      <Pressable onPress={onSearch} accessibilityRole="button" accessibilityLabel="Search" style={({ pressed }) => [styles.search, pressed && styles.pressed]} testID="phone-files-search">
        <Icon name="search" size={16} color={colors.muted} />
        <Text style={styles.searchWords}>Search</Text>
      </Pressable>
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={rows}
        keyExtractor={(row) => row.key}
        role="tree"
        aria-label="Folders and notes"
        initialNumToRender={24}
        renderItem={({ item }) => <FileRow row={item} onPress={press} />}
      />
      <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, space.x3) }]}>
        <SwitcherMenu {...switcherProps} trigger="phone" phoneNamed phoneFoot={noteCount === undefined ? "" : `${noteCount.toLocaleString("en-US")} ${noteCount === 1 ? "note" : "notes"}`} />
      </View>
    </View>
  );
}

function FileRow({ row, onPress }: { row: TreeRow; onPress: (row: TreeRow) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const indent = { paddingLeft: space.x4 + row.depth * space.x4 };
  if (row.kind === "loading" || row.kind === "empty") return <Text style={[styles.quiet, indent]}>{row.label}</Text>;
  const folder = row.kind === "folder";
  return (
    <Pressable
      role="treeitem"
      aria-expanded={folder ? row.expanded : undefined}
      aria-selected={row.selected}
      accessibilityLabel={folder ? `${row.label}, folder` : row.label}
      onPress={() => onPress(row)}
      style={({ pressed }) => [styles.row, indent, (row.selected || pressed) && styles.pressed]}
      testID={`phone-file-${row.path}`}
    >
      <View style={styles.chevron}>{folder ? <Icon name={row.expanded ? "chevronDown" : "chevronRight"} size={16} color={colors.muted} /> : null}</View>
      <Text numberOfLines={1} style={[styles.name, row.selected && styles.here]}>
        {row.label}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1 },
    search: { flexDirection: "row", alignItems: "center", gap: space.x2, height: layout.minTouchTarget, marginHorizontal: space.x4, paddingHorizontal: space.x3, borderRadius: radii.control, backgroundColor: colors.chipFill },
    searchWords: { fontFamily: fonts.body, fontSize: touchType.ui, color: colors.muted },
    pressed: { backgroundColor: colors.chipFill },
    list: { flex: 1, marginTop: space.x2 },
    listContent: { paddingHorizontal: space.x1, paddingBottom: space.x6 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: layout.minTouchTarget, paddingRight: space.x3, borderRadius: radii.control },
    chevron: { width: 16 },
    name: { flex: 1, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 22, color: colors.text },
    here: { fontWeight: "600" },
    quiet: { minHeight: layout.minTouchTarget, paddingVertical: space.x3, fontFamily: fonts.body, fontSize: touchType.ui, color: colors.muted },
    foot: { paddingTop: space.x2, paddingHorizontal: space.x3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  });
