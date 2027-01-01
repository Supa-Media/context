import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useTurnedOn } from "../../../design/useEased";
import { pointerType, radii, space } from "../../../design/tokens";
import { BotAvatar, useBotIdentity } from "../../faces/BotAvatar";
import { PersonFace } from "../../faces/PersonFace";
import { ChartColumn, ChartRow, ChartSub } from "../../files/folderPage/ChartLines";
import { useFolds } from "../../files/folderPage/foldMemory";
import { positionName, type Position } from "../settings/projectAuthority";
import { roundBottom, roundTop, SeatArea, type AreaTools } from "./OrgSeatAreas";
import { handleWords } from "./orgPanelFacts";
import { holderOf, orgTrees, type OrgNode } from "./orgTree";
import { usePeopleNames } from "./peopleNames";
import type { OrgAreas } from "./useOrgAreas";

const FACE = 24;
/** Where a box's elbow meets it: the middle of its holder's face. */
const ELBOW = 1 + space.x3 + FACE / 2;
const ELBOW_PHONE = 1 + space.x4 + FACE / 2;

interface Ctx {
  compact: boolean;
  selected: string | null;
  onSeat?: (position: Position) => void;
  areas: AreaTools | null;
  isFolded: (id: string) => boolean;
  toggle: (id: string) => void;
}

/**
 * The org chart's drawing, in the Areas chart's look (Dev, 2026-12-24: "we need to adapt the org chart to look like
 * that"; UI guide sections 3, 4, 5 and 7): the top position is one box, a line runs down from it to a bus across one row
 * of columns, one for each direct report, and everyone under a column's head hangs from a spine. On a phone the same
 * tree stands up, every report on a spine under the position it reports to.
 *
 * A box is a position: the face of who holds it, its title, their name, and under a hairline each area it is responsible
 * for with that area's metric (`OrgSeatAreas.tsx`). A position nobody holds is a dashed box that says "Vacant". A box's
 * reports fold under a "4 reports" line; they start open (on a phone, only the top one does), and what a viewer folds is kept for them (`foldMemory.ts`).
 * Areas whose notes name no position on the chart are drawn after it, on their own.
 *
 * `onSeat` is the one hook for what pressing a position does; `selected` puts the highlighter behind its name.
 */
export function OrgChartTree({
  positions,
  compact,
  selected = null,
  onSeat,
  areas = null,
  onArea,
  workspaceId,
}: {
  positions: readonly Position[];
  compact: boolean;
  selected?: string | null;
  onSeat?: (position: Position) => void;
  /** The areas and their metrics; null while they are read, or where the page has none to read. */
  areas?: OrgAreas | null;
  onArea?: (folder: string) => void;
  /** Whose folds to keep; absent, they last while the page is open. */
  workspaceId?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [folds, toggle] = useFolds(workspaceId === undefined ? undefined : { workspaceId, folder: "organization", view: "org" });
  const pressed = (key: string) => folds.has(key);
  const trees = orgTrees(positions);
  // On a phone the whole company is one long column, so only the top position starts open; the key says which default it flips.
  const closed = (id: string) => compact && !trees.some((tree) => tree.position.id === id);
  const keyOf = (id: string) => (closed(id) ? `phone:${id}` : id);
  const tools: AreaTools | null = areas === null ? null : { areas, isOpen: pressed, toggle, ...(onArea === undefined ? {} : { onArea }) };
  const ctx: Ctx = { compact, selected, areas: tools, isFolded: (id) => pressed(keyOf(id)) !== closed(id), toggle: (id) => toggle(keyOf(id)), ...(onSeat === undefined ? {} : { onSeat }) };
  return (
    <View style={styles.trees} testID="org-chart">
      {trees.map((tree) => (
        <View key={tree.position.id} style={compact ? undefined : styles.tree} testID={`org-block-${tree.position.id}`}>
          <View style={compact ? undefined : styles.top}>
            <SeatBox node={tree} ctx={ctx} />
          </View>
          {compact ? (
            <Reports node={tree} ctx={ctx} />
          ) : tree.reports.length === 0 || ctx.isFolded(tree.position.id) ? null : (
            <ChartRow>
              {tree.reports.map((head, at) => (
                <ChartColumn key={head.position.id} at={at} of={tree.reports.length} testID={`org-column-${head.position.id}`}>
                  <SeatBox node={head} ctx={ctx} />
                  <Reports node={head} ctx={ctx} />
                </ChartColumn>
              ))}
            </ChartRow>
          )}
        </View>
      ))}
      {tools === null || tools.areas.unheld.length === 0 ? null : <Unheld tools={tools} compact={compact} />}
    </View>
  );
}

/** Everyone under a box while it is unfolded, each on the spine under it, and theirs under them in turn. */
function Reports({ node, ctx }: { node: OrgNode; ctx: Ctx }) {
  if (ctx.isFolded(node.position.id)) return null;
  return (
    <>
      {node.reports.map((report, at) => (
        <ChartSub key={report.position.id} last={at === node.reports.length - 1} elbow={ctx.compact ? ELBOW_PHONE : ELBOW}>
          <SeatBox node={report} ctx={ctx} />
          <Reports node={report} ctx={ctx} />
        </ChartSub>
      ))}
    </>
  );
}

function SeatBox({ node, ctx }: { node: OrgNode; ctx: Ctx }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const people = usePeopleNames();
  const [hovered, setHovered] = useState(false);
  const { position, reports } = node;
  const { compact, onSeat } = ctx;
  const { id } = position;
  const said = holderOf(position, people);
  const bot = useBotIdentity(position.kind === "human" ? null : said);
  const holder = said === null || position.kind === "human" ? said : (bot?.name ?? handleWords(said));
  const selected = ctx.selected === id;
  const justPicked = useTurnedOn(selected);
  const folded = ctx.isFolded(id);
  const title = (
    <Text variant="rowTitle" style={styles.title}>
      {positionName(position)}
    </Text>
  );
  const held = ctx.areas?.areas.heldBy.get(id) ?? [];
  return (
    <View style={[styles.box, holder === null && styles.vacant, hovered && styles.boxHover]}>
      <Pressable
        onPress={onSeat === undefined ? undefined : () => onSeat(position)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        disabled={onSeat === undefined}
        accessibilityRole="button"
        accessibilityLabel={`${positionName(position)}, ${holder === null ? "vacant" : `held by ${holder}`}`}
        aria-pressed={selected}
        style={[styles.seat, compact && styles.seatPhone, roundTop, held.length + reports.length === 0 && roundBottom]}
        testID={`org-seat-${id}`}
      >
        {holder === null ? (
          <View style={styles.ring} />
        ) : position.kind === "human" ? (
          <PersonFace name={holder} size={FACE} />
        ) : (
          <BotAvatar bot={{ name: holder, src: bot?.src ?? null }} size={FACE} />
        )}
        <View style={styles.words}>
          {/* The highlighter behind its name is the one thing that says a position is open. */}
          {selected ? (
            <SketchBox look="pick" color={colors.pickWash} seed={`org:${id}`} arrives={justPicked} style={styles.pick}>
              {title}
            </SketchBox>
          ) : (
            title
          )}
          {holder === null ? (
            <StatusWords tone="waiting" testID={`org-seat-${id}-vacant`}>
              Vacant
            </StatusWords>
          ) : (
            <Text variant="treeMeta" style={styles.holder} numberOfLines={1}>
              {holder}
            </Text>
          )}
        </View>
      </Pressable>
      {ctx.areas === null ? null : held.map((seat, at) => <SeatArea key={seat.folder} seat={seat} tools={ctx.areas!} compact={compact} last={reports.length === 0 && at === held.length - 1} />)}
      {reports.length === 0 ? null : (
        <Pressable
          onPress={() => ctx.toggle(id)}
          role="button"
          aria-expanded={!folded}
          accessibilityLabel={`${folded ? "Show" : "Hide"} who reports to ${positionName(position)}`}
          style={({ hovered: over }: { hovered?: boolean; pressed: boolean }) => [styles.fold, compact && styles.foldPhone, roundBottom, over && styles.foldHover]}
          testID={`org-fold-${id}`}
        >
          <Text variant="treeMeta" style={styles.count} numberOfLines={1}>
            {reports.length === 1 ? "1 report" : `${reports.length} reports`}
          </Text>
          <Icon name={folded ? "chevronDown" : "chevronUp"} size={12} />
        </Pressable>
      )}
    </View>
  );
}

/** The areas no position holds, so none goes missing: what to do about one is on its own page. */
function Unheld({ tools, compact }: { tools: AreaTools; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.unheld} testID="org-unheld">
      <Text variant="rowTitle" style={styles.unheldTitle} role="heading" aria-level={2}>
        Areas with no position on this chart
      </Text>
      <View style={compact ? styles.unheldPhone : styles.unheldRow}>
        {tools.areas.unheld.map((seat) => (
          <View key={seat.folder} style={[styles.box, styles.vacant, compact ? null : styles.unheldBox]}>
            <SeatArea seat={seat} tools={tools} compact={compact} first last />
          </View>
        ))}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    trees: { width: "100%", gap: space.x8 },
    tree: { width: "100%", alignItems: "center" },
    top: { width: 240 },
    box: { minWidth: 0, borderRadius: radii.popup, borderWidth: 1, borderColor: colors.lineStrong },
    boxHover: { borderColor: colors.controlLine },
    // Out by its own padding, so a picked title keeps its edge.
    pick: { alignSelf: "flex-start", marginLeft: -5, paddingHorizontal: 5 },
    vacant: { borderStyle: "dashed", borderColor: colors.lineStrong },
    seat: { flexDirection: "row", alignItems: "flex-start", gap: space.x2, padding: space.x3 },
    seatPhone: { padding: space.x4 },
    words: { flex: 1, minWidth: 0, gap: 2 },
    title: { fontSize: pointerType.ui, lineHeight: 20, fontWeight: "600", color: colors.text },
    holder: { fontSize: pointerType.meta, lineHeight: 16, color: colors.text2 },
    count: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    ring: { width: FACE, height: FACE, borderRadius: FACE / 2, borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong },
    fold: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.x2,
      borderTopWidth: 1,
      borderTopColor: colors.line,
      paddingVertical: space.x2,
      paddingHorizontal: space.x3,
    },
    foldPhone: { minHeight: 44, paddingHorizontal: space.x4 },
    foldHover: { backgroundColor: colors.surface3 },
    unheldTitle: { fontWeight: "600" },
    unheld: { gap: space.x3 },
    unheldRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: space.x4 },
    unheldPhone: { gap: space.x2 },
    unheldBox: { width: 232 },
  });
