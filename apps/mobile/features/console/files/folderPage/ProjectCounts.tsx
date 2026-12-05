/**
 * How many projects there are and where, as the first thing on a projects
 * page with the redesign on (`projectsLook.ts`; Seyi, 2026-12-04: "I can
 * barely even see the number of projects we are working"). Drawn with the
 * app's own figure strip (`design/components/StatStrip.tsx`), never a look of
 * its own (Dev2, 2026-12-04): all active projects, then one figure per Board
 * column, then Backlog. The same strip heads the List and the Board, so the
 * count never depends on which view is open. Finished projects are not
 * active, so they are left out of the total, and their figure counts only
 * the last 7 days (Steve Jobs, 2026-12-04: "so the strip shows things moving
 * and not an archive"; `finishedWithin`).
 */

import { StyleSheet, View } from "react-native";
import { StatStrip, type Stat } from "../../../design/components/StatStrip";
import { space } from "../../../design/tokens";
import { boardLayout, type BoardParked } from "./boardLayout";
import { finishedWithin, RECENT_DAYS } from "./ownerGroups";
import type { StatusBand } from "./statuses";

export function ProjectCounts({ bands, parked, compact, now }: { bands: readonly StatusBand[]; parked: BoardParked | null; compact: boolean; now: number }) {
  const { columns, backlog } = boardLayout(bands);
  const active = columns.filter((column) => column.tone !== "done").reduce((sum, column) => sum + column.group.items.length, 0);
  const stats: Stat[] = [
    { label: "Active", value: String(active) },
    ...columns.map(({ group, tone }) =>
      tone === "done"
        ? // Steve Jobs, 2026-12-04: "label the tile 'Done, last 7 days'", whatever the folder calls its done column.
          { label: `Done, last ${RECENT_DAYS} days`, value: String(finishedWithin(group.items, now).length) }
        : { label: group.label, value: String(group.items.length) },
    ),
  ];
  if (backlog !== null || parked !== null) stats.push({ label: "Backlog", value: String((backlog?.items.length ?? 0) + (parked?.items.length ?? 0)) });
  return (
    <View style={styles.space}>
      <StatStrip stats={stats} compact={compact} testID="project-counts" />
    </View>
  );
}

const styles = StyleSheet.create({ space: { marginBottom: space.x4 } });
