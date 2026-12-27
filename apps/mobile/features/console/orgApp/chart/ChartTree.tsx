import { Fragment, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { FocusRing } from "../../../design/components/FocusRing";
import { Icon } from "../../../design/components/Icon";
import { PickedName } from "../../../design/components/PickedName";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, leading, pointerType, radii, space, touchType } from "../../../design/tokens";
import { HolderFace } from "../HolderFace";
import { areaName, areasRunBy, inOrder, seatsHeldBy, type OrgArea, type OrgSeat } from "../model";
import { holderWords, useOrg } from "../orgUi";
import { ChartKey } from "./ChartKey";
import { AreaButton, MetricLine, ringed, waitSaid, WaitLine } from "./cardParts";
import { areaRows, projectRows } from "./cardRows";
import { forestOf, type Branch } from "./forest";
import { MoreLine, ProjectLine, projectsSaid, ProjectsLine } from "./projectParts";
import { INSET } from "./sizes";
import { StillCard, useStill } from "./still";
import { textWidth } from "./textWidth";

/** A level further in, and how many of those a narrow screen has room for. */
const IN = space.x5;
const DEEPEST = 5;
/** What a thumb-high strip's sides take over a small one's. */
const PADS = space.x3;
const NONE: ReadonlySet<string> = new Set();

/** The chart on a phone: the same positions, each under the one it reports to, read by scrolling down. */
export function ChartTree() {
  const ui = useOrg();
  const still = useStill(ui);
  const styles = useThemedStyles(makeStyles);
  const { model, team, everyone, folded, show } = ui;
  // Everybody is listed here: there is no width to save by folding anyone together.
  const forest = useMemo(() => forestOf({ model, team: team?.id ?? null, everyone, folded, rest: NONE, foldRest: false }), [model, team, everyone, folded]);
  const loose = everyone && show.areas ? inOrder(model.areas.filter((area) => area.seat === null), (area) => area.name) : [];
  const scroller = useRef<ScrollView>(null);
  const [placed, setPlaced] = useState(false);
  const wanted = ui.sight?.id ?? null;
  const draw = (branch: Branch, depth: number) =>
    branch.card.kind !== "seat" ? null : (
      <Fragment key={branch.card.id}>
        <View
          onLayout={({ nativeEvent }) => {
            // Back from a position's page: the list is where it was left.
            if (placed || wanted === null || branch.card.kind !== "seat" || branch.card.id !== wanted) return;
            setPlaced(true);
            scroller.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - layout.touchRow * 2), animated: false });
          }}
        >
          <TreeRow seat={branch.card.seat} team={branch.card.team} folded={branch.card.folded} depth={Math.min(depth, DEEPEST)} root={depth === 0} />
        </View>
        {branch.kids.map((kid) => draw(kid, depth + 1))}
      </Fragment>
    );
  return (
    <StillCard still={still} open={ui.open} naming={null}>
      <ScrollView ref={scroller} style={styles.page} contentContainerStyle={styles.list} testID="org-tree">
        {show.areas ? <View style={styles.key}><ChartKey touch /></View> : null}
        {forest.map((branch) => draw(branch, 0))}
        {loose.length === 0 ? null : (
          <View testID="org-loose">
            <Text style={[styles.title, styles.loose]}>Areas nobody runs</Text>
            <Areas areas={loose} left={space.x2} />
          </View>
        )}
      </ScrollView>
    </StillCard>
  );
}

function Areas({ areas, left }: { areas: readonly OrgArea[]; left: number }) {
  const { model, pills: look, reading, show, workspace } = useOrg();
  const styles = useThemedStyles(makeStyles);
  // Lines settled as the chart's are, so a number that comes later moves nothing: the same strips, at a thumb's size.
  const { width } = useWindowDimensions();
  const room = ((width - left - space.x2 * 3) * pointerType.ui) / touchType.ui - PADS;
  const rows = areaRows(areas, room + INSET * 2 + 2, { show, look, nameOf: (area) => areaName(model, area, workspace.name), reading, textWidth });
  return (
    <View style={[styles.mine, { paddingLeft: left }]}>
      {rows.map((row, i) =>
        row.kind === "areas" ? (
          <View key={`areas-${i}`} style={styles.line}>
            {row.pills.map(({ area, short }) => <AreaButton key={area.id} area={area} short={short} touch />)}
          </View>
        ) : row.kind === "metric" ? (
          <MetricLine key={row.metric.id} metric={row.metric} touch />
        ) : null,
      )}
    </View>
  );
}

function TreeRow({ seat, team, folded, depth, root }: { seat: OrgSeat; team: number; folded: boolean; depth: number; root: boolean }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const holder = holderWords(seat.holder);
  const areas = ui.show.areas ? areasRunBy(ui.model, seat.id) : [];
  const waits = ui.show.waiting && seat.holder !== null;
  const projects = seat.holder === null ? [] : projectRows(seat.holder, seatsHeldBy(ui.model, seat.holder.id)[0]?.id === seat.id, ui.show, ui.projects);
  const picked = ui.open?.kind === "seat" && ui.open.id === seat.id;
  const openIt = () => ui.openPanel({ kind: "seat", id: seat.id });
  const words = space.x2 + depth * IN + layout.accountAvatar + space.x3;
  return (
    <>
      <View style={[styles.row, { paddingLeft: space.x2 + depth * IN }]}>
        <Pressable
          role="button"
          aria-label={`${seat.title}, ${holder}${waits ? `, ${waitSaid(ui, seat.id, seat.holder!)}` : ""}${ui.show.projects && seat.holder !== null ? `, ${projectsSaid(ui, seat.id, seat.holder)}` : ""}`}
          aria-current={picked}
          onPress={openIt}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={({ pressed }) => [ringed, styles.open, pressed && styles.pressed]}
          testID={`org-seat-${seat.id}`}
        >
          <HolderFace holder={seat.holder} size={layout.accountAvatar} />
          <View style={styles.words}>
            <PickedName on={picked} seed={seat.title}>
              <Text numberOfLines={1} style={[styles.title, picked && styles.picked]}>{seat.title}</Text>
            </PickedName>
            {ui.show.holders ? <Text numberOfLines={1} style={styles.holder}>{holder}</Text> : null}
          </View>
          <FocusRing visible={focused} radius={radii.xs} inside />
        </Pressable>
        {team > 0 && !root ? (
          <Pressable role="button" aria-expanded={!folded} aria-label={`${folded ? "Show" : "Hide"} the ${team} under ${seat.title}`} onPress={() => ui.toggleFold(seat.id)} style={styles.fold} testID={`org-fold-${seat.id}`}>
            <Icon name={folded ? "chevronDown" : "chevronUp"} size={16} />
          </Pressable>
        ) : null}
      </View>
      {waits ? <View style={{ paddingLeft: words - space.x1 }}><WaitLine seat={seat.id} holder={seat.holder!} touch /></View> : null}
      {projects.length === 0 ? null : (
        <View style={{ paddingLeft: words - space.x1 }}>
          {projects.map((row) =>
            row.kind === "projects" ? <ProjectsLine key="projects" seat={seat.id} holder={row.holder} onPress={openIt} touch /> : row.kind === "project" ? <ProjectLine key={row.project.path} project={row.project} onPress={openIt} touch /> : row.kind === "more" ? <MoreLine key="more" count={row.count} onPress={openIt} touch /> : null,
          )}
        </View>
      )}
      {areas.length > 0 ? <Areas areas={areas} left={words} /> : null}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1 },
    list: { paddingHorizontal: space.x2, paddingBottom: space.x8 },
    key: { paddingHorizontal: space.x2, paddingVertical: space.x2 },
    row: { flexDirection: "row", alignItems: "center" },
    open: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: layout.phoneRow },
    pressed: { opacity: 0.6 },
    words: { flex: 1, minWidth: 0 },
    title: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4), fontWeight: "600", color: colors.text },
    picked: { color: colors.pickInk },
    holder: { fontSize: layout.phoneRowSub, lineHeight: leading(layout.phoneRowSub, 1.4), color: colors.muted },
    fold: { width: layout.minTouchTarget, height: layout.minTouchTarget, alignItems: "center", justifyContent: "center" },
    mine: { gap: space.x2, paddingRight: space.x2, paddingBottom: space.x2 },
    line: { flexDirection: "row", gap: space.x2 },
    loose: { paddingHorizontal: space.x2, paddingTop: space.x6, paddingBottom: space.x3, color: colors.muted },
  });
