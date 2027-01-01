/** The area list keeps the same groups and order as the home page, even during a search. */
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  Button, fonts, Icon, layout, PickedName, pointerType, PressRow, radii, space, Text, TextField, useHoverTitle, useThemedStyles, type Colors,
} from "@context/sdk/screens";
import { byStanding } from "../../rules/standing.js";
import type { AreasSideProps } from "./contract";
import { groupNames, SIDE_WIDTH } from "./parts";

export function AreasSide({ areas, open, draw, onHome, onArea, onAdd }: AreasSideProps) {
  const styles = useThemedStyles(makeStyles);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  // Escape puts the keyboard back on the button that opened the search.
  const find = useRef<View>(null);
  const back = useRef(false);
  useEffect(() => {
    if (searching || !back.current) return;
    back.current = false;
    (find.current as unknown as { firstElementChild?: { focus?: () => void } } | null)?.firstElementChild?.focus?.();
  }, [searching]);
  const query = search.trim().toLowerCase();
  const matching = areas.filter(({ name }) => name.toLowerCase().includes(query));
  const groups = byStanding(matching);
  return (
    <View testID="areas-side" style={styles.side}>
      <View style={styles.head}>
        <Text style={styles.title}>Areas</Text>
        {searching ? <TextField autoFocus label="Search areas" labelHidden placeholder="Search" size="sm" containerStyle={styles.grow}
          leading={<Icon name="search" size={space.x4} />} value={search} onChangeText={setSearch} onBlur={() => { if (!query) setSearching(false); }}
          blurOnSubmit={false} onSubmitEditing={() => {
            const first = query ? groups.slipping[0] ?? groups.quiet[0] ?? groups.fine[0] : undefined;
            if (!first) return;
            setSearch("");
            setSearching(false);
            onArea(first.folder);
          }}
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key !== "Escape") return;
            back.current = true;
            setSearch("");
            setSearching(false);
          }}
          testID="areas-side-search" /> : (
          <View ref={find} style={styles.find}>
            <Button label="Search areas" kind="icon" icon={(props) => <Icon name="search" {...props} />}
              onPress={() => setSearching(true)} testID="areas-side-find" />
          </View>
        )}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
        <PressRow accessibilityLabel={`All areas, ${areas.length}`} testID="areas-side-home" onPress={onHome}
          ariaCurrent={open === null} selected={open === null} style={styles.row} hoverStyle={styles.hover} selectedStyle={styles.hover}>
          <Icon name="bulletList" size={space.x5} />
          <View style={styles.grow}>
            <PickedName seed="all-areas" on={open === null}>
              <Text style={[styles.name, open === null && styles.selected]}>All areas</Text>
            </PickedName>
          </View>
          <Text variant="meta" style={styles.muted}>{areas.length}</Text>
        </PressRow>
        {(["slipping", "quiet", "fine"] as const).map((state) => groups[state].length ? (
          <View key={state} testID={`areas-side-group-${state}`}>
            <Text role="heading" style={styles.heading}>{groupNames[state]}</Text>
            {groups[state].map(({ name, folder, part }) => (
              <PressRow key={folder} style={styles.row} hoverStyle={styles.hover} selectedStyle={styles.hover} selected={open === folder}
                testID={`areas-side-${folder}`} ariaCurrent={open === folder} onPress={() => onArea(folder)}
                accessibilityLabel={`${name}, ${groupNames[state].toLowerCase()}`}>
                <draw.Ring seed={folder} state={state} part={part} size={space.x5} />
                <View style={styles.grow}>
                  <PickedName seed={folder} on={open === folder}>
                    <RowName name={name} on={open === folder} />
                  </PickedName>
                </View>
              </PressRow>
            ))}
          </View>
        ) : null)}
        {query && !matching.length ? <Text style={[styles.heading, styles.muted]}>No area has that name.</Text> : null}
        {onAdd ? (
          <PressRow testID="areas-side-add" onPress={onAdd} accessibilityLabel="Add an area"
            style={[styles.row, styles.add]} hoverStyle={styles.hover}>
            <Icon name="plus" size={space.x5} />
            <Text style={[styles.name, styles.muted]}>Add an area</Text>
          </PressRow>
        ) : null}
      </ScrollView>
    </View>
  );
}

/** One line, and the whole name on hover. */
function RowName({ name, on }: { name: string; on: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const box = useRef<View>(null);
  useHoverTitle(box, name);
  return <View ref={box}><Text numberOfLines={1} style={[styles.name, on && styles.selected]}>{name}</Text></View>;
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  side: { width: SIDE_WIDTH, backgroundColor: colors.chromeSurface, borderRightColor: colors.line, borderRightWidth: StyleSheet.hairlineWidth },
  head: { flexDirection: "row", gap: space.x4, paddingHorizontal: space.x4, alignItems: "center", minHeight: layout.phoneTopBar },
  find: { marginLeft: "auto" },
  title: { fontFamily: fonts.reading, fontSize: pointerType.h3, fontWeight: "600" },
  list: { padding: space.x2, paddingBottom: space.x6 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingHorizontal: space.x2, paddingVertical: space.x1, minHeight: space.x8 + space.x1, borderRadius: radii.sm },
  grow: { flex: 1, minWidth: 0 },
  heading: { paddingTop: space.x6, paddingHorizontal: space.x2, paddingBottom: space.x2, fontSize: pointerType.ui, fontWeight: "600", color: colors.chromeMuted },
  name: { fontSize: pointerType.ui, color: colors.text },
  muted: { color: colors.chromeMuted },
  selected: { color: colors.pickInk, fontWeight: "600" },
  hover: { backgroundColor: colors.rowSelected },
  add: { marginTop: space.x4 },
});
