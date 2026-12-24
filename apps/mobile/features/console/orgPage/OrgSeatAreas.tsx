import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";
import { pointerType, space } from "../../design/tokens";
import { ChartMetric, metricWords } from "../files/folderPage/areas/ChartMetric";
import { ObjectiveBar } from "../files/folderPage/areas/ObjectiveBar";
import { areaTitle, type Seat } from "../files/folderPage/areas/seat";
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
export function SeatArea({ seat, tools, compact, line = true }: { seat: Seat; tools: AreaTools; compact: boolean; line?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { areas, onArea } = tools;
  const whole = seat.folder === areas.root;
  const title = whole ? "The whole workspace" : areaTitle(seat.name);
  const [first, ...rest] = seat.metrics;
  const headline = first === undefined ? null : areas.headline(seat, first);
  const key = `metrics:${seat.folder}`;
  const open = rest.length > 0 && tools.isOpen(key);
  return (
    <View style={line ? styles.section : undefined} testID={`org-area-${seat.folder}`}>
      <Pressable
        onPress={onArea === undefined ? undefined : () => onArea(seat.folder)}
        disabled={onArea === undefined}
        role="link"
        accessibilityLabel={`${title}. ${headline === null ? "No metric yet" : metricWords(headline)}`}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.area, compact && styles.areaPhone, hovered && styles.hover]}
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
          <ChartMetric nameLines={2} headline={headline} />
        )}
        {whole && headline !== null ? <ObjectiveBar headline={headline} target={first?.target ?? null} /> : null}
      </Pressable>
      {rest.length === 0 ? null : (
        <Pressable
          onPress={() => tools.toggle(key)}
          role="button"
          aria-expanded={open}
          accessibilityLabel={`${open ? "Hide" : "Show"} ${rest.length} more ${rest.length === 1 ? "metric" : "metrics"} for ${title}`}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.more, compact && styles.morePhone, hovered && styles.hover]}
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
            return each === null ? null : <ChartMetric nameLines={2} key={metric.name} headline={each} small />;
          })}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { borderTopWidth: 1, borderTopColor: colors.line },
    area: { paddingVertical: space.x2, paddingHorizontal: space.x3, gap: space.x1 },
    areaPhone: { paddingVertical: space.x3, paddingHorizontal: space.x4 },
    hover: { backgroundColor: colors.surface3 },
    name: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    quiet: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    more: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, paddingVertical: space.x2, paddingHorizontal: space.x3 },
    morePhone: { minHeight: 44, paddingHorizontal: space.x4 },
    rest: { gap: space.x2, paddingHorizontal: space.x3, paddingBottom: space.x3, paddingTop: space.x1 },
    restPhone: { paddingHorizontal: space.x4 },
  });
