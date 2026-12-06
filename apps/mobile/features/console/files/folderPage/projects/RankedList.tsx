/**
 * The Projects List with the redesign on (the plan, step 6, 2026-12-05): the
 * projects in groups under a toolbar that filters them and says how they are
 * grouped. Each group head is `GroupHead` (the Board's own); each project is a
 * `FolderRow` called by its note's heading (its file name when it has none:
 * Steve Jobs, 2026-12-05) and ending in its health word, owner, percent and
 * "N days ago".
 *
 * A project is dragged by its row: dropped on a row or a head it re-ranks or,
 * on a head or an empty group, changes its field (`dropPlans.ts` says which).
 * Under 880 wide the owner's name and the percent are dropped, and names take
 * two lines. Rows are drawn inside the page's `RowExtrasProvider`, which gives
 * them their status dot.
 */

import { useMemo, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Menu } from "../../../../design/components/Menu";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { FileEntry } from "../../types";
import { baseName } from "../../paths";
import { FolderRow } from "../../FolderRow";
import { GroupHead } from "../Board";
import { useCardDrag, useRowDrop, useColumnDrop } from "../boardDrag";
import { OwnerFace, type Face } from "../Glyphs";
import { ownerLabel, type OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import { faceFor } from "../taskFace";
import { areaLabelOf, daysAgo, filterProjects, groupProjects, healthOf, NO_AREA, type ProjectFilter, type ProjectGroup, type ProjectGroupBy } from "./projectFilters";
import { planGroupDrop, type GroupDropPlan } from "./dropPlans";
import { botRankChange, rankUndoPlan, undoneRank } from "./rankMoves";
import { wroteMessage } from "../tasks/taskEdits";
import { percentOf, ownersOf } from "../taskProps";
import type { Planned } from "../tasks/taskWrites";
import { projectAreaTag } from "../areas/areaProjects";
import { projectsLook } from "../projectsLook";
import { useRowExtra } from "../rowExtras";
import { StatusPill } from "../StatusPill";
import { stopOf } from "./StatusMark";

function lowerStatus(status: string): string {
  return status.trim().toLowerCase();
}

/** Under this many pixels a list is narrow: two-line names, no owner name, no percent. */
export const NARROW_BELOW = 880;
/** A name's width at its widest; longer names wrap or are cut. */
export const NAME_WIDTH = 360;
/** A wide page's List keeps this much: its name, and the trail after it. */
export const RANKED_WIDTH = NAME_WIDTH + 320;

const GROUP_WORDS: Record<ProjectGroupBy, string> = { rank: "Rank", status: "Status", owner: "Owner", area: "Area" };
const BYS: readonly ProjectGroupBy[] = ["rank", "status", "owner", "area"];

export interface RankedListProps {
  /** Every project in the folder (the Backlog folder left out); the filter narrows them here. */
  readonly items: readonly FolderItem[];
  /** The listing's own rows, by path; a project with no row here is drawn from its item. */
  readonly rows: readonly FileEntry[];
  readonly by: ProjectGroupBy;
  readonly filter: ProjectFilter;
  readonly onState: (next: { by: ProjectGroupBy; filter: ProjectFilter }) => void;
  readonly now: number;
  /** The viewer's handle, stamped as who sets a rank (`rankMoves.ts`); null where the page does not know it. */
  readonly viewer: string | null;
  readonly owners?: OwnerChoice;
  readonly faceOf?: (owner: string) => Face;
  /** Whether this somebody may write: a drop and a write are offered only then. */
  readonly canWrite: boolean;
  /** Several planned writes as one change with one undo (`useTaskActions`'s `performMany`). */
  readonly performMany: ((planned: readonly Planned[], message: (count: number) => string) => Promise<string | null>) | null;
  /** A field change: the page's `choose` (status, owner or area). */
  readonly write: ((item: FolderItem, key: string, value: string | null) => void) | null;
  readonly onOpen: (item: FolderItem) => void;
  /** The page's width, 0 before it is measured (the window's width stands in). */
  readonly pageWidth: number;
  /** Every status word the folder's list has, so a status with nothing in it is still a drop place. */
  readonly statusWords?: readonly string[];
  /** The folder's finished status words, lowercase: an unranked finished project sits under "Finished", not "Needs a rank". */
  readonly doneWords?: readonly string[];
}

export function RankedList(props: RankedListProps) {
  const { items, rows, by, filter, onState, now, canWrite, pageWidth } = props;
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const screen = useWindowDimensions();
  const narrow = (pageWidth > 0 ? pageWidth : screen.width) < NARROW_BELOW;
  const [menu, setMenu] = useState<{ kind: "filter" | "group"; x: number; y: number } | null>(null);
  const filtering = filter.owner.length + filter.status.length + filter.area.length > 0;

  const visible = useMemo(() => filterProjects(items, filter), [items, filter]);
  const groups = useMemo(() => {
    const found = groupProjects(visible, by, (status) => props.doneWords?.includes(status.toLowerCase()) === true);
    // A status with nothing in it is still a column to drop on, when nothing is filtered out.
    if (by !== "status" || filtering || props.statusWords === undefined) return found;
    const present = new Set(found.map((group) => group.key));
    const empty = props.statusWords.filter((word) => !present.has(word)).map((word) => ({ key: word, label: word, count: 0, items: [] as FolderItem[] }));
    return [...found, ...empty];
  }, [visible, by, filtering, props.statusWords, props.doneWords]);

  const rowOf = useMemo(() => new Map(rows.map((row) => [row.path, row])), [rows]);
  const ownerOptions = useMemo(() => distinct(items.flatMap((item) => ownersOf(item.properties).map((owner) => owner.toLowerCase()))), [items]);
  const statusOptions = useMemo(() => distinct(items.map((item) => item.status).filter((status) => status !== "")), [items]);
  const areaOptions = useMemo(() => distinct(items.map((item) => areaLabelOf(item))), [items]);

  const setFilter = (next: ProjectFilter) => onState({ by, filter: next });
  const toggle = (kind: "owner" | "status" | "area", value: string) => {
    const current = filter[kind];
    const next = current.includes(value) ? current.filter((each) => each !== value) : [...current, value];
    setFilter({ ...filter, [kind]: next });
  };

  const stamp = { by: props.viewer, now };
  const drop = (path: string, group: ProjectGroup<FolderItem>, before: string | null, onHeader: boolean, groupEmpty: boolean) => {
    const plan: GroupDropPlan = planGroupDrop({
      by,
      items,
      dragged: path,
      group: group.key,
      before,
      onHeader,
      groupEmpty,
      write: writeOf(group, by),
      stamp,
    });
    if (plan.kind === "write") void props.performMany?.(plan.planned, plan.message);
    else if (plan.kind === "field") props.write?.(plan.item, plan.key, plan.value);
    else if (plan.kind === "refuse") void props.performMany?.([{ ok: false, problem: plan.note }], () => "");
  };

  /** Puts a bot's rank change back to the rank it had, as one rank write with its own stamp (`rankUndoPlan`). */
  const undo = (item: FolderItem) => {
    void props.performMany?.([rankUndoPlan(item, stamp)], () => wroteMessage(item.target, [["priority", undoneRank(item)]]));
  };

  const menuItems =
    menu === null
      ? []
      : menu.kind === "group"
        ? BYS.map((each) => ({ id: `by:${each}`, label: GROUP_WORDS[each], checked: each === by }))
        : [
            ...ownerOptions.map((owner) => ({ id: `owner:${owner}`, label: owner, checked: filter.owner.includes(owner) })),
            ...statusOptions.map((status) => ({ id: `status:${status}`, label: status, checked: filter.status.includes(status) })),
            ...areaOptions.map((area) => ({ id: `area:${area}`, label: area, checked: filter.area.includes(area) })),
          ];

  const pick = (id: string) => {
    if (menu?.kind === "group") {
      onState({ by: id.slice(3) as ProjectGroupBy, filter });
      return;
    }
    const [kind, ...rest] = id.split(":");
    const value = rest.join(":");
    if (kind === "owner" || kind === "status" || kind === "area") toggle(kind, value);
  };

  return (
    <View style={styles.list} testID="projects-ranked">
      <View style={styles.toolbar} testID="projects-toolbar">
        <Anchored label="Filter" filtering={filtering} onOpen={(x, y) => setMenu({ kind: "filter", x, y })} testID="projects-filter" />
        <Anchored label={`Group: ${GROUP_WORDS[by]}`} filtering={false} onOpen={(x, y) => setMenu({ kind: "group", x, y })} testID="projects-group" />
      </View>
      {menu === null ? null : (
        <Menu
          items={menuItems}
          anchor={{ x: menu.x, y: menu.y }}
          title={menu.kind === "group" ? "Group" : "Filter"}
          onSelect={(id: string) => {
            pick(id);
            setMenu(null);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
      {groups.length === 0 ? (
        <Text variant="meta" style={styles.empty} testID="projects-empty">
          Nothing matches the filter.
        </Text>
      ) : null}
      {groups.map((group) => {
        const groupDrop = canWrite && props.performMany !== null ? (path: string) => drop(path, group, null, true, false) : undefined;
        return (
          <View key={group.key || "none"} style={styles.group} testID="projects-group-block">
            <GroupHead label={group.label} count={group.count} {...(groupDrop === undefined ? {} : { onDrop: groupDrop })} testID="projects-group-head" />
            {group.items.length === 0 ? (
              <EmptyGroup
                canWrite={canWrite && props.performMany !== null}
                onDrop={(path) => drop(path, group, null, false, true)}
                color={colors.chromeMuted}
              />
            ) : (
              group.items.map((item, index) => (
                <RankedRow
                  key={item.path}
                  item={item}
                  row={rowOf.get(item.path) ?? fallbackRow(item)}
                  now={now}
                  narrow={narrow}
                  canWrite={canWrite && props.performMany !== null}
                  faceOf={props.faceOf}
                  owners={props.owners}
                  onOpen={props.onOpen}
                  onUndo={() => undo(item)}
                  onDrop={(path, zone) => {
                    const next = group.items[index + 1]?.path ?? null;
                    drop(path, group, zone === "below" ? next : item.path, false, false);
                  }}
                />
              ))
            )}
          </View>
        );
      })}
    </View>
  );
}

/** The write a field change makes for a group: its status word, its owner, or its area folder; null to clear. */
function writeOf(group: ProjectGroup<FolderItem>, by: ProjectGroupBy): string | null {
  if (by === "rank") return null;
  if (by === "status") return group.key === "" ? null : group.key;
  if (by === "owner") return group.key === "" ? null : group.label;
  if (group.label === NO_AREA) return null;
  return projectAreaTag(group.items[0]?.properties ?? {}, null)?.folder ?? null;
}

/** A row the listing does not hold (a note read ahead of the listing): drawn as a plain note or folder. */
function fallbackRow(item: FolderItem): FileEntry {
  return {
    kind: item.kind === "folder" ? "folder" : "file",
    path: item.path,
    name: baseName(item.path),
    visibility: "team",
    inherited: "team",
    exception: false,
    readOnly: false,
  };
}

function Anchored({ label, filtering, onOpen, testID }: { label: string; filtering: boolean; onOpen: (x: number, y: number) => void; testID: string }) {
  const ref = useRef<View>(null);
  return (
    <View ref={ref}>
      <Button
        label={label}
        kind="quiet"
        size="sm"
        trailing={filtering ? <Text variant="meta">•</Text> : undefined}
        onPress={() => ref.current?.measureInWindow((x, y) => onOpen(x, y + 24))}
        testID={testID}
      />
    </View>
  );
}

function EmptyGroup({ canWrite, onDrop, color }: { canWrite: boolean; onDrop: (path: string) => void; color: string }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useColumnDrop({ enabled: canWrite, onOver: () => undefined, onDrop });
  return (
    <View ref={ref as never} style={styles.emptyGroup} testID="projects-empty-group">
      <Text variant="treeMeta" style={{ color }}>
        Drop a project here
      </Text>
    </View>
  );
}

function RankedRow({
  item,
  row,
  now,
  narrow,
  canWrite,
  faceOf,
  owners,
  onOpen,
  onUndo,
  onDrop,
}: {
  item: FolderItem;
  row: FileEntry;
  now: number;
  narrow: boolean;
  canWrite: boolean;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
  onOpen: (item: FolderItem) => void;
  onUndo: () => void;
  onDrop: (path: string, zone: "above" | "middle" | "below") => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [lifted, setLifted] = useState(false);
  const card = useCardDrag({ path: item.path, enabled: canWrite, onStart: () => setLifted(true), onEnd: () => setLifted(false) });
  const rowDrop = useRowDrop({ enabled: canWrite, onOver: () => undefined, onDrop: (zone) => onDrop(item.path, zone) });
  const trail = <RankedTrail item={item} now={now} narrow={narrow} canWrite={canWrite} faceOf={faceOf} owners={owners} onUndo={onUndo} />;
  return (
    <View ref={card as never} style={lifted ? styles.lifted : undefined}>
      <View ref={rowDrop as never}>
        <FolderRow
          row={row}
          onSelect={() => onOpen(item)}
          trail={trail}
          title={item.label}
          nameLines={narrow ? 2 : 1}
          {...(narrow ? {} : { nameWidth: NAME_WIDTH })}
        />
      </View>
    </View>
  );
}

/** A row's end: its health word when it is not on track, its owner, its percent, and how long since it changed. */
function RankedTrail({
  item,
  now,
  narrow,
  canWrite,
  faceOf,
  owners,
  onUndo,
}: {
  item: FolderItem;
  now: number;
  narrow: boolean;
  canWrite: boolean;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
  onUndo: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const health = healthOf(item, now);
  // A bot's rank change from the last 7 days says so, with an Undo; on a phone the words go and the Undo stays.
  const mark = botRankChange(item.properties, now);
  const owner = ownersOf(item.properties)[0];
  const percent = percentOf(item.properties);
  const face = faceFor({ ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) }, owner);
  const updated = item.updatedAt === null ? null : daysAgo(item.updatedAt, now);
  // The status circles review's "word" option: the status as the Board's pill, only when it is not In progress.
  const tone = useRowExtra(item.path)?.tone ?? null;
  const word = projectsLook.circles === "word" && tone !== null && item.status.trim().toLowerCase() !== "in progress" && lowerStatus(item.status) !== "stalled";
  return (
    <View style={styles.trail} testID="projects-trail">
      {word && tone !== null ? <StatusPill value={item.status} tone={stopOf(item.status) === "paused" ? "unplaced" : tone} testID="projects-status-word" /> : null}
      {health.tone === "ok" ? null : (
        <Pill tone={health.tone} testID="projects-health">
          {health.label}
        </Pill>
      )}
      {mark === null || narrow ? null : (
        <Text variant="meta" numberOfLines={1} style={styles.owner} testID="projects-rank-mark">
          {`${mark.name} changed rank`}
        </Text>
      )}
      {mark === null || !canWrite ? null : <Button label="Undo" kind="quiet" size="sm" onPress={onUndo} testID="projects-undo-rank" />}
      {narrow || owner === undefined ? null : (
        <Text variant="meta" numberOfLines={1} style={styles.owner} testID="projects-owner">
          {ownerLabel(owners, owner)}
        </Text>
      )}
      <OwnerFace face={face} size={20} />
      {narrow || percent === null ? null : (
        <Text variant="meta" style={styles.owner} testID="projects-percent">
          {`${percent}%`}
        </Text>
      )}
      {updated === null ? null : (
        <Text variant="meta" style={styles.owner} accessibilityLabel={`Updated ${updated}`} testID="projects-updated">
          {updated}
        </Text>
      )}
    </View>
  );
}

function distinct(words: readonly string[]): string[] {
  return [...new Set(words)].sort((a, b) => a.localeCompare(b));
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { gap: space.x2 },
    toolbar: { flexDirection: "row", alignItems: "center", gap: space.x2, marginBottom: space.x2 },
    group: { gap: space.x1, marginBottom: space.x4 },
    empty: { paddingVertical: space.x3, color: colors.chromeMuted },
    emptyGroup: { paddingVertical: space.x3, paddingHorizontal: space.x3, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong },
    lifted: { opacity: 0.4 },
    trail: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x3, flexShrink: 0, marginLeft: "auto" as never },
    owner: { color: colors.text2, fontVariant: ["tabular-nums"] },
  });
