import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Banner } from "../design/components/Banner";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useThemedStyles, type Colors } from "../design/theme";
import { SyncedBanner } from "../console/files/sheet/SyncedBanner";
import { FolderHead } from "../console/files/folderPage/Head";
import { SetupDone } from "../console/files/folderPage/areas/SetupStepsCard";

/**
 * The shared Banner in one dense page, for before/after review of the banner
 * look (UI/UX guide, section 3, row Banner). Invented copy only; nothing here
 * reads the control plane. `/e2e-fixture?screen=banner`.
 *
 * Sentence case throughout: no uppercase variant and no textTransform, so the
 * headings are words, not caps. Every banner takes `compact` from the window
 * width (under 600), so a phone capture shows the phone measure.
 */

const SERVICES = ["gateway", "router", "email", "mcp", "workers"] as const;

const ROWS = Array.from({ length: 14 }, (_, i) => ({
  day: `Dec ${i + 1}`,
  service: SERVICES[i % SERVICES.length] ?? "gateway",
  deploys: String((i * 3) % 5 + 1),
  failed: i % 4 === 2 ? "1" : "0",
  median: `${(i % 4) + 2} min`,
}));

const COLUMNS = ["Day", "Service", "Deploys", "Failed", "Median time"] as const;

export function BannerFixture() {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const compact = width < 600;
  const noop = () => {};
  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.content, { paddingHorizontal: compact ? 16 : 40 }]} testID="banner-fixture">
      <View style={styles.column}>
        <FolderHead title="Weekly deploys" pageTitle={!compact} large={compact} switcher={null}>
          <Text variant="meta" style={styles.description}>
            Kept in sync from the deploy log. Read-only here.
          </Text>
        </FolderHead>

        <SyncedBanner name="Deploy log" compact={compact} onOpenSource={noop} />

        <View style={styles.table} testID="banner-fixture-table">
          {compact ? (
            // On a phone a wide table becomes stacked, labelled rows (UI/UX guide, 5-phone-and-desktop).
            ROWS.map((row) => (
              <View key={row.day} style={styles.stackRow}>
                <Text variant="tree" style={[styles.cell, styles.stackTitle]}>
                  {`${row.day} · ${row.service}`}
                </Text>
                {(
                  [
                    ["Deploys", row.deploys],
                    ["Failed", row.failed],
                    ["Median time", row.median],
                  ] as const
                ).map(([label, value]) => (
                  <View key={label} style={styles.stackLine}>
                    <Text variant="rowSub" style={styles.stackLabel}>
                      {label}
                    </Text>
                    <Text variant="tree" style={styles.cell}>
                      {String(value)}
                    </Text>
                  </View>
                ))}
              </View>
            ))
          ) : (
            <>
              <View style={[styles.row, styles.headRow]}>
                {COLUMNS.map((column) => (
                  <Text key={column} variant="rowSub" style={[styles.cell, styles.headCell, cellWidth(column)]}>
                    {column}
                  </Text>
                ))}
              </View>
              {ROWS.map((row) => (
                <View key={row.day} style={styles.row}>
                  <Text variant="tree" style={[styles.cell, cellWidth("Day")]}>
                    {row.day}
                  </Text>
                  <Text variant="tree" style={[styles.cell, cellWidth("Service")]}>
                    {row.service}
                  </Text>
                  <Text variant="tree" style={[styles.cell, cellWidth("Deploys")]}>
                    {row.deploys}
                  </Text>
                  <Text variant="tree" style={[styles.cell, cellWidth("Failed")]}>
                    {row.failed}
                  </Text>
                  <Text variant="tree" style={[styles.cell, cellWidth("Median time")]}>
                    {row.median}
                  </Text>
                </View>
              ))}
            </>
          )}
        </View>

        <Text variant="rowSub" style={styles.group}>
          Other banners
        </Text>

        <View style={styles.stack}>
          <Banner
            status="ok"
            testID="banner-fixture-ok"
            title="Saved to your notes"
            icon={({ size, color }) => <Icon name="check" size={size} color={color} />}
            action={<TextLink label="Open note" onPress={noop} testID="banner-fixture-ok-action" />}
            compact={compact}
          >
            Weekly planning · 32 min · 4 people
          </Banner>
          <Banner
            status="blocked"
            testID="banner-fixture-blocked"
            title="Couldn't send this meeting"
            icon={({ size, color }) => <Icon name="close" size={size} color={color} />}
            action={<TextLink label="Try again" onPress={noop} testID="banner-fixture-blocked-action" />}
            compact={compact}
          >
            The connection dropped at 10:42 AM. Nothing was lost.
          </Banner>
          <Banner
            status="waiting"
            testID="banner-fixture-waiting"
            title="Waiting on the transcript"
            icon={({ size, color }) => <Icon name="clock" size={size} color={color} />}
            compact={compact}
          >
            It usually takes a minute.
          </Banner>
          <SetupDone words="Done." />
          <Banner
            testID="banner-fixture-plain"
            icon={({ size, color }) => <Icon name="folder" size={size} color={color} />}
            compact={compact}
          >
            Things you're done with stay searchable.
          </Banner>
        </View>
      </View>
    </ScrollView>
  );
}

const CELL_WIDTHS: Record<(typeof COLUMNS)[number], number | undefined> = {
  Day: 80,
  Service: undefined,
  Deploys: 90,
  Failed: 80,
  "Median time": 120,
};

const FLEX_CELL = { flex: 1, minWidth: 0 } as const;

const cellWidth = (column: (typeof COLUMNS)[number]) => {
  const width = CELL_WIDTHS[column];
  return width === undefined ? FLEX_CELL : { width };
};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.ground },
    content: { paddingVertical: 26, flexGrow: 1 },
    column: { width: "100%", maxWidth: 920, alignSelf: "center", gap: 12 },
    description: { color: colors.text2 },
    // The SyncedBanner already carries a 12 margin below it; 10 more makes the 22 the mock asks for.
    table: { marginTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 7,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    headRow: { paddingVertical: 6 },
    cell: { color: colors.text },
    headCell: { color: colors.muted, fontWeight: "600" },
    group: { color: colors.muted, fontWeight: "600", marginTop: 6 },
    stack: { gap: 12 },
    stackRow: { paddingVertical: 10, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    stackTitle: { fontWeight: "600" },
    stackLine: { flexDirection: "row", gap: 12 },
    stackLabel: { width: 96, color: colors.muted },
  });
