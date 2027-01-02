import type { Ref } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Icon, type IconName } from "../../design/components/Icon";
import type { PaletteLookIn } from "../../design/components/PaletteSheet";
import { SideScroll } from "../../design/components/SideScroll";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { findPlaces, taggedLabel, type FolderHit, type LookIn, type TagHit } from "../home/searchPlaces";
import { SketchBox } from "../../design/components/sketch/SketchBox";
import { useFilterInView } from "./filtersInView";

/**
 * A phone's search, beyond notes (boards 03 and 04 of the phone Home
 * artboards, approved by the owner on 2026-09-30).
 *
 * Before anything is typed, "Look in" offers Notes, Folders and Tags: pick
 * one to narrow what comes back, pick it again to widen. Folders and Tags
 * then list every one, so the chip is also a way to browse. Once something
 * is typed the chips count where the matches are (All, Notes, Folders,
 * Tags), and the folders and tags that match come first, "since opening one
 * is often the fastest way in". A folder opens its page; a tag opens Home
 * filtered to it.
 *
 * Only ever drawn on a phone: the pointer palette is ⌘K, a navigator over
 * notes, and its rows are walked by the keyboard.
 */
export function lookInFor({
  notes,
  paths,
  folders,
  scope,
  rootLabel,
  onOpenFolder,
  onOpenTag,
  scopes = null,
}: {
  notes: readonly { path: string; tags: readonly string[] }[];
  /** Every note, where `notes` holds only those with a tag. */
  paths?: readonly string[];
  folders: readonly string[];
  /** The folder "Search in <folder>" narrowed to, or `null`. */
  scope: string | null;
  rootLabel: string;
  onOpenFolder: (path: string) => void;
  onOpenTag: (tag: string) => void;
  /** Where search looks, in the same row: the folder it is narrowed to, or the workspaces. */
  scopes?: PhoneScopes | null;
}): PaletteLookIn {
  return {
    render: ({ query, found, look, setLook }) => {
      const typed = query.trim() !== "";
      const chosen = look as LookIn;
      const hits = typed || chosen === "folders" || chosen === "tags"
        ? findPlaces({ query, notes, folders, scope, rootLabel, ...(paths === undefined ? {} : { paths }) })
        : { folders: [], tags: [] };
      const counts = { notes: found, folders: hits.folders.length, tags: hits.tags.length };
      const shownFolders = chosen === "all" || chosen === "folders" ? hits.folders : [];
      const shownTags = chosen === "all" || chosen === "tags" ? hits.tags : [];
      const showsNotes = chosen === "all" || chosen === "notes";
      return {
        chips: (
          <LookInChips
            value={chosen}
            query={query.trim()}
            counts={counts}
            onChange={(next) => setLook(next === chosen ? "all" : next)}
            scopes={scopes}
          />
        ),
        places: (
          <PlaceRows
            folders={chosen === "all" ? shownFolders.slice(0, 4) : shownFolders}
            tags={chosen === "all" ? shownTags.slice(0, 4) : shownTags}
            look={chosen}
            typed={typed}
            notesFollow={showsNotes && typed && found > 0}
            onOpenFolder={onOpenFolder}
            onOpenTag={onOpenTag}
          />
        ),
        notes: showsNotes,
      };
    },
  };
}

const CHIPS: readonly { look: Exclude<LookIn, "all">; label: string; icon: IconName }[] = [
  { look: "notes", label: "Notes", icon: "file" },
  { look: "folders", label: "Folders", icon: "folder" },
  { look: "tags", label: "Tags", icon: "tag" },
];

/** One place a phone's search can look: the folder it is narrowed to, a workspace, or everywhere. */
export interface PhoneScope {
  key: string;
  label: string;
  on: boolean;
  /** Absent on the folder search is already narrowed to, which is said rather than pressed. */
  onPress?: () => void;
  accessibilityLabel?: string;
  testID: string;
}

export interface PhoneScopes {
  choices: readonly PhoneScope[];
  /** Before the kinds: a folder is the first thing to know about a narrowed search. Workspaces come before Tags. */
  first: boolean;
  testID: string;
}

/** The narrowest phone that has room for three counted kinds, their icons and part of a workspace. */
const ROOM_FOR_ICONS = 375;

/**
 * Every filter on a phone's search in one row that scrolls sideways (SUPA-343,
 * fix 4). The scopes had a row of their own above this one, so two rows were cut
 * off at the edge over every result.
 *
 * The workspaces come before Tags: after it they all began past a phone's edge,
 * and nothing said they were there. The row rests at its start, so the kind in
 * force and its total show, and moves only for a workspace somebody picked
 * (`useFilterInView`). Under `ROOM_FOR_ICONS` the counted kinds go without
 * their icons, so the first workspace still shows at the edge.
 */
function LookInChips({
  value,
  query,
  counts,
  onChange,
  scopes,
}: {
  value: LookIn;
  query: string;
  counts: { notes: number; folders: number; tags: number };
  onChange: (look: LookIn) => void;
  scopes: PhoneScopes | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const typed = query !== "";
  // The first choice is every workspace, which nobody has to find: nothing is narrowed.
  const picked = (scopes === null || scopes.first ? undefined : scopes.choices.slice(1).find((choice) => choice.on))?.key ?? null;
  const inView = useFilterInView({ picked, query });
  const narrow = useWindowDimensions().width < ROOM_FOR_ICONS;
  const icons = !(narrow && typed && scopes?.first === false);
  const all = counts.notes + counts.folders + counts.tags;
  const chips = typed
    ? [{ look: "all" as const, label: "All", icon: null, count: all }, ...CHIPS.map((chip) => ({ ...chip, count: counts[chip.look] }))]
    : CHIPS.map((chip) => ({ ...chip, count: null }));
  const line = <View aria-hidden style={styles.between} />;
  const scopeChips =
    scopes === null ? null : (
      <View style={styles.scopes} testID={scopes.testID}>
        {scopes.first ? null : line}
        {scopes.choices.map(({ key, ...choice }) => (
          <Chip key={key} {...choice} ref={key === picked ? inView.filter : null} />
        ))}
        {line}
      </View>
    );
  const kind = (chip: (typeof chips)[number]) => (
    <Chip
      key={chip.look}
      label={chip.label}
      icon={icons ? chip.icon : null}
      count={chip.count}
      on={chip.look === value}
      onPress={() => onChange(chip.look)}
      accessibilityLabel={chip.count === null ? chip.label : `${chip.label}, ${chip.count}`}
      testID={`look-in-${chip.look}`}
    />
  );
  const tagsLast = scopes?.first === false;
  return (
    <View style={styles.lookIn} testID="search-look-in">
      {typed ? null : (
        <Text variant="eyebrow" style={styles.eyebrow}>
          Look in
        </Text>
      )}
      <SideScroll {...inView.row} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled" testID="search-filters">
        {scopes?.first ? scopeChips : null}
        {(tagsLast ? chips.slice(0, -1) : chips).map(kind)}
        {tagsLast ? scopeChips : null}
        {tagsLast ? chips.slice(-1).map(kind) : null}
      </SideScroll>
    </View>
  );
}

/** One filter: 44 tall to a thumb, with the highlighter drawn round its words when it is on. */
function Chip({
  label,
  icon = null,
  count = null,
  on,
  onPress,
  ref,
  accessibilityLabel,
  testID,
}: {
  label: string;
  icon?: IconName | null;
  count?: number | null;
  on: boolean;
  onPress?: () => void;
  ref?: Ref<View>;
  accessibilityLabel?: string;
  testID: string;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const drawn = (
    <SketchBox look={on ? "pick" : null} color={colors.pickWash} seed={testID} style={styles.chip}>
      {icon === null ? null : <Icon name={icon} size={15} color={on ? colors.pickInk : colors.accent} />}
      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>{label}</Text>
      {count === null ? null : <Text style={[styles.chipCount, on && styles.chipCountOn]}>{String(count)}</Text>}
    </SketchBox>
  );
  if (onPress === undefined) return <View accessibilityState={{ selected: on }} {...({ "aria-current": on } as object)} ref={ref} style={styles.target} testID={testID}>{drawn}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      aria-pressed={on}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      ref={ref}
      style={styles.target}
      testID={testID}
    >
      {drawn}
    </Pressable>
  );
}

function PlaceRows({
  folders,
  tags,
  look,
  typed,
  notesFollow,
  onOpenFolder,
  onOpenTag,
}: {
  folders: readonly FolderHit[];
  tags: readonly TagHit[];
  look: LookIn;
  typed: boolean;
  notesFollow: boolean;
  onOpenFolder: (path: string) => void;
  onOpenTag: (tag: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  if (folders.length === 0 && tags.length === 0) {
    if (look !== "folders" && look !== "tags") return null;
    return (
      <Text variant="rowSub" style={styles.none} testID="search-places-none">
        {look === "folders"
          ? typed ? "No folder is called that." : "No folders yet."
          : typed ? "No tag is called that." : "No notes are tagged yet. Tags come from a #word in a note, or its tags: line."}
      </Text>
    );
  }
  const heading = look === "folders" ? "Folders" : look === "tags" ? "Tags" : "Folders and tags";
  return (
    <View style={styles.places} testID="search-places">
      <Text variant="eyebrow" style={styles.eyebrow}>
        {heading}
      </Text>
      <View style={styles.card}>
        {folders.map((hit, index) => (
          <Pressable
            key={`folder:${hit.path}`}
            accessibilityRole="button"
            accessibilityLabel={`${hit.label}, folder in ${hit.where}, ${hit.counts}`}
            onPress={() => onOpenFolder(hit.path)}
            style={({ pressed }) => [styles.row, index > 0 && styles.rule, pressed && styles.pressed]}
            testID="search-folder"
          >
            <Icon name="folder" size={20} color={colors.muted} />
            <View style={styles.rowText}>
              <Marked text={hit.label} ranges={hit.ranges} />
              <Text variant="meta" numberOfLines={1}>
                {hit.where}
              </Text>
            </View>
            <Text variant="meta" numberOfLines={1}>
              {hit.counts}
            </Text>
          </Pressable>
        ))}
        {tags.map((hit, index) => (
          <Pressable
            key={`tag:${hit.tag}`}
            accessibilityRole="button"
            accessibilityLabel={`Tagged ${hit.tag}, ${taggedLabel(hit.count)}`}
            onPress={() => onOpenTag(hit.tag)}
            style={({ pressed }) => [styles.row, (folders.length > 0 || index > 0) && styles.rule, pressed && styles.pressed]}
            testID="search-tag"
          >
            <Icon name="tag" size={20} color={colors.muted} />
            <View style={styles.rowText}>
              <Text style={styles.rowLabel} numberOfLines={1}>
                {"Tagged "}
                <Marked text={hit.tag} ranges={hit.ranges} inline />
              </Text>
            </View>
            <Text variant="meta" numberOfLines={1}>
              {taggedLabel(hit.count)}
            </Text>
          </Pressable>
        ))}
      </View>
      {notesFollow ? (
        <Text variant="eyebrow" style={styles.eyebrow}>
          Notes
        </Text>
      ) : null}
    </View>
  );
}

/** A name with the letters typed drawn bold on a petrol tint (board 04; no yellow). */
function Marked({
  text,
  ranges,
  inline = false,
}: {
  text: string;
  ranges: readonly (readonly [number, number])[];
  inline?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const parts: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push({ text: text.slice(at, start), marked: false });
    parts.push({ text: text.slice(start, end), marked: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), marked: false });
  const runs = parts.map((part, index) =>
    part.marked ? (
      <Text key={index} style={styles.mark} testID="search-mark">
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );
  return inline ? (
    <>{runs}</>
  ) : (
    <Text style={styles.rowLabel} numberOfLines={1}>
      {runs}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lookIn: { gap: space.x2, paddingBottom: space.x2 },
    eyebrow: { paddingHorizontal: layout.readingMargin + space.x1 },
    chips: { alignItems: "center", gap: space.x1, paddingHorizontal: layout.readingMargin },
    scopes: { flexDirection: "row", alignItems: "center", gap: space.x1 },
    // Between what to look for and where to look, so two picks in one row read as two answers.
    between: { width: 1, height: 20, marginHorizontal: space.x1, backgroundColor: colors.line },
    target: { minHeight: layout.minTouchTarget, justifyContent: "center" },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x1 + 2,
      minHeight: 36,
      // Close enough that a workspace shows beside three counted kinds on a 390 phone.
      paddingHorizontal: space.x2,
    },
    // The place in force is swiped with the highlighter (the owner, 2026-12-22, `sketch/`).
    chipText: { fontFamily: fonts.body, fontSize: touchType.ui, color: colors.text2, fontWeight: "500" },
    chipCount: { fontFamily: fonts.body, fontSize: touchType.meta, color: colors.muted },
    chipTextOn: { color: colors.pickInk, fontWeight: "600" },
    chipCountOn: { color: colors.pickInk },
    places: { gap: space.x2, paddingBottom: space.x3 },
    none: { paddingHorizontal: layout.readingMargin + space.x1, paddingVertical: space.x3 },
    card: {
      marginHorizontal: layout.readingMargin,
      backgroundColor: colors.cardSurface,
      borderRadius: radii.sheet,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      minHeight: 52,
      paddingHorizontal: space.x4,
      paddingVertical: space.x2,
    },
    rule: { borderTopWidth: 1, borderTopColor: colors.line },
    pressed: { backgroundColor: colors.rowSelected },
    rowText: { flex: 1, gap: 1 },
    rowLabel: { fontFamily: fonts.body, fontSize: touchType.ui, color: colors.text },
    mark: { backgroundColor: colors.accentDim, fontWeight: "700", borderRadius: 3 },
  });
