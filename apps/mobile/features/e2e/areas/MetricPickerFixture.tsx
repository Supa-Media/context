import { StyleSheet, useWindowDimensions, View } from "react-native";
import { MetricPicker, type MetricPickerProps } from "../../console/files/folderPage/areas/MetricPicker";
import { RebuiltPicker } from "../../console/files/folderPage/areas/rebuiltPicker";
import { useColors } from "../../design/theme";

/**
 * `screen=metric-picker[&rebuilt=1][&at=none]`: an area picking its metric, with a long name, a hidden value, one still
 * being worked out and a name used twice; `at=none` is a workspace with no metrics. Saving is refused, and nothing here
 * reaches a gateway.
 */
const METRICS: [name: string, line: string, shown: string, series: number[]][] = [
  ["Revenue", "Stripe · used by Finance", "$9.40", [3, 4, 4, 5, 6]],
  ["AI spend", "Cloudflare", "$4.10", [2, 2, 3, 3, 2]],
  ["Signups that came back within a week of joining", "Context's notes + Stripe · used by Growth and Product", "1,204", [9, 7, 8, 12, 15]],
  ["Payroll", "Ledger", "Hidden", []],
  ["Open pull requests", "GitHub", "…", []],
  ["Revenue", "Has the name of the metric above; rename it to pick it", "$2.00", [1, 2]],
];

export function MetricPickerFixture({ rebuilt = false, none = false }: { rebuilt?: boolean; none?: boolean }) {
  const colors = useColors();
  const Picker = rebuilt ? RebuiltPicker : MetricPicker;
  const nothing = () => {};
  const props: MetricPickerProps = {
    area: "Finance",
    face: { kind: "person", name: "Ada" },
    owner: "ada",
    aboutPath: "areas/finance/about.md",
    options: none ? [] : METRICS.map(([name, line, shown, series], index) => ({ path: `data/metrics/${index}.md`, name, line, shown, series, duplicate: index === METRICS.length - 1 })),
    known: true,
    current: none ? null : "data/metrics/0.md",
    target: "at least $5",
    sheet: useWindowDimensions().width < 700,
    onNewMetric: nothing,
    onConnect: nothing,
    onSave: async () => "Someone else changed this area. Try again.",
    onClose: nothing,
  };
  return (
    <View style={[styles.page, { backgroundColor: colors.ground }]} testID="metric-picker-fixture">
      <Picker {...props} />
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });
