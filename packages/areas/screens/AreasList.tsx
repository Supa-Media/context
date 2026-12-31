/**
 * The Areas folder as a list: the open area on top, then each area under it, its sub-areas folded until its arrow is
 * pressed. A row says the area's name, who holds it with its one number, and how that number stands.
 */
import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { OwnerFace } from "@context/sdk/folder/parts";
import { Button, GroupHeading, Icon, ListGroup, ListRow, pointerType, ROW_FACE, RowFact, StatusWords, Text, useHoverTitle, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { AreaMetric, AreaNode, AreasPageProps } from "./contract";
import { countWords, holders, NoAreas, SeatArea, SeatMore, spokenArea } from "./SeatTools";

/** How far a sub-area sits in from the area over it. */
const INDENT = 24;
const INDENT_PHONE = 16;
/** The arrow's column, kept on a row with no sub-areas so every name lines up. */
const FOLD = 28;
const FOLD_PHONE = 32;

export interface AreasListProps extends AreasPageProps {
  /** The top row opens the side panel too, where the page draws one. Elsewhere it is this page, and only its ••• does anything. */
  rootPeeks: boolean;
}

export function AreasList(props: AreasListProps) {
  const { tree, compact } = props;
  return (
    <View testID="areas-list">
      {compact ? <PhoneTop page={props} /> : null}
      <ListGroup>{compact ? <Under node={tree} depth={0} page={props} /> : <Branch node={tree} depth={0} page={props} />}</ListGroup>
      {tree.areas.length > 0 ? null : <NoAreas {...props} />}
    </View>
  );
}

/** The open area on a phone: the list's heading, so it never reads as one of its own areas. */
function PhoneTop({ page }: { page: AreasListProps }) {
  const styles = useThemedStyles(makeStyles);
  const { seat } = page.tree;
  const metric = page.metricOf(seat);
  return (
    <SeatArea seat={seat} onMenu={page.onMenu} style={styles.top} testID="area-row-root">
      <View style={styles.grow}>
        <GroupHeading>{page.rootTitle}</GroupHeading>
        <Fact holder={holders(seat, page.label)} metric={metric} words={null} wrap />
        {metric === null || metric.status === null ? null : <StatusWords tone={metric.status.tone}>{metric.status.words}</StatusWords>}
      </View>
      <SeatMore seat={seat} title={page.rootTitle} compact onMenu={page.onMenu} testID="area-more-root" />
    </SeatArea>
  );
}

function Branch({ node, depth, page }: { node: AreaNode; depth: number; page: AreasListProps }) {
  const open = page.isOpen(node.seat.folder);
  return (
    <>
      <AreaRow node={node} depth={depth} open={open} page={page} />
      {open ? <Under node={node} depth={depth} page={page} /> : null}
    </>
  );
}

const Under = ({ node, depth, page }: { node: AreaNode; depth: number; page: AreasListProps }) =>
  node.areas.map((sub) => <Branch key={sub.seat.folder} node={sub} depth={depth + 1} page={page} />);

function AreaRow({ node, depth, open, page }: { node: AreaNode; depth: number; open: boolean; page: AreasListProps }) {
  const styles = useThemedStyles(makeStyles);
  const { compact, onArea, onMenu } = page;
  const { seat } = node;
  const root = depth === 0;
  const title = root ? page.rootTitle : page.nameOf(seat);
  const metric = page.metricOf(seat);
  const words = root && metric === null && node.areas.length > 0 ? countWords(node.areas.length, "area") : null;
  // An area with no number to judge says so where a status stands; the top row counts its areas instead.
  const missing = metric === null ? (root ? null : "No metric yet") : metric.value === null ? "No readings yet" : null;
  const status = metric?.status ?? (missing === null ? null : { tone: "quiet" as const, words: missing });
  const says = status === null ? null : <StatusWords tone={status.tone}>{status.words}</StatusWords>;
  const holder = holders(seat, page.label);
  const under = Math.max(0, compact ? depth - 1 : depth) * (compact ? INDENT_PHONE : INDENT);
  return (
    <SeatArea seat={seat} onMenu={onMenu} style={[styles.row, { paddingLeft: under }]}>
      <Fold node={node} title={title} open={open} page={page} />
      <View style={styles.grow}>
        <ListRow
          title={title}
          role="link"
          picked={page.selected === seat.folder}
          face={<OwnerFace face={page.faceOf(seat.owner)} size={ROW_FACE} />}
          stacked={compact}
          sub={
            !compact ? (
              <Fact holder={holder} metric={metric} words={words} />
            ) : (
              // A phone has no room beside the number, so how it stands and who holds it go under it.
              <View style={styles.stack}>
                {metric === null ? null : <Fact holder="" metric={metric} words={null} wrap />}
                <View style={styles.under}>
                  {/* Two facts in words are one line of text; one with a mark stands beside the holder, or under them. */}
                  <RowFact wrap>{status?.tone === "quiet" ? `${holder} · ${status.words}` : holder}</RowFact>
                  {status?.tone === "quiet" ? null : says}
                </View>
              </View>
            )
          }
          {...(compact || says === null ? {} : { side: says })}
          button={<SeatMore seat={seat} title={title} compact={compact} onMenu={onMenu} testID={root ? "area-more-root" : `area-more-${seat.folder}`} />}
          {...(root && !page.rootPeeks ? {} : { onPress: () => onArea(seat.folder) })}
          label={spokenArea(page, seat, title, words ?? metric?.spoken ?? "No metric yet")}
          testID={root ? "area-row-root" : `area-row-${seat.folder}`}
        />
      </View>
    </SeatArea>
  );
}

/** "Ada · Weekly deploys 412, aim 300+", the number in ink. */
function Fact({ holder, metric, words, wrap = false }: { holder: string; metric: AreaMetric | null; words: string | null; wrap?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  useHoverTitle(ref, metric === null ? null : metric.tip);
  const said = words ?? (metric === null ? "" : metric.label);
  return (
    <View ref={ref} style={styles.fact}>
      <RowFact wrap={wrap} testID="area-metric">
        {[holder, said].filter((each) => each !== "").join(" · ")}
        {metric === null || metric.value === null ? null : <Text style={[styles.value, metric.quiet && styles.quiet]} testID="area-row-value">{` ${metric.value}`}</Text>}
        {metric === null || metric.goal === "" ? null : `, ${metric.goal}`}
      </RowFact>
    </View>
  );
}

function Fold({ node, title, open, page }: { node: AreaNode; title: string; open: boolean; page: AreasListProps }) {
  const styles = useThemedStyles(makeStyles);
  const { folder } = node.seat;
  if (node.areas.length === 0) return <View style={[styles.fold, page.compact && styles.foldPhone]} />;
  return (
    <View style={[styles.fold, page.compact && styles.foldPhone]}>
      <Button
        kind="icon"
        // A finger's size on a phone, reaching out over the page's edge and never over the face.
        size={page.compact ? "lg" : "sm"}
        expanded={open}
        label={`${open ? "Hide" : "Show"} areas in ${title}`}
        icon={({ color }) => <Icon name={open ? "chevronDown" : "chevronRight"} size={12} color={color} />}
        onPress={() => page.toggle(folder)}
        testID={`area-toggle-${folder}`}
      />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", paddingRight: 12 },
    grow: { flex: 1, minWidth: 0 },
    // The row's own words start 12 in from its edge; the arrow stands in that room.
    fold: { width: FOLD, alignItems: "center", flexShrink: 0 },
    foldPhone: { width: FOLD_PHONE, alignItems: "flex-end" },
    fact: { minWidth: 0 },
    stack: { gap: 3, minWidth: 0 },
    under: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 8, minWidth: 0 },
    value: { fontSize: pointerType.meta, lineHeight: 17, color: colors.text, fontWeight: "500" },
    quiet: { color: colors.muted, fontWeight: "400" },
    top: { flexDirection: "row", alignItems: "flex-start", paddingTop: 4, paddingBottom: 12, paddingRight: 12 },
  });
