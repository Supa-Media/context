import { useEffect, useState } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { ChoiceGroup, TextField } from "../../../design/components/Input";
import { EmptyState } from "../../../design/components/EmptyState";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { layout, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { areaOwners, orderedPositions, positionName, type Chart, type Position } from "./projectAuthority";

const views = [
  { label: "Reporting lines", value: "org" },
  { label: "Responsibilities", value: "areas" },
] as const;

export function OrganizationChart({
  chart,
  version = 0,
  transferArea,
  editPosition,
  editablePositions,
  renderInbox,
  onFocusedDetail,
}: {
  chart: Chart;
  version?: number;
  transferArea?: (area: string, destination: string) => void;
  editPosition?: (id: string) => void;
  renderInbox?: (position: Position) => React.ReactNode;
  editablePositions?: ReadonlySet<string>;
  onFocusedDetail?: (focused: boolean) => void;
}) {
  const [view, setView] = useState<"org" | "areas">("org");
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const { width, height } = useWindowDimensions();
  const compact = width < 880;
  const desktopScrollHeight = !compact && Platform.OS === "web" ? Math.max(220, height - 260) : undefined;
  const indent = compact ? space.x3 : space.x6;
  const maxDepth = compact ? 5 : 7;
  const [selected, select] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{ destination: string; version: number } | null>(null);
  const destination = transfer?.version === version ? transfer.destination : null;
  const [area, selectArea] = useState<string | null>(null);
  const styles = useThemedStyles(makeStyles);
  const positions = chart.positions;
  const byId = new Map(positions.map((position) => [position.id, position]));
  const name = (id: string) => {
    const position = byId.get(id);
    return position ? positionName(position) : id;
  };
  const path = (id: string) => {
    const names: string[] = [];
    const seen = new Set<string>();
    let next: string | null | undefined = id;
    while (next && !seen.has(next)) {
      seen.add(next);
      names.push(name(next));
      next = byId.get(next)?.parent;
    }
    return names.join(" → ");
  };
  const occupant = (position: Position) => position.actor || "Vacant";
  const reporter = (position: Position) =>
    position.parent ? `Reports to ${name(position.parent)}` : "No reporting position";
  const hasDuplicateTitle = (position: Position) =>
    positions.some((other) => other.id !== position.id && positionName(other) === positionName(position));
  const positionContext = (position: Position) =>
    [occupant(position), reporter(position), hasDuplicateTitle(position) ? position.id : null]
      .filter(Boolean)
      .join(" · ");
  const positionLabel = (position: Position) =>
    hasDuplicateTitle(position) ? `${positionName(position)}. ${positionContext(position)}` : positionName(position);
  const details = (position: Position, scopedArea?: string) => {
    const links = chart.links.filter(
      (link) =>
        (link.from === position.id || link.to === position.id) &&
        (scopedArea === undefined || link.areas.includes(scopedArea)),
    );
    return (
      <View style={styles.details}>
        <Text variant="railHead">{scopedArea ? "Area owner" : "Position details"}</Text>
        <Text variant="paneTitle" role="heading" aria-level={scopedArea ? 3 : 2}>
          {positionName(position)}
        </Text>
        {scopedArea === undefined && editPosition && editablePositions?.has(position.id) && (
          <Button label="Edit position" size="lg" onPress={() => editPosition(position.id)} />
        )}
        {scopedArea === undefined && renderInbox?.(position)}
        <View style={styles.positionFacts}>
          <Text variant="rowTitle">Occupant · {occupant(position)}</Text>
          <Text variant="rowSub">Position type · {position.kind}</Text>
          <Text variant="rowSub">
            Reports to · {position.parent ? name(position.parent) : "No reporting position"}
          </Text>
        </View>
        <View style={styles.detailSection}>
          <Text variant="rowTitle" role="heading" aria-level={3}>Delegated authority</Text>
          {links.length === 0 && <Text variant="rowSub">No direct grants</Text>}
          {links.map((link, index) => (
            <View key={index} style={styles.grant}>
              <Text variant="rowTitle">
                {link.from === position.id
                  ? `Acts for ${name(link.to)}`
                  : `${name(link.from)} acts for this position`}
              </Text>
              <Text variant="rowSub">Source · {link.source || "Direct chart grant"}</Text>
              {link.grantor && <Text variant="rowSub">Grantor · {name(link.grantor)}</Text>}
              <Text variant="rowSub">Principal · {name(link.to)} ({link.to})</Text>
              <Text variant="rowSub">Acts for them · {name(link.from)} ({link.from})</Text>
              <Text variant="rowSub">Areas · {link.areas.join(", ") || "None specified"}</Text>
              <Text variant="rowSub">Actions · {link.actions.join(", ") || "None specified"}</Text>
              <Text variant="rowSub">Excludes · {link.exclusions?.join(", ") || "None specified"}</Text>
              <Text variant="rowSub">
                Expires · {link.expiresAt == null ? "No expiry set" : new Date(link.expiresAt).toLocaleString()}
              </Text>
              <Text variant="rowSub">Chart version · {version}</Text>
            </View>
          ))}
        </View>
        <View style={styles.detailSection}>
          <Text variant="rowTitle" role="heading" aria-level={3}>Responsibilities</Text>
          {position.areas.length ? position.areas.map((responsibility) => (
            <Text key={responsibility} variant="rowSub">{responsibility}</Text>
          )) : <Text variant="rowSub">No areas assigned</Text>}
          {Boolean(position.metrics?.length) && (
            <Text variant="railHead">{scopedArea && position.areas.length > 1 ? "Position metrics" : "Metrics"}</Text>
          )}
          {position.metrics?.map((metric, index) => (
            <Text key={index} variant="rowSub">{metric} · Reading unavailable</Text>
          ))}
        </View>
      </View>
    );
  };
  const areas = [
    ...new Set([...positions.flatMap((position) => position.areas), ...Object.keys(chart.authorizedHumans)]),
  ].sort();
  const query = filter.trim().toLocaleLowerCase();
  const matches = (words: (string | null | undefined)[]) =>
    words.some((word) => word?.toLocaleLowerCase().includes(query));
  const ancestors = (position: Position) => {
    const ids = new Set<string>();
    let parent = position.parent;
    while (parent && !ids.has(parent)) {
      ids.add(parent);
      parent = byId.get(parent)?.parent;
    }
    return ids;
  };
  const included = new Set<string>();
  if (query) {
    for (const position of positions) {
      if (!matches([positionName(position), position.actor, ...position.areas])) continue;
      included.add(position.id);
      for (const parent of ancestors(position)) included.add(parent);
    }
  }
  const rows = orderedPositions(positions).filter(({ position }) =>
    query
      ? included.has(position.id)
      : !Array.from(ancestors(position)).some((parent) => collapsed.has(parent)),
  );
  const lastReport = new Map<string, string>();
  for (const { position } of rows) {
    if (position.parent) lastReport.set(position.parent, position.id);
  }
  const treeLines = (position: Position, depth: number) => {
    const lines: { id: string; left: number; joint: boolean; end: boolean }[] = [];
    let current = position;
    const visibleDepth = Math.min(depth, maxDepth);
    for (let level = visibleDepth; level > 0; level--) {
      const parent = current.parent ? byId.get(current.parent) : undefined;
      if (!parent) break;
      const joint = level === visibleDepth;
      const end = lastReport.get(parent.id) === current.id;
      if (joint || !end) lines.push({ id: current.id, left: -indent * (visibleDepth - level) - indent / 2, joint, end });
      current = parent;
    }
    return lines;
  };
  const filteredAreas = areas.filter((item) =>
    matches([item, ...areaOwners(positions, item).flatMap((position) => [positionName(position), position.actor])]),
  );
  const detailForArea = (item: string) => {
    const owners = areaOwners(positions, item);
    const owner = owners.length === 1 ? owners[0] : undefined;
    const metricsAmbiguous = (owner?.metrics?.length ?? 0) > 0 && (owner?.areas.length ?? 0) > 1;
    return (
      <View style={styles.details}>
        <Text variant="paneTitle" role="heading" aria-level={2}>
          {item}
        </Text>
        {(chart.authorizedHumans[item] ?? []).length > 0 && (
          <Text variant="rowSub">Reviewers · {chart.authorizedHumans[item].map(name).join(", ")}</Text>
        )}
        {owners.length === 0 && <Text variant="rowSub">No position owns this area</Text>}
        {owners.map((position) => (
          <View key={position.id}>{details(position, item)}</View>
        ))}
        {transferArea && metricsAmbiguous && (
          <Text variant="rowSub">
            Update the chart before transferring. This position’s metrics cover multiple areas.
          </Text>
        )}
        {transferArea &&
          owner &&
          !metricsAmbiguous &&
          positions.some((position) => !position.areas.includes(item)) && (
            <>
              <Text variant="rowTitle">Transfer area</Text>
              <ChoiceGroup
                label="New area owner"
                value={destination}
                onChange={(value) => setTransfer({ destination: value, version })}
                options={positions
                  .filter((position) => !position.areas.includes(item))
                  .map((position) => ({
                    value: position.id,
                    label: positionName(position),
                    detail: positionContext(position),
                  }))}
              />
              {destination !== null && (
                <>
                  <Text variant="rowSub">Current escalation · {path(owner.id)}</Text>
                  <Text variant="rowSub">Proposed escalation · {path(destination)}</Text>
                  <Text variant="rowSub">The new reporting path may change who can review this area.</Text>
                  {chart.links.some((link) => link.to === owner.id && link.areas.includes(item)) && (
                    <Text variant="rowSub">
                      Delegations acting for {name(owner.id)} on this area will stop applying.
                    </Text>
                  )}
                  <Button
                    label="Confirm transfer"
                    onPress={() => {
                      setTransfer(null);
                      transferArea(item, destination);
                    }}
                  />
                </>
              )}
            </>
          )}
      </View>
    );
  };
  const clearDetail = () => {
    if (view === "org") select(null);
    else selectArea(null);
    setTransfer(null);
  };
  const activePosition = (selected === null ? undefined : byId.get(selected)) ??
    (compact ? undefined : rows[0]?.position);
  const activeArea = area ?? (compact ? undefined : filteredAreas[0]);
  const detail = view === "org" ? activePosition && details(activePosition) : activeArea && detailForArea(activeArea);
  const focusedDetail = compact && !!detail;
  useEffect(() => {
    onFocusedDetail?.(focusedDetail);
  }, [focusedDetail, onFocusedDetail]);
  const list = (
    <View style={styles.treeList}>
      <View style={styles.filter}>
        <TextField
          label={view === "org" ? "Filter positions" : "Filter areas"}
          placeholder={view === "org" ? "Find a person, position or area" : "Find an area or owner"}
          value={filter}
          onChangeText={setFilter}
          size="md"
        />
      </View>
      {view === "org"
        ? rows.map(({ position, depth }) => {
            const hasReports = positions.some((report) => report.parent === position.id);
            const expanded = !collapsed.has(position.id);
            return (
              <View
                key={position.id}
                style={[
                  styles.reportRow,
                  activePosition?.id === position.id && styles.selectedRow,
                  { marginLeft: indent * Math.min(depth, maxDepth) },
                ]}
              >
                {treeLines(position, depth).map(({ id, left, joint, end }) => (
                  <View
                    key={id}
                    aria-hidden
                    style={[styles.connector, { left, width: joint ? indent / 2 : 0 }, end && styles.connectorEnd]}
                  >
                    {joint && <View style={[styles.connectorArm, { top: end ? "100%" : "50%" }]} />}
                  </View>
                ))}
                {hasReports && !query ? (
                  <PressRow
                    accessibilityLabel={`${expanded ? "Collapse" : "Expand"} reports for ${positionLabel(position)}`}
                    ariaExpanded={expanded}
                    style={styles.branch}
                    onPress={() =>
                      setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(position.id)) next.delete(position.id);
                        else next.add(position.id);
                        return next;
                      })
                    }
                  >
                    <Icon name={expanded ? "chevronDown" : "chevronRight"} size={16} color={styles.branchIcon.color} />
                  </PressRow>
                ) : <View style={styles.branchSpacer} />}
                <PressRow
                  selected={activePosition?.id === position.id}
                  accessibilityLabel={positionLabel(position)}
                  style={[styles.row, styles.positionRow]}
                  onPress={() => select(position.id)}
                >
                  <Icon name={position.kind === "bot" ? "robot" : "person"} size={20} color={styles.branchIcon.color} />
                  <View style={[styles.positionWords, !compact && styles.inlineRow]}>
                    <Text variant="rowTitle" style={styles.rowTitle}>{positionName(position)}</Text>
                    <Text variant="rowSub" style={!compact && styles.inlineOccupant}>{occupant(position)}</Text>
                  </View>
                </PressRow>
              </View>
            );
          })
        : filteredAreas.map((item) => (
            <View style={[styles.reportRow, styles.areaRow]} key={item}>
              <PressRow
                selected={activeArea === item}
                selectedStyle={styles.selectedRow}
                accessibilityLabel={item}
                style={[styles.row, !compact && styles.inlineRow]}
                onPress={() => {
                  selectArea(item);
                  setTransfer(null);
                }}
              >
                <Text variant="rowTitle" style={styles.rowTitle}>{item}</Text>
                <Text variant="rowSub" style={!compact && styles.inlineOccupant}>
                  {areaOwners(positions, item).map((position) => `${positionName(position)} · ${occupant(position)}`).join(", ") || "No position owner"}
                </Text>
              </PressRow>
            </View>
          ))}
      {view === "org" && rows.length === 0 && (
        <EmptyState icon={query ? "search" : "people"} headline={query ? "No matching positions" : "No positions yet"} />
      )}
      {view === "areas" && filteredAreas.length === 0 && (
        <EmptyState icon={query ? "search" : "people"} headline={query ? "No matching areas" : "No areas yet"} />
      )}
    </View>
  );
  if (focusedDetail) {
    return (
      <View style={styles.details}>
        <Button
          label={view === "org" ? "Back to positions" : "Back to areas"}
          onPress={clearDetail}
          style={styles.back}
        />
        {detail}
      </View>
    );
  }
  return (
    <View style={compact ? styles.details : styles.columns}>
      <View style={styles.list}>
        <ViewSwitch
          label="Organization view"
          minOptionHeight={compact ? layout.minTouchTarget : undefined}
          options={views}
          value={view}
          onChange={(next) => {
            setView(next);
            setFilter("");
            setTransfer(null);
          }}
        />
        {desktopScrollHeight === undefined ? list : (
          <ScrollView style={{ maxHeight: desktopScrollHeight }} keyboardShouldPersistTaps="handled">
            {list}
          </ScrollView>
        )}
      </View>
      {!compact && (
        <View style={styles.detailColumn} testID="organization-detail-rail">
          {desktopScrollHeight === undefined ? detail : (
            <ScrollView style={{ maxHeight: desktopScrollHeight }} keyboardShouldPersistTaps="handled">
              {detail}
            </ScrollView>
          )}
          {!detail && <Text variant="rowSub">{view === "org" ? "Select a position" : "Select an area"}</Text>}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { minHeight: 48, justifyContent: "center", flex: 1, minWidth: 0, paddingHorizontal: space.x2 },
    rowTitle: { flexShrink: 1 },
    inlineRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x3 },
    inlineOccupant: { maxWidth: "52%", flexShrink: 1, textAlign: "right" },
    selectedRow: { backgroundColor: colors.hereWash },
    back: { alignSelf: "flex-start" },
    reportRow: {
      flexDirection: "row",
      borderRadius: radii.sm,
    },
    areaRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    positionRow: { flexDirection: "row", justifyContent: "flex-start", alignItems: "center", gap: space.x2, paddingVertical: space.x1 },
    positionWords: { flex: 1, minWidth: 0 },
    connector: {
      position: "absolute",
      top: 0,
      bottom: 0,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: colors.line,
    },
    connectorEnd: { bottom: "50%" },
    connectorArm: {
      position: "absolute",
      left: 0,
      right: 0,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    branch: { width: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
    branchSpacer: { width: 44 },
    branchIcon: { color: colors.muted },
    details: { gap: space.x2, paddingVertical: space.x2 },
    positionFacts: { gap: space.x1, paddingBottom: space.x2 },
    detailSection: {
      gap: space.x1,
      paddingTop: space.x3,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    grant: { gap: space.x1, paddingTop: space.x2 },
    columns: { flexDirection: "row", gap: space.x6 },
    list: { flex: 1, minWidth: 0, gap: space.x3 },
    treeList: { minWidth: 0 },
    filter: { marginBottom: space.x2 },
    detailColumn: {
      width: "39%",
      maxWidth: 340,
      minWidth: 0,
      paddingHorizontal: space.x6,
      paddingVertical: space.x4,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      backgroundColor: colors.noteSheet,
    },
  });
