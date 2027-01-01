/**
 * The Search tab's Indexes view: is every workspace indexed, and why one is not.
 *
 * Replaced the stacked Tree index and Search by meaning tables (the owner,
 * 2026-10-08, approved from the mockup): a summary card, then one table with a
 * row per workspace, opening on the rows that need attention. The rows are
 * `./searchIndexes`; a row's detail is `./IndexRows`. The file tree's card and
 * column went on 2027-01-01 with the Convex copy they watched.
 */

import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Card, Text, TextField, space, useThemedStyles, type Colors } from "../design";
import { StatusIcon } from "../design/components/StatusWords";
import { EmptyNote, NoticeLine, Panel, Skeleton } from "./AdminKit";
import { IndexRows } from "./IndexRows";
import { ViewSwitch } from "../design/components/ViewSwitch";
import {
  countParts,
  healthCounts,
  healthTone,
  indexRows,
  matchesFind,
  needsAttention,
  type WorkspaceIndexes,
} from "./searchIndexes";

/** How many workspaces need attention, for the red count on the Indexes switch. Null while loading. */
export function useIndexesAttention(): number | null {
  const report = useQuery(api.functions.meaningAdmin.meaningIndexReport, {});
  return useMemo(() => (report === undefined ? null : indexRows(report.rows).filter(needsAttention).length), [report]);
}

export function IndexesView() {
  const styles = useThemedStyles(makeStyles);
  const report = useQuery(api.functions.meaningAdmin.meaningIndexReport, {});
  const [show, setShow] = useState<"attention" | "all">("attention");
  const [find, setFind] = useState("");
  const rows = useMemo(() => (report === undefined ? null : indexRows(report.rows)), [report]);

  if (rows === null) return <Loading />;

  const attention = rows.filter(needsAttention);
  const shown = (show === "attention" ? attention : rows).filter((row) => matchesFind(row, find));

  return (
    <View style={styles.view} testID="admin-indexes">
      <View style={styles.cards}>
        <SummaryCard rows={rows} />
      </View>

      {report?.truncated ? (
        <NoticeLine tone="warn">
          There are more workspaces than this view reads at once; the ones that need attention come first.
        </NoticeLine>
      ) : null}

      <View style={styles.filters}>
        <ViewSwitch
          options={[
            { value: "attention", label: "Needs attention", count: attention.length },
            { value: "all", label: "All", count: rows.length },
          ]}
          value={show}
          onChange={setShow}
          label="Show"
          wrap
          testID="admin-indexes-show"
        />
        <TextField
          label="Workspace"
          labelHidden
          value={find}
          onChangeText={setFind}
          placeholder="Find a workspace, e.g. @maya"
          autoCapitalize="none"
          autoCorrect={false}
          containerStyle={styles.find}
          testID="admin-indexes-find"
        />
        <Text variant="meta" style={styles.order}>
          Every note is indexed, in this order: T0 everything else, T1 Inbox, T2 Archive
        </Text>
      </View>

      <Panel flush testID="admin-indexes-table">
        {shown.length === 0 ? (
          <EmptyNote
            title={
              find.trim() !== ""
                ? "No workspace matches"
                : show === "attention"
                  ? "Nothing needs attention"
                  : "No workspace has an index yet"
            }
            body={
              find.trim() !== ""
                ? "Check the spelling, or clear the box."
                : show === "attention"
                  ? "Every workspace's index is ready. Pick All to see them."
                  : "The rollout reaches every workspace with storage, a batch every 15 minutes."
            }
          />
        ) : (
          <IndexRows rows={shown} />
        )}
      </Panel>

    </View>
  );
}

function SummaryCard({ rows }: { rows: readonly WorkspaceIndexes[] }) {
  const styles = useThemedStyles(makeStyles);
  const parts = countParts(healthCounts(rows));
  return (
    <Card style={styles.card} testID="admin-indexes-card-meaning">
      <Text variant="rowTitle" role="heading" aria-level={2}>
        Search by meaning
      </Text>
      <Text variant="meta">Finds notes on the same topic in different words.</Text>
      <View style={styles.counts}>
        {parts.length === 0 ? (
          <Text variant="rowSub">No workspaces yet</Text>
        ) : (
          parts.map((part) => (
            <View key={part.health} style={styles.count}>
              <StatusIcon tone={healthTone(part.health)} />
              <Text variant="rowSub" style={styles.num}>
                {part.text}
              </Text>
            </View>
          ))
        )}
      </View>
      <View style={styles.foot}>
        <Text variant="meta" style={styles.grow}>
          Keeps itself current after every change.
        </Text>
      </View>
    </Card>
  );
}

function Loading() {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.cards} aria-busy testID="admin-loading">
      <Card style={styles.card}>
        <Skeleton width={120} height={14} />
        <Skeleton width="100%" height={12} />
        <Skeleton width={160} height={14} />
      </Card>
    </View>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    view: { gap: space.x4 },
    cards: { flexDirection: "row", flexWrap: "wrap", gap: space.x3 },
    card: { flexGrow: 1, flexBasis: 260, gap: space.x2 },
    counts: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x3, rowGap: 4 },
    count: { flexDirection: "row", alignItems: "center", gap: 6 },
    foot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2, marginTop: "auto", paddingTop: space.x2 },
    grow: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
    filters: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x3 },
    find: { minWidth: 200, flexGrow: 1, maxWidth: 300 },
    order: { marginLeft: "auto" },
    num: { fontVariant: ["tabular-nums"] },
  });
