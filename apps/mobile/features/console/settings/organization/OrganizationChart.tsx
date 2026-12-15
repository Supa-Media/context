import { useEffect, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { TextField } from "../../../design/components/Input";
import { EmptyState } from "../../../design/components/EmptyState";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { areaOwners, orderedPositions, positionName, type Chart, type Position } from "./projectAuthority";

const views = [
  { label: "Organization", value: "org" },
  { label: "Areas", value: "areas" },
] as const;

export function OrganizationChart({
  chart,
  version = 0,
  transferArea,
  onFocusedDetail,
}: {
  chart: Chart;
  version?: number;
  transferArea?: (area: string, destination: string) => void;
  onFocusedDetail?: (focused: boolean) => void;
}) {
  const [view, setView] = useState<"org" | "areas">("org");
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const compact = useWindowDimensions().width < 880;
  const [selected, select] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{ destination: string; version: number } | null>(null);
  const destination = transfer?.version === version ? transfer.destination : null;
  const [area, selectArea] = useState<string | null>(null);
  const styles = useThemedStyles(makeStyles);
  const positions = chart.positions;
  const name = (id: string) => {
    const position = positions.find((item) => item.id === id);
    return position ? positionName(position) : id;
  };
  const path = (id: string) => {
    const names: string[] = [];
    const seen = new Set<string>();
    let next: string | null | undefined = id;
    while (next && !seen.has(next)) {
      seen.add(next);
      names.push(name(next));
      const current: string = next;
      next = positions.find((position) => position.id === current)?.parent;
    }
    return names.join(" → ");
  };
  const details = (position: Position) => (
    <View style={styles.details}>
      <Text variant={compact && view === "org" ? "paneTitle" : "rowTitle"} role="heading" aria-level={2}>
        {positionName(position)}
      </Text>
      <Text variant="rowSub">Occupant · {position.actor || "Vacant"}</Text>
      <Text variant="rowSub">
        Reports to · {position.parent ? name(position.parent) : "No reporting position"}
      </Text>
      <Text variant="rowSub">Areas · {position.areas.join(", ") || "None assigned"}</Text>
      {position.metrics?.map((metric) => (
        <Text key={metric} variant="rowSub">
          {metric} · Reading unavailable
        </Text>
      ))}
      {chart.links
        .filter((link) => link.from === position.id || link.to === position.id)
        .map((link, index) => (
          <View key={index} style={styles.details}>
            <Text variant="rowTitle">
              {link.from === position.id
                ? `Acts for ${name(link.to)}`
                : `${name(link.from)} acts for this position`}
            </Text>
            <Text variant="rowSub">Areas · {link.areas.join(", ")}</Text>
            <Text variant="rowSub">Actions · {link.actions.join(", ")}</Text>
            {!!link.exclusions?.length && (
              <Text variant="rowSub">Excludes · {link.exclusions.join(", ")}</Text>
            )}
            {link.expiresAt != null && (
              <Text variant="rowSub">Expires · {new Date(link.expiresAt).toLocaleString()}</Text>
            )}
          </View>
        ))}
    </View>
  );
  const areas = [
    ...new Set([...positions.flatMap((position) => position.areas), ...Object.keys(chart.authorizedHumans)]),
  ].sort();
  const byId = new Map(positions.map((position) => [position.id, position]));
  const query = filter.trim().toLocaleLowerCase();
  const matches = (words: (string | null | undefined)[]) =>
    words.some((word) => word?.toLocaleLowerCase().includes(query));
  const openInView = view === "org" ? selected : area;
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
  const filteredAreas = areas.filter((item) =>
    matches([item, ...areaOwners(positions, item).map(positionName)]),
  );
  const detailForArea = (item: string) => {
    const owners = areaOwners(positions, item);
    const owner = owners.length === 1 ? owners[0] : undefined;
    const metricsAmbiguous = (owner?.metrics?.length ?? 0) > 0 && (owner?.areas.length ?? 0) > 1;
    return (
      <View style={styles.details}>
        <Text variant={compact ? "paneTitle" : "rowTitle"} role="heading" aria-level={2}>
          {item}
        </Text>
        {(chart.authorizedHumans[item] ?? []).length > 0 && (
          <Text variant="rowSub">Reviewers · {chart.authorizedHumans[item].map(name).join(", ")}</Text>
        )}
        {owners.map((position) => (
          <View key={position.id}>{details(position)}</View>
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
              <ViewSwitch
                label="New area owner"
                role="radiogroup"
                wrap
                value={destination}
                onChange={(value) => setTransfer({ destination: value, version })}
                options={positions
                  .filter((position) => !position.areas.includes(item))
                  .map((position) => ({ value: position.id, label: positionName(position) }))}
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
  const activePosition = selected === null ? undefined : byId.get(selected);
  const detail = view === "org" ? activePosition && details(activePosition) : area && detailForArea(area);
  const focusedDetail = compact && !!openInView && !!detail;
  useEffect(() => {
    onFocusedDetail?.(focusedDetail);
  }, [focusedDetail, onFocusedDetail]);
  const list = (
    <View style={styles.list}>
      <TextField
        label={view === "org" ? "Filter positions" : "Filter areas"}
        value={filter}
        onChangeText={setFilter}
        size="md"
      />
      {view === "org"
        ? rows.map(({ position, depth }) => {
            const hasReports = positions.some((report) => report.parent === position.id);
            const expanded = !collapsed.has(position.id);
            return (
              <View
                key={position.id}
                style={[styles.reportRow, { marginLeft: space.x2 * Math.min(depth, 4) }]}
              >
                <PressRow
                  selected={selected === position.id}
                  selectedStyle={styles.selectedRow}
                  ariaExpanded={selected === position.id}
                  accessibilityLabel={positionName(position)}
                  style={styles.row}
                  onPress={() => select(selected === position.id ? null : position.id)}
                >
                  <Text variant="rowTitle">{positionName(position)}</Text>
                  <Text variant="rowSub">{position.actor || "Vacant"}</Text>
                </PressRow>
                {hasReports && !query && (
                  <PressRow
                    accessibilityLabel={`${expanded ? "Collapse" : "Expand"} reports for ${positionName(position)}`}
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
                    <Text variant="rowTitle">{expanded ? "−" : "+"}</Text>
                  </PressRow>
                )}
              </View>
            );
          })
        : filteredAreas.map((item) => (
            <View style={styles.reportRow} key={item}>
              <PressRow
                selected={area === item}
                selectedStyle={styles.selectedRow}
                ariaExpanded={area === item}
                accessibilityLabel={item}
                style={styles.row}
                onPress={() => {
                  selectArea(area === item ? null : item);
                  setTransfer(null);
                }}
              >
                <Text variant="rowTitle">{item}</Text>
              </PressRow>
            </View>
          ))}
      {view === "org" && rows.length === 0 && (
        <EmptyState headline={query ? "No matching positions" : "No positions yet"} />
      )}
      {view === "areas" && filteredAreas.length === 0 && (
        <EmptyState headline={query ? "No matching areas" : "No areas yet"} />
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
    <View style={styles.details}>
      <ViewSwitch
        label="Show responsibilities by"
        options={views}
        value={view}
        onChange={(next) => {
          setView(next);
          setFilter("");
          setTransfer(null);
        }}
      />
      <View style={compact ? undefined : styles.columns}>
        {list}
        {!compact && detail && <View style={styles.detailColumn}>{detail}</View>}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { minHeight: 44, justifyContent: "center", flex: 1, minWidth: 0, paddingHorizontal: space.x2 },
    selectedRow: { backgroundColor: colors.hereWash },
    back: { alignSelf: "flex-start" },
    reportRow: {
      flexDirection: "row",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    branch: { width: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
    details: { gap: space.x2, paddingVertical: space.x2 },
    columns: { flexDirection: "row", gap: space.x6 },
    list: { flex: 1, minWidth: 0 },
    detailColumn: {
      flex: 1.25,
      minWidth: 0,
      paddingLeft: space.x4,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
  });
