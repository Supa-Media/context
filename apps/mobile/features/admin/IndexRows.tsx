/**
 * The Indexes view's table (`./IndexesView`): one row per workspace, a column
 * per index, and a row that opens to show the T0/T1/T2 split, what went wrong,
 * that workspace's Restart, and its file tree box (`./FileTreeDetail`). On a phone a row is the
 * workspace, three dots (file tree, fast, meaning) and the reason under it; a
 * tap opens the same detail.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button, Dot, Text, space, useThemedStyles, type Colors, type DotTone } from "../design";
import { useCompact } from "./AdminKit";
import { TableHead, TableRow, type Column } from "../design/components/Table";
import { FileTreeDetail } from "./FileTreeDetail";
import { whenLabel } from "./agent";
import { canRestartMeaning } from "./meaningIndexes";
import { INDEXES, healthTone, tierLabel, type IndexCell, type WorkspaceIndexes } from "./searchIndexes";
import { radii } from "../design/tokens/radii";

export type IndexActions = {
  busy: string | null;
  restart: (workspaceId: string) => void;
  /** Start the fast search copy again now, rather than on the sweep. */
  restartFast: (workspaceId: string) => void;
  /** Walk a sealed bucket again, for notes saved unsealed after its walk. */
  reseal: (workspaceId: string) => void;
};

const COLUMNS: readonly Column[] = [
  { label: "Workspace", flex: 1.1 },
  { label: "File tree", flex: 1.8 },
  { label: "Fast search", flex: 1.5 },
  { label: "Search by meaning", flex: 1.8 },
  { label: "Changed", flex: 0.8 },
  { label: "", width: 28, align: "right" },
];

const name = (row: WorkspaceIndexes) => (row.slug ? `@${row.slug}` : "a deleted workspace");

export function IndexRows({ rows, actions }: { rows: readonly WorkspaceIndexes[]; actions: IndexActions }) {
  const compact = useCompact();
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((was) => (was === id ? null : id));
  return (
    <View {...(compact ? {} : { role: "table" as const })}>
      {compact ? null : <TableHead columns={COLUMNS} />}
      {rows.map((row, index) => (
        <Row
          key={row.workspaceId}
          row={row}
          first={index === 0}
          open={open === row.workspaceId}
          onToggle={() => toggle(row.workspaceId)}
          actions={actions}
        />
      ))}
    </View>
  );
}

function Row({
  row,
  first,
  open,
  onToggle,
  actions,
}: {
  row: WorkspaceIndexes;
  first: boolean;
  open: boolean;
  onToggle: () => void;
  actions: IndexActions;
}) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompact();
  const now = Date.now();
  const id = row.slug ?? row.workspaceId;
  const spoken = `${name(row)}, ${open ? "hide" : "show"} details`;
  return (
    <View style={[!first && styles.ruled, open && styles.openRow]} testID={`admin-indexes-row-${id}`}>
      {compact ? (
        <Pressable
          onPress={onToggle}
          role="button"
          aria-expanded={open}
          aria-label={spoken}
          style={styles.compactHead}
          testID={`admin-indexes-open-${id}`}
        >
          <View style={styles.compactTop}>
            <Text variant="rowTitle" numberOfLines={1} style={styles.grow}>
              {name(row)}
            </Text>
            <View style={styles.dots} aria-label="File tree, fast search, search by meaning">
              <Dot tone={healthTone(row.files.health)} />
              <Dot tone={healthTone(row.fast.health)} />
              <Dot tone={healthTone(row.meaning.health)} />
            </View>
          </View>
          <Text variant="meta">{compactLine(row)}</Text>
        </Pressable>
      ) : (
        // The line between workspaces is the wrapper's, so an open one's detail sits under its row with none.
        <TableRow
          columns={COLUMNS}
          last
          onPress={onToggle}
          expanded={open}
          label={spoken}
          testID={`admin-indexes-open-${id}`}
          cells={[
            name(row),
            <CellView key="files" cell={row.files} />,
            <CellView key="fast" cell={row.fast} />,
            <CellView key="meaning" cell={row.meaning} />,
            row.changedAt === null ? "—" : whenLabel(row.changedAt, now),
            <Text key="open" variant="meta" aria-hidden>
              {open ? "▴" : "▾"}
            </Text>,
          ]}
        />
      )}
      {open ? <Detail row={row} actions={actions} /> : null}
    </View>
  );
}

function CellView({ cell }: { cell: IndexCell }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.cell}>
      <View style={styles.cellTop}>
        {cell.health === "none" ? null : <Dot tone={healthTone(cell.health)} />}
        <Text variant="rowSub" style={styles.strong} numberOfLines={1}>
          {cell.label}
        </Text>
        {cell.figure ? (
          <Text variant="meta" style={styles.num} numberOfLines={1}>
            {cell.figure}
          </Text>
        ) : null}
      </View>
      {cell.progress ? <Bar done={cell.progress.done} total={cell.progress.total} tone={healthTone(cell.health)} /> : null}
      {cell.problem ? (
        <Text variant="meta" style={styles.problem} numberOfLines={1}>
          {cell.problem}
        </Text>
      ) : null}
    </View>
  );
}

/** A phone row's one line: what is not ready, in words, or that all three are. */
function compactLine(row: WorkspaceIndexes): string {
  const parts = INDEXES.filter((index) => row[index.key].health === "stuck" || row[index.key].health === "working").map(
    (index) => {
      const cell = row[index.key];
      const short = { files: "Files", fast: "Fast", meaning: "Meaning" }[index.key];
      const said = `${short} ${cell.label.toLowerCase()}${cell.figure && cell.progress ? ` ${cell.figure}` : ""}`;
      return cell.problem ? `${said}: ${cell.problem}` : said;
    },
  );
  return parts.length === 0 ? "All ready" : parts.join(" · ");
}

function Detail({ row, actions }: { row: WorkspaceIndexes; actions: IndexActions }) {
  const styles = useThemedStyles(makeStyles);
  const id = row.slug ?? row.workspaceId;
  const meaning = row.meaningRow;
  const canRestart = meaning !== null && canRestartMeaning(meaning);
  const columns = [
    {
      key: "fast",
      action: row.fast.health === "working" || row.fast.health === "stuck" ? (
        <Button
          label={actions.busy === `fast:${row.workspaceId}` ? "Restarting…" : "Restart"}
          disabled={actions.busy !== null}
          onPress={() => actions.restartFast(row.workspaceId)}
          testID={`admin-fast-restart-${id}`}
        />
      ) : null,
      note: row.fast.health === "none" ? "No fast search for this workspace." : null,
    },
    {
      key: "meaning",
      action: canRestart ? (
        <Button
          label={actions.busy === `meaning:${row.workspaceId}` ? "Restarting…" : "Restart"}
          disabled={actions.busy !== null}
          onPress={() => actions.restart(row.workspaceId)}
          testID={`admin-meaning-restart-${id}`}
        />
      ) : null,
      note:
        meaning === null
          ? "No search by meaning for this workspace yet."
          : !meaning.enabled
            ? "The owner turned search by meaning off."
            : null,
    },
  ] as const;
  return (
    <View style={styles.detail} testID={`admin-indexes-detail-${id}`}>
      <FileTreeDetail row={row} actions={actions} />
      {columns.map((column) => {
        const cell = row[column.key];
        const label = INDEXES.find((index) => index.key === column.key)?.label ?? column.key;
        return (
          <View key={column.key} style={styles.dcol}>
            <View style={styles.dhead}>
              {cell.health === "none" ? null : <Dot tone={healthTone(cell.health)} />}
              <Text variant="rowTitle" style={styles.grow}>
                {label}
              </Text>
              {column.action}
            </View>
            {cell.tiers && cell.tiers.length > 0
              ? cell.tiers.map((tier) => (
                  <View key={tier.priority} style={styles.tier}>
                    <Text variant="meta" style={styles.tierName}>
                      {tierLabel(tier.priority)}
                    </Text>
                    <View style={styles.grow}>
                      <Bar done={tier.indexed} total={tier.indexed + tier.pending} tone={tier.pending > 0 ? "warn" : "ok"} wide />
                    </View>
                    <Text variant="meta" style={[styles.num, styles.tierCount]}>
                      {tier.indexed.toLocaleString("en-US")} / {(tier.indexed + tier.pending).toLocaleString("en-US")}
                    </Text>
                  </View>
                ))
              : cell.figure
                ? <Text variant="meta" style={styles.num}>{`${cell.label}, ${cell.figure} notes`}</Text>
                : null}
            {column.note ? <Text variant="meta">{column.note}</Text> : null}
            {cell.problem ? (
              <Text variant="meta" style={styles.problem}>
                {cell.problem}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function Bar({ done, total, tone, wide = false }: { done: number; total: number; tone: DotTone; wide?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const share = total <= 0 ? 0 : Math.min(1, Math.max(0, done / total));
  return (
    <View
      style={[styles.bar, wide && styles.barWide]}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
    >
      <View style={[styles.fill, styles[tone], { width: `${Math.round(share * 100)}%` }]} />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ruled: { borderTopWidth: 1, borderTopColor: colors.line },
    openRow: { backgroundColor: colors.surface2 },
    cell: { gap: 4, maxWidth: "100%" },
    cellTop: { flexDirection: "row", alignItems: "center", gap: 6 },
    strong: { fontWeight: "600", color: colors.text },
    compactHead: { paddingHorizontal: space.x4, paddingVertical: space.x3, gap: 4 },
    compactTop: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    dots: { flexDirection: "row", gap: 4 },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    problem: { color: colors.critText },
    detail: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: space.x3,
      paddingHorizontal: space.x4,
      paddingBottom: space.x4,
    },
    dcol: {
      flexGrow: 1,
      flexBasis: 240,
      gap: space.x2,
      padding: space.x3,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surface,
    },
    dhead: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 28 },
    tier: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    tierName: { width: 64 },
    tierCount: { minWidth: 92, textAlign: "right" },
    bar: { height: 5, width: 120, maxWidth: "100%", borderRadius: 3, backgroundColor: colors.line, overflow: "hidden" },
    barWide: { width: "100%" },
    fill: { height: "100%", borderRadius: 3 },
    ok: { backgroundColor: colors.ok },
    warn: { backgroundColor: colors.warn },
    crit: { backgroundColor: colors.crit },
    neutral: { backgroundColor: colors.muted },
    accent: { backgroundColor: colors.accent },
    num: { fontVariant: ["tabular-nums"] },
  });
