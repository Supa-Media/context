/**
 * The Projects List (the approved mock, Dev2, 2026-12-06): the projects in groups under the counts, Filter and Group.
 * Each group's head is the Board's own (`GroupHead`); each project is a `ListProject`.
 *
 * - A project dropped on a group's head, or into an empty group, takes that priority, status, owner or area
 *   (`dropPlans.ts`). On another project's row it takes that row's priority; by the rest the page says to use the head.
 * - The List draws by its own width, not the page's, since an open panel takes some of it (`densityOf`).
 */

import { useCallback, useMemo, useState } from "react";
import { Linking, StyleSheet, useWindowDimensions, View } from "react-native";
import { ListGroup, Menu, nextSort, radii, space, TableHead, Text, TextLink, useColors, useThemedStyles, type Anchor, type Colors, type Sorted } from "@context/sdk/screens";
import type { Face, FileEntry, FolderItem, FolderListSource, OwnerWords } from "@context/sdk/folder";
import { GroupHead, useColumnDrop } from "@context/sdk/folder/parts";
import { keyOf, planGroupDrop, runGroupDrop } from "./logic/dropPlans";
import { filterProjects, inQuick, NO_FILTER, quickCounts, type ProjectFilter, type ProjectGroup, type ProjectGroupBy, type ProjectQuick } from "./logic/projectFilters";
import { densityOf, listGroups, NARROW_BELOW, RANKED_COLUMNS, sortedItems, writeOf } from "./logic/projectList";
import { prUrl, type PrWritten } from "./logic/prState";
import { useDerivedProjectItems } from "./logic/useDerivedProjectItems";
import { ListProject } from "./ListProject";
import { ListTools } from "./ListTools";

export interface ProjectListProps {
  /** Every project in the folder (the Backlog folder left out); the filter narrows them here. */
  readonly items: readonly FolderItem[];
  /** The listing's own rows. */
  readonly rows: readonly FileEntry[];
  readonly by: ProjectGroupBy;
  readonly filter: ProjectFilter;
  readonly onState: (next: { by: ProjectGroupBy; filter: ProjectFilter }) => void;
  readonly now: number;
  readonly owners?: OwnerWords;
  readonly faceOf?: (owner: string) => Face;
  /** A field change; null for somebody who may only read, who is offered no drop. */
  readonly write: ((item: FolderItem, key: string, value: string | null) => void) | null;
  readonly onOpen: (item: FolderItem) => void;
  /** The page's width, 0 before it is measured (the window's width stands in). */
  readonly pageWidth: number;
  /** Every status word the folder has, so a status with nothing in it is still a drop place. */
  readonly statusWords?: readonly string[];
  /** The finished ones, lowercase: a finished project sits under "Finished", whatever its priority. */
  readonly doneWords?: readonly string[];
  /** The project open in the panel beside the List; null for none. */
  readonly openPath?: string | null;
  /** A toast with a refused drop's words. */
  readonly say?: (message: string) => void;
  /** The repositories the short form "context#371" is read in. */
  readonly repos?: readonly string[];
  readonly lifecycleSource?: FolderListSource;
  readonly sheet?: ReadonlyMap<string, readonly PrWritten[]>;
}

interface Pulls {
  readonly item: FolderItem;
  readonly refs: readonly PrWritten[];
  readonly anchor: Anchor;
}

export function ProjectList(props: ProjectListProps) {
  const { by, filter, onState, now, write, doneWords, statusWords } = props;
  const items = useDerivedProjectItems(props.items, props.lifecycleSource);
  const styles = useThemedStyles(makeStyles);

  const screen = useWindowDimensions();
  const [drawn, setDrawn] = useState(0);
  const page = props.pageWidth > 0 ? props.pageWidth : screen.width;
  const measured = densityOf(drawn > 0 ? drawn : page);
  // A narrow page, where a row's panel opens in place of the List, never draws the table.
  const density = measured === "wide" && page < NARROW_BELOW ? "mid" : measured;
  const wide = density === "wide";

  const [quick, setQuick] = useState<ProjectQuick>("active");
  const isDone = useCallback((status: string) => doneWords?.includes(status.toLowerCase()) === true, [doneWords]);
  const counts = useMemo(() => quickCounts(items, now, isDone), [items, now, isDone]);
  const groups = useMemo(() => {
    const visible = filterProjects(items, filter).filter((item) => quick === "active" || inQuick(item, quick, now, isDone));
    const filtering = filter.owner.length + filter.status.length + filter.area.length > 0;
    return listGroups({ visible, by, isDone, filtering, counting: quick !== "active", statusWords, fold: density === "narrow" });
  }, [items, filter, quick, now, isDone, by, statusWords, density]);

  // A column's name sorts inside each group; the third press goes back to the List's own order.
  const [sorted, setSorted] = useState<Sorted | null>(null);
  const sortBy = (key: string) => setSorted(sorted?.key === key && sorted.dir === "desc" ? null : nextSort(sorted, key));

  const [pulls, setPulls] = useState<Pulls | null>(null);
  const rowAt = useMemo(() => new Map(props.rows.map((row) => [row.path, row])), [props.rows]);
  const shared = {
    now,
    density,
    byPriority: by === "priority",
    canDrop: write !== null,
    owners: props.owners,
    faceOf: props.faceOf,
    lifecycleSource: props.lifecycleSource,
    repos: props.repos,
    sheet: props.sheet,
    onOpen: props.onOpen,
    // One pull request opens on GitHub at once; several ask which.
    onPulls: (item: FolderItem, refs: PrWritten[], anchor: Anchor) => {
      if (refs.length !== 1 || !openPull(refs[0]!)) setPulls({ item, refs, anchor });
    },
  };

  const drop = (path: string, group: ProjectGroup<FolderItem>, spot: { onHeader: true } | { groupEmpty: true } | { onRow: FolderItem }) =>
    // A row says its own priority: a phone's "Other" group holds several.
    runGroupDrop(planGroupDrop({ by, items, dragged: path, group: "onRow" in spot && by === "priority" ? keyOf(spot.onRow, by, isDone) : group.key, ...spot, write: writeOf(group, by) }, isDone), { write, say: props.say ?? null });

  const rowsOf = (group: ProjectGroup<FolderItem>) =>
    sortedItems(group.items, wide ? sorted : null, now).map((item) => (
      <ListProject
        key={item.path}
        {...shared}
        item={item}
        row={rowAt.get(item.path)}
        done={isDone(item.status)}
        open={props.openPath === item.path}
        onDrop={(path) => drop(path, group, { onRow: item })}
      />
    ));

  return (
    <View style={styles.list} onLayout={(event) => setDrawn(Math.round(event.nativeEvent.layout.width))} testID="projects-ranked">
      <ListTools items={items} counts={counts} quick={quick} onQuick={setQuick} by={by} filter={filter} onState={onState} wide={wide} />
      {wide && groups.length > 0 ? (
        <TableHead plain inset={0} columns={RANKED_COLUMNS} {...(sorted === null ? {} : { sorted })} onSort={sortBy} testID="projects-columns" sortTestID="projects-sort" />
      ) : null}
      {pulls === null ? null : <PullsMenu {...pulls} onOpen={props.onOpen} onClose={() => setPulls(null)} />}
      {groups.length === 0 ? (
        <NothingMatches
          onShowAll={() => {
            setQuick("active");
            onState({ by, filter: NO_FILTER });
          }}
        />
      ) : null}
      {groups.map((group) => {
        const empty = group.items.length === 0;
        // An empty priority is its head alone, which is its drop place (the design, 2026-12-08).
        const headAlone = empty && by === "priority";
        return (
          <View key={group.key || "none"} style={[styles.group, headAlone && styles.headAlone]} testID="projects-group-block">
            <GroupHead
              caps
              label={group.label}
              count={group.count}
              {...(write === null ? {} : { onDrop: (path: string) => drop(path, group, { onHeader: true }) })}
              testID="projects-group-head"
            />
            {headAlone ? null : empty ? (
              <EmptyGroup canDrop={write !== null} onDrop={(path) => drop(path, group, { groupEmpty: true })} />
            ) : density === "narrow" ? (
              <ListGroup>{rowsOf(group)}</ListGroup>
            ) : (
              rowsOf(group)
            )}
          </View>
        );
      })}
    </View>
  );
}

/** Opens a pull request on GitHub; false when its repository isn't known. */
function openPull(ref: PrWritten): boolean {
  const url = prUrl(ref);
  if (url === null) return false;
  void Linking.openURL(url).catch(() => {});
  return true;
}

/** Which of a project's pull requests to open. One with no repository known opens the project instead, whose panel lists it. */
function PullsMenu({ item, refs, anchor, onOpen, onClose }: Pulls & { onOpen: (item: FolderItem) => void; onClose: () => void }) {
  // The repository is said only where they differ.
  const several = new Set(refs.map(({ repo }) => repo)).size > 1;
  return (
    <Menu
      title="Pull requests"
      anchor={anchor}
      items={refs.map(({ number, written, repo }, at) => ({
        id: String(at),
        label: written === "" ? `#${number}` : `#${number}  ${written}`,
        ...(repo === null ? { detail: "Open the project" } : several ? { detail: repo.split("/")[1]! } : {}),
      }))}
      onSelect={(id: string) => {
        const ref = refs[Number(id)];
        if (ref === undefined || !openPull(ref)) onOpen(item);
        onClose();
      }}
      onDismiss={onClose}
    />
  );
}

function NothingMatches({ onShowAll }: { onShowAll: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.nothing}>
      <Text variant="meta" style={styles.nothingWords} testID="projects-empty">
        Nothing matches the filter.
      </Text>
      <View style={styles.nothingWay}>
        <TextLink label="Show every project" tone="quiet" onPress={onShowAll} testID="projects-show-all" />
      </View>
    </View>
  );
}

function EmptyGroup({ canDrop, onDrop }: { canDrop: boolean; onDrop: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const place = useColumnDrop({ enabled: canDrop, onOver: () => undefined, onDrop });
  return (
    <View ref={place as never} style={styles.emptyGroup} testID="projects-empty-group">
      <Text variant="treeMeta" style={{ color: colors.chromeMuted }}>
        Drop a project here
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { gap: space.x2 },
    group: { marginBottom: space.x4 },
    headAlone: { marginBottom: space.x2 },
    nothing: { paddingVertical: space.x3 },
    nothingWords: { color: colors.chromeMuted },
    // A row, so the link starts at the words' left edge.
    nothingWay: { flexDirection: "row" },
    emptyGroup: {
      paddingVertical: space.x3,
      paddingHorizontal: space.x3,
      borderRadius: radii.md,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.lineStrong,
    },
  });
