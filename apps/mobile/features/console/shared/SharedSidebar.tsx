import { useMemo, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { PressRow } from "../../design/components/Button";
import { HereMark } from "../../design/components/HereMark";
import { Icon } from "../../design/components/Icon";
import { TextField } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { PersonFace } from "../faces/PersonFace";
import { groupByPerson, itemTitle, matchesFilter, sharedItemKey, type SharedItem } from "./sharedInbox";

/**
 * Board A2's left column: @shared in the place the file tree stands, so the
 * page reads as one more place you can be, the way Drive's Shared with me
 * replaces My Drive's tree rather than opening over it (Dev2, 2026-10-14).
 *
 * Everything (the whole list), then the people who shared with you, each one
 * folding open on the notes they sent; a note opens in place (board A3). The
 * account button stays at the foot, exactly where the tree keeps it.
 */
export function SharedSidebar({
  items,
  selected,
  seenAt,
  onEverything,
  onOpen,
  foot,
}: {
  /** `undefined` while the list has not arrived. */
  items: readonly SharedItem[] | undefined;
  /** The open row's key (`sharedItemKey`), or `null` on the list. */
  selected: string | null;
  /** When the reader last opened @shared, for the bold new titles; `null` = never, `undefined` = loading. */
  seenAt: number | null | undefined;
  onEverything: () => void;
  /** A row was pressed: its key. */
  onOpen: (key: string) => void;
  /** The account button, the column's foot. */
  foot: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const [filtering, setFiltering] = useState(false);
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());

  const shown = useMemo(() => (items ?? []).filter((item) => matchesFilter(item, query)), [items, query]);
  const people = useMemo(() => groupByPerson(shown), [shown]);
  const isNew = (item: SharedItem) => seenAt !== undefined && (seenAt === null || item.createdAt > seenAt);

  const toggle = (sharedBy: string) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(sharedBy)) next.delete(sharedBy);
      else next.add(sharedBy);
      return next;
    });

  return (
    <View style={styles.column} testID="shared-sidebar">
      <View style={styles.head}>
        {filtering ? (
          <TextField
            label="Filter shared notes"
            labelHidden
            size="sm"
            containerStyle={styles.filter}
            value={query}
            onChangeText={setQuery}
            placeholder="Filter shared notes"
            autoFocus
            onKeyPress={(event) => {
              if (event.nativeEvent.key === "Escape") {
                setQuery("");
                setFiltering(false);
              }
            }}
            accessibilityLabel="Filter shared notes"
            testID="shared-filter"
          />
        ) : (
          <Text variant="eyebrow" style={styles.headLabel} numberOfLines={1}>
            Shared with me
          </Text>
        )}
        <PressRow
          accessibilityLabel={filtering ? "Close the filter" : "Filter shared notes"}
          onPress={() => {
            if (filtering) setQuery("");
            setFiltering(!filtering);
          }}
          radius={radii.md}
          style={styles.iconButton}
          hoverStyle={styles.iconButtonHover}
          testID="shared-filter-toggle"
        >
          <Icon name={filtering ? "close" : "search"} size={14} />
        </PressRow>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <PressRow
          // No count until the list is here: a list that is loading, or failed, is not an empty one.
          accessibilityLabel={items === undefined ? "Everything" : `Everything, ${items.length} notes`}
          selected={selected === null}
          onPress={onEverything}
          radius={radii.sm}
          style={styles.row}
          testID="shared-everything"
        >
          <View style={styles.glyph}>
            <Icon name="tray" size={14} />
          </View>
          <View style={styles.grow}>
            <Here on={selected === null} seed="everything">
              <Text variant="tree" numberOfLines={1} style={[styles.strong, selected === null && styles.picked]}>
                Everything
              </Text>
            </Here>
          </View>
          {items === undefined ? null : <Text variant="treeMeta">{items.length}</Text>}
        </PressRow>

        {people.length > 0 ? (
          <Text variant="eyebrow" style={styles.section}>
            People
          </Text>
        ) : null}

        {people.map((person) => {
          const open = !folded.has(person.sharedBy);
          return (
            <View key={person.sharedBy}>
              <PressRow
                accessibilityLabel={`${person.label}, ${person.items.length} shared`}
                ariaExpanded={open}
                onPress={() => toggle(person.sharedBy)}
                radius={radii.sm}
                style={styles.row}
                testID={`shared-person-${person.sharedBy}`}
              >
                <View style={styles.chevron}>
                  <Icon name={open ? "chevronDown" : "chevronRight"} size={10} />
                </View>
                <PersonFace name={person.handle === null ? null : `@${person.handle}`} size={16} />
                <Text variant="tree" numberOfLines={1} style={[styles.grow, styles.strong]}>
                  {person.label}
                </Text>
              </PressRow>
              {open
                ? person.items.map((item) => {
                    const key = sharedItemKey(item);
                    const here = selected === key;
                    return (
                      <PressRow
                        key={key}
                        accessibilityLabel={`${itemTitle(item)}${isNew(item) ? ", new" : ""}`}
                        selected={here}
                        onPress={() => onOpen(key)}
                        radius={radii.sm}
                        style={[styles.row, styles.noteRow]}
                                      testID={`shared-side-${key}`}
                      >
                        <Here on={here} seed={key}>
                          <Text
                            variant="tree"
                            numberOfLines={1}
                            style={[styles.noteName, (here || isNew(item)) && styles.noteNameNew]}
                            testID={isNew(item) ? `shared-side-new-${key}` : undefined}
                          >
                            {itemTitle(item)}
                          </Text>
                        </Here>
                      </PressRow>
                    );
                  })
                : null}
            </View>
          );
        })}
      </ScrollView>

      {foot}
    </View>
  );
}

/** The place you are: the highlighter behind its name, as in the file tree. */
function Here({ on, seed, children }: { on: boolean; seed: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  if (!on) return children;
  return (
    <HereMark seed={`shared:${seed}`} group="shared" style={styles.here} testID="shared-here">
      {children}
    </HereMark>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { flex: 1, minHeight: 0 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 28 + space.x2 * 2,
      paddingHorizontal: space.x2,
    },
    headLabel: { flex: 1, minWidth: 0, paddingLeft: space.x2 },
    filter: { flex: 1, minWidth: 0 },
    iconButton: {
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surface2,
    },
    iconButtonHover: { borderColor: colors.lineStrong },
    scroll: { flex: 1, minHeight: 0 },
    scrollContent: { paddingVertical: space.x1, paddingHorizontal: 6, gap: 1 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 5,
      paddingHorizontal: 8,
    },
    // The swipe reaches 5 past the name; the 4 before it keep it off the drawing beside it.
    here: { alignSelf: "flex-start", maxWidth: "100%", marginLeft: 4 },
    glyph: { width: 16, alignItems: "center", justifyContent: "center" },
    chevron: { width: 10, alignItems: "center", justifyContent: "center" },
    grow: { flex: 1, minWidth: 0 },
    strong: { color: colors.text },
    picked: { fontWeight: "600" },
    section: { paddingHorizontal: space.x2 + 2, paddingTop: space.x4, paddingBottom: space.x1 },
    /** Under the person's name, on the line their name starts on. */
    noteRow: { paddingLeft: 8 + 10 + 6 + 16 + 6 },
    noteName: { flexShrink: 1, minWidth: 0 },
    noteNameNew: { fontWeight: "600" },
  });
