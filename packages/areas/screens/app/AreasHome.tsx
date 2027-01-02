/** Areas that are slipping get room for the story behind the number. The other areas take a line each. */
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  areasType, Button, layout, PageTitle, pointerType, PressRow, radii, space, Text, touchType, useThemedStyles, type Colors,
} from "@context/sdk/screens";
import { byStanding, homeWords } from "../../rules/standing.js";
import type { AppArea, AreasHomeProps, State } from "./contract";
import { AreaBar, AreaTape, AreaTitle, groupNames, inWords, useLanding, Weeks } from "./parts";

const TWO_COLUMNS = 10 * layout.phoneTopBar;
const THREE_COLUMNS = 3 * (layout.notePadX * 9);
const ROW_HEIGHT = 2 * space.x8;
const CARD_HEIGHT = 9 * space.x8 + space.x4;
const NO_WORDS = "Nobody has said why yet.";

export function AreasHome(page: AreasHomeProps) {
  const { areas, compact, last, dayOf, waiting, onAdd, onCheckIn, onFolder } = page;
  const styles = useThemedStyles(makeStyles);
  const landing = useLanding("home");
  const [width, setWidth] = useState(0);
  const columns = compact || width < TWO_COLUMNS ? 1 : width < THREE_COLUMNS ? 2 : 3;
  const groups = byStanding(areas);
  const { title, under } = homeWords({ slipping: groups.slipping.length, quiet: groups.quiet.length, fine: groups.fine.length });
  const checkIn = onCheckIn && waiting !== null ? (
    <Button label="Check in" kind={waiting ? "primary" : "quiet"} onPress={onCheckIn} size={compact ? "lg" : "md"}
      accessibilityLabel={waiting ? `Check in, ${waiting} waiting` : "Check in"} testID="areas-home-check-in" />
  ) : null;
  const add = onAdd ? (
    <Button label={compact ? "Add an area" : "Add"} accessibilityLabel="Add an area" onPress={onAdd}
      kind="quiet" size={compact ? "lg" : "md"} testID="areas-home-add" />
  ) : null;
  return (
    <View {...landing} style={styles.page} testID="areas-home" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {!compact ? (
        <AreaBar>
          <View style={[styles.grow, styles.barText]}>
            <Text style={styles.all}>All areas</Text>
            {last !== null ? <Text style={[styles.meta, styles.shrink]}>Last check-in {inWords(dayOf(last))}</Text> : null}
          </View>
          {add && <View>{add}</View>}
          {checkIn && <View>{checkIn}</View>}
        </AreaBar>
      ) : null}
      <ScrollView contentContainerStyle={compact ? styles.phone : styles.desktop}>
        {compact ? (
          <View style={styles.phoneHead}>
            <PageTitle compact style={styles.phoneTitle}>Areas</PageTitle>
            {checkIn}
          </View>
        ) : (
          <View style={styles.head}>
            <AreaTitle>{title}</AreaTitle>
            {under ? <Text style={styles.under}>{under}</Text> : null}
          </View>
        )}
        {(["slipping", "quiet", "fine"] as const).map((state) => groups[state].length ? (
          <Group key={state} page={page} areas={groups[state]} state={state} columns={columns} />
        ) : null)}
        {compact && add ? <View style={styles.add}>{add}</View> : null}
        <View style={styles.add}>
          <Button label="List and chart" kind="quiet" size={compact ? "lg" : "md"} onPress={onFolder} testID="areas-home-folder" />
        </View>
      </ScrollView>
    </View>
  );
}

function Group({ page, areas, state, columns }: {
  page: AreasHomeProps;
  areas: readonly AppArea[];
  state: State;
  columns: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const cards = state === "slipping";
  const name = state === "quiet" ? "with no check-in" : groupNames[state].toLowerCase();
  const rows = [];
  for (let i = 0; i < areas.length; i += columns) {
    rows.push(
      <View key={i} style={[styles.grid, !cards && styles.rowGap]}>
        {Array.from({ length: columns }, (_, offset) => {
          const area = areas[i + offset];
          if (!area) return <View key={offset} style={styles.grow} />;
          return cards
            ? <Slipping key={area.folder} page={page} area={area} />
            : <AreaRow key={area.folder} page={page} area={area} ruled={i + columns < areas.length || page.compact} />;
        })}
      </View>,
    );
  }
  return (
    <View testID={`areas-home-${state}`} style={cards || page.compact ? styles.group : styles.rows}>
      {page.compact || !cards ? (
        <Text role="heading" style={[styles.heading, page.compact && styles.touch]}>
          {page.compact ? `${areas.length} ${name}` : groupNames[state]}
        </Text>
      ) : null}
      <View style={cards && !page.compact && styles.cards}>{rows}</View>
    </View>
  );
}

type Item = { area: AppArea; page: AreasHomeProps };

function Slipping({ area, page }: Item) {
  const styles = useThemedStyles(makeStyles);
  const { draw, label, compact, onArea } = page;
  const { name, folder, number, standing: { since, said }, line } = area;
  const why = said ? `${label(said.by)} said ${said.words}` : NO_WORDS;
  const metric = number ? `${[number.value, number.aim].filter(Boolean).join(", ")}. ` : "";
  const spoken = `${name}. slipping${since ? ` since ${since}` : ""}. ${metric}${why}`;
  const open = () => onArea(folder);
  return (
    <View style={styles.grow}>
      <PressRow testID={`areas-card-${folder}`} accessibilityLabel={spoken} onPress={open}
        style={compact ? styles.phoneCard : styles.card} radius={compact ? radii.sm : radii.popup} hoverStyle={styles.hover}>
        <View style={styles.nameLine}>
          <draw.Ring seed={folder} state="slipping" part={area.part} size={compact ? space.x6 : space.x5} />
          <Text style={[styles.name, compact && styles.touch, styles.shrink]}>{name}</Text>
          {compact && number ? <Text style={[styles.meta, styles.touch, styles.shrink]}>{number.value}</Text> : null}
          {since ? <Text style={[styles.since, compact && styles.meta]}>Since {since}</Text> : null}
        </View>
        {!compact ? <AreaTape area={area} draw={draw} /> : null}
        <View style={!compact && styles.chart}>
          {line ? <draw.Line {...line} seed={folder} state="slipping" height={compact ? ROW_HEIGHT : 7 * space.x5} />
            : <Weeks area={area} draw={draw} compact={compact} />}
        </View>
        {said ? (
          <View style={styles.why}>
            <draw.Face who={said.by} size={compact ? touchType.h2 : space.x5} />
            <Text style={[styles.grow, styles.words, compact && styles.phoneWords]}>
              {!compact ? <Text style={styles.strong}>{label(said.by)} </Text> : null}
              {said.words}
            </Text>
          </View>
        ) : (
          <View style={!compact && styles.unexplained}>
            <Text style={[styles.meta, compact && styles.phoneWords]}>{NO_WORDS}</Text>
          </View>
        )}
      </PressRow>
      {!compact && !said && page.canSay(folder) ? (
        <View style={styles.say}>
          <Button testID={`areas-say-${folder}`} label="Say why" kind="quiet" size="sm"
            accessibilityLabel={`Say why ${name} is slipping`} onPress={open} />
        </View>
      ) : null}
    </View>
  );
}

function AreaRow({ area, page, ruled }: Item & { ruled: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { draw, dayOf, onArea, compact } = page;
  const { name, folder, standing: { state, quiet, heard }, number, line } = area;
  const fact = quiet || (number ? [number.value, number.aim].filter(Boolean).join(" · ")
    : heard?.standing === "Good" ? `Good, said ${inWords(dayOf(heard.at))}` : "Good");
  return (
    <PressRow testID={`areas-row-${folder}`} onPress={() => onArea(folder)} style={[styles.row, ruled && styles.rule]}
      accessibilityLabel={`${name}, ${groupNames[state].toLowerCase()}. ${fact}`} hoverStyle={styles.hover}>
      <draw.Ring seed={folder} state={state} part={area.part} size={compact ? space.x6 : space.x5} />
      <View style={styles.grow}>
        <Text style={compact ? styles.touch : styles.strong}>{name}</Text>
        {!compact && number && !quiet ? (
          <Text style={styles.meta}><Text style={styles.strong}>{number.value}</Text>{number.aim ? ` ${number.aim}` : null}</Text>
        ) : !number || quiet ? <Text style={styles.meta}>{fact}</Text> : null}
      </View>
      {line || area.weeks.length ? (
        <View style={styles.smallChart}>
          {line ? <draw.Line {...line} seed={folder} state={state} thin height={space.x5 * 2} /> : <Weeks area={area} draw={draw} thin />}
        </View>
      ) : null}
      {compact && number && !quiet ? <Text style={[styles.under, styles.shrink]}>{number.value}</Text> : null}
    </PressRow>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  page: { flex: 1, minWidth: 0, backgroundColor: colors.noteSheet },
  desktop: { padding: layout.notePadX },
  phone: { padding: space.x4, paddingBottom: ROW_HEIGHT * 2 },
  grow: { flex: 1, minWidth: 0 },
  shrink: { minWidth: 0, flexShrink: 1 },
  barText: { flexDirection: "row", gap: space.x3, alignItems: "center" },
  all: { fontSize: areasType.value, fontWeight: "600" },
  head: { gap: space.x1 },
  phoneHead: { flexDirection: "row", gap: space.x3, alignItems: "center", justifyContent: "space-between" },
  phoneTitle: { fontSize: touchType.body * 2, lineHeight: layout.minTouchTarget },
  under: { fontSize: pointerType.lede, color: colors.muted, lineHeight: space.x6 },
  heading: { fontSize: pointerType.ui, fontWeight: "600", marginBottom: space.x1 },
  group: { marginTop: space.x6 },
  rows: { marginTop: space.x8 },
  grid: { flexDirection: "row", gap: space.x4 },
  rowGap: { gap: space.x8 },
  cards: { gap: space.x4 },
  card: { flexGrow: 1, minHeight: CARD_HEIGHT, padding: space.x4, gap: space.x3, backgroundColor: colors.cardSurface,
    borderRadius: radii.popup, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  phoneCard: { paddingTop: space.x3, paddingBottom: space.x4, gap: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  nameLine: { flexDirection: "row", alignItems: "center", gap: space.x2 },
  name: { fontWeight: "600", fontSize: pointerType.lede, lineHeight: space.x6 },
  since: { fontSize: pointerType.meta, color: colors.muted, marginLeft: "auto" },
  chart: { flexGrow: 1, justifyContent: "center" },
  why: { flexDirection: "row", gap: space.x2, alignItems: "flex-start" },
  words: { fontSize: pointerType.ui, lineHeight: space.x5, color: colors.text2 },
  strong: { fontSize: pointerType.ui, fontWeight: "600", color: colors.text },
  meta: { fontSize: pointerType.ui, lineHeight: space.x5, color: colors.muted },
  phoneWords: { fontSize: pointerType.lede, lineHeight: touchType.h2 },
  touch: { fontSize: touchType.ui, lineHeight: space.x6 },
  unexplained: { minHeight: space.x7, justifyContent: "center", paddingRight: 3 * space.x8 },
  say: { position: "absolute", right: space.x4, bottom: space.x4 },
  row: { flex: 1, minWidth: 0, paddingVertical: space.x2, flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: ROW_HEIGHT },
  rule: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  smallChart: { width: 3 * space.x8, maxWidth: "35%" },
  hover: { backgroundColor: colors.rowSelected },
  add: { marginTop: space.x6, alignSelf: "flex-start" },
});
