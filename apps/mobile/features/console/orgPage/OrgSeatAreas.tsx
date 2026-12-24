import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";
import { pointerType, radii, space } from "../../design/tokens";
import { ChartMetric, metricWords } from "../files/folderPage/areas/ChartMetric";
import { ObjectiveBar } from "../files/folderPage/areas/ObjectiveBar";
import { areaTitle, type Seat } from "../files/folderPage/areas/seat";
import { progressOf } from "../files/folderPage/areas/verdict";
import type { OrgAreas } from "./useOrgAreas";

/** What the areas in a box need to be drawn and pressed. */
export interface AreaTools {
  areas: OrgAreas;
  /** Opens an area's own page; absent where the page can open nothing. */
  onArea?: (folder: string) => void;
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
}

/**
 * An area under the position that holds it (Dev, 2026-12-24): its name and its metric, drawn as the Areas chart draws it
 * (`ChartMetric`), with any further metrics folded under a "2 more metrics" line. The Areas folder's own seat is the whole
 * workspace's: no name over its metric, and the objective's bar under it, as the Areas chart's top box has.
 */
export function SeatArea({ seat, tools, compact, first: top = false, last = false }: { seat: Seat; tools: AreaTools; compact: boolean; first?: boolean; last?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { areas, onArea } = tools;
  const whole = seat.folder === areas.root;
  const title = whole ? "The whole workspace" : areaTitle(seat.name);
  const [first, ...rest] = seat.metrics;
  const headline = first === undefined ? null : areas.headline(seat, first);
  const key = `metrics:${seat.folder}`;
  const open = rest.length > 0 && tools.isOpen(key);
  return (
    <View style={top ? undefined : styles.section} testID={`org-area-${seat.folder}`}>
      <Pressable
        onPress={onArea === undefined ? undefined : () => onArea(seat.folder)}
        disabled={onArea === undefined}
        role="link"
        accessibilityLabel={`${title}. ${headline === null ? "No metric yet" : metricWords(headline)}`}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.area, compact && styles.areaPhone, top && roundTop(compact), last && rest.length === 0 && roundBottom(compact), hovered && styles.hover]}
      >
        {whole ? null : (
          <Text variant="rowTitle" style={styles.name} numberOfLines={1}>
            {title}
          </Text>
        )}
        {headline === null ? (
          <Text variant="treeMeta" style={styles.quiet}>
            No metric yet
          </Text>
        ) : (
          <ChartMetric wholeName headline={headline} />
        )}
        {whole && headline !== null ? <ObjectiveBar headline={headline} target={first?.target ?? null} /> : null}
        {/* The bar's room while its number loads, so the chart under it does not move when the bar lands. */}
        {whole && headline?.status === "loading" && progressOf("0", first?.target ?? null, Date.now()) !== null ? <View style={styles.barRoom} /> : null}
      </Pressable>
      {rest.length === 0 ? null : (
        <Pressable
          onPress={() => tools.toggle(key)}
          role="button"
          aria-expanded={open}
          accessibilityLabel={`${open ? "Hide" : "Show"} ${rest.length} more ${rest.length === 1 ? "metric" : "metrics"} for ${title}`}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.more, compact && styles.morePhone, last && !open && roundBottom(compact), hovered && styles.hover]}
          testID={`org-area-more-${seat.folder}`}
        >
          <Text variant="treeMeta" style={styles.quiet}>
            {`${rest.length} more ${rest.length === 1 ? "metric" : "metrics"}`}
          </Text>
          <Icon name={open ? "chevronUp" : "chevronDown"} size={12} />
        </Pressable>
      )}
      {open ? (
        <View style={[styles.rest, compact && styles.restPhone]}>
          {rest.map((metric) => {
            const each = areas.headline(seat, metric);
            return each === null ? null : <ChartMetric wholeName key={metric.name} headline={each} small />;
          })}
        </View>
      ) : null}
    </View>
  );
}

/**
 * A box rounds its own first and last rows instead of clipping them, because a clip would cut the corners off a row's
 * keyboard focus ring. One less than the box's radius: the row sits inside its border.
 */
export const roundTop = (compact: boolean) => ({ borderTopLeftRadius: inner(compact), borderTopRightRadius: inner(compact) });
export const roundBottom = (compact: boolean) => ({ borderBottomLeftRadius: inner(compact), borderBottomRightRadius: inner(compact) });
const inner = (compact: boolean) => (compact ? radii.tile : radii.card) - 1;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { borderTopWidth: 1, borderTopColor: colors.line },
    area: { paddingVertical: space.x2, paddingHorizontal: space.x3, gap: space.x1 },
    areaPhone: { paddingVertical: space.x3, paddingHorizontal: space.x4 },
    hover: { backgroundColor: colors.surface3 },
    name: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    barRoom: { height: 4, marginTop: 2 },
    quiet: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    more: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, paddingVertical: space.x2, paddingHorizontal: space.x3 },
    morePhone: { minHeight: 44, paddingHorizontal: space.x4 },
    rest: { gap: space.x2, paddingHorizontal: space.x3, paddingBottom: space.x3, paddingTop: space.x1 },
    restPhone: { paddingHorizontal: space.x4 },
  });
