/**
 * The Projects List with the redesign on (the plan, step 6, 2026-12-05): the
 * projects in groups under a toolbar that filters them and says how they are
 * grouped. Each group head is `GroupHead` (the Board's own); each project is a
 * `FolderRow` called by its note's heading (its file name when it has none:
 * Steve Jobs, 2026-12-05) and ending in its health words, owner and
 * assignee.
 *
 * A project is dragged by its row: grouped by priority, dropped anywhere in a
 * group it takes that group's priority; grouped otherwise, dropped on a head or
 * an empty group it changes that field (`dropPlans.ts` says which).
 * Under 880 wide the owner's name is dropped, and names take two lines. The
 * List draws no status mark, progress bar or percent (the approved mock, 2026-12-09):
 * the step words and the health words say where each project stands.
 *
 * Drawn as the approved mock (Dev2, 2026-12-06: "the project page looks
 * nothing like the mock"): count chips over the list (active, in progress,
 * to do, need attention, no priority; each one filters), then a table of
 * compact rows: its priority (P0 and P1 only), the short name, its health
 * words (the Board card's, `cardStatus`), the owner, the assignee (in
 * place of the mock's Updated: Dev2, 2026-12-26) and Links (the pull requests the project's `prs:` line names).
 */

import type { FolderListSource } from "../../listBlock/model";
import { RowStep } from "./RowStep";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Linking, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { nextSort, TableHead, type Sorted } from "../../../../design/components/Table";
import { ListGroup, ListRow } from "../../../../design/components/ListRow";
import { SideScroll } from "../../../../design/components/SideScroll";
import { Menu } from "../../../../design/components/Menu";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { SwipeChoice } from "../../../../design/components/sketch/SwipeChoice";
import { StatusWords, type StatusTone } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { FileEntry } from "../../types";
import { baseName } from "../../paths";
import { FolderRow } from "../../FolderRow";
import { GroupHead } from "../Board";
import { useCardDrag, useRowDrop, useColumnDrop } from "../boardDrag";
import type { Face } from "../Glyphs";
import { ownerLabel, type OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import {
  areaLabelOf,
  filterProjects,
  foldLowPriorities,
  formatStatusLabel,
  groupProjects,
  healthOf,
  inQuick,
  NO_AREA,
  NO_FILTER,
  PRIORITY_GROUPS,
  priorityKey,
  projectName,
  quickCounts,
  type ProjectFilter,
  type ProjectGroup,
  type ProjectGroupBy,
  type ProjectQuick,
} from "./projectFilters";
import type { LeadChart } from "./projectLeads";
import { EVERYONE, useProjectLead } from "./useProjectLead";
import { useDerivedProjectItems } from "./useDerivedProjectItems";
import { planGroupDrop, runGroupDrop } from "./dropPlans";
import { prUrl, type PrWritten } from "./prState";
import { COLUMNS, MID_NAME_MIN, RANKED_COLUMNS, RankedLinks, RankedTrail, type ListDensity } from "./RankedTrail";
import { assigneeOf, ownersOf, priorityOf, priorityWord } from "../taskProps";
import { projectAreaTag } from "../areas/areaProjects";
import { useCardLifecycle, type CardLifecycle } from "./CardSteps";
import { cardStatus } from "./cardStatus";

/** Under this many pixels a page is narrow: a phone's List, and a row's panel opens in place of it. */
export const NARROW_BELOW = 880;
/**
 * The List draws by its own width, not the page's (Dev2, 2026-12-07: with the panel open in a laptop window the
 * names were squeezed to nothing and "12 PRs" ran past the panel's rule): from `WIDE_FROM` the mock's full table,
 * from `MID_FROM` a row of priority, name, health words and the owner's and assignee's faces, and under it the phone's row.
 */
export const WIDE_FROM = 760;
export const MID_FROM = 520;
export type { ListDensity };
export function densityOf(width: number): ListDensity {
  return width >= WIDE_FROM ? "wide" : width >= MID_FROM ? "mid" : "narrow";
}
/** A name's width at its widest; longer names wrap or are cut. */
export const NAME_WIDTH = 360;
/** The widest a row's status word is drawn. */
export const STATUS_MAX = 160;
export { COLUMNS };
/** A wide page's List keeps this much: its priority and name, and the columns after it. */
export const RANKED_WIDTH = NAME_WIDTH + 620;
/** The panel beside the ranked List: the mock's narrow detail column, so the table keeps its columns. */
export const RANKED_PANEL_WIDTH = 380;

const GROUP_WORDS: Record<ProjectGroupBy, string> = { priority: "Priority", status: "Status", owner: "Owner", area: "Area" };
const MENU_TITLES = { lead: "Lead", filter: "Filter", group: "Group" } as const;
const BYS: readonly ProjectGroupBy[] = ["priority", "status", "owner", "area"];

export interface RankedListProps {
  /** Every project in the folder (the Backlog folder left out); the filter narrows them here. */
  readonly items: readonly FolderItem[];
  /** The listing's own rows, by path; a project with no row here is drawn from its item. */
  readonly rows: readonly FileEntry[];
  readonly by: ProjectGroupBy;
  readonly filter: ProjectFilter;
  readonly onState: (next: { by: ProjectGroupBy; filter: ProjectFilter }) => void;
  readonly now: number;
  readonly owners?: OwnerChoice;
  readonly faceOf?: (owner: string) => Face;
  /** Whether this somebody may write: a drop and a write are offered only then. */
  readonly canWrite: boolean;
  /** A field change: the page's `choose` (priority, status, owner or area). */
  readonly write: ((item: FolderItem, key: string, value: string | null) => void) | null;
  readonly onOpen: (item: FolderItem) => void;
  /** The page's width, 0 before it is measured (the window's width stands in). */
  readonly pageWidth: number;
  /** Every status word the folder's list has, so a status with nothing in it is still a drop place. */
  readonly statusWords?: readonly string[];
  /** The folder's finished status words, lowercase: a finished project sits under "Finished", whatever its priority. */
  readonly doneWords?: readonly string[];
  /** The project open in the panel beside the list, drawn as the chosen row; null for none. */
  readonly openPath?: string | null;
  /** A toast with no undo: a refused drop's words. */
  readonly say?: (message: string) => void;
  /** The Projects folder's `repos:` line (`reposOf`): the repositories the team's "context#371" short form is read in. */
  readonly repos?: readonly string[];
  /** Where each project's lifecycle.csv is read, for the open step after its name (`RowStep`); none, no step words. */
  readonly lifecycleSource?: FolderListSource;
  /** The pull requests sheet's index by project id (`sheetPrs.ts`), so a row counts what its panel lists. */
  readonly sheet?: ReadonlyMap<string, readonly PrWritten[]>;
  /** The org chart the Lead menu is made from (`projectLeads.ts`); null or absent, there is no menu. */
  readonly leadChart?: LeadChart | null;
}

export function RankedList(props: RankedListProps) {
  const { items: rawItems, rows, by, filter, onState, now, canWrite, pageWidth } = props;
  const everyItem = useDerivedProjectItems(rawItems, props.lifecycleSource);
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const screen = useWindowDimensions();
  // Its own width once drawn: a panel beside it takes some of the page (`densityOf`).
  const [drawn, setDrawn] = useState(0);
  // A narrow page (under 880, where a row's panel opens in place of the List) never draws the full table.
  const page = pageWidth > 0 ? pageWidth : screen.width;
  const measured = densityOf(drawn > 0 ? drawn : page);
  const density: ListDensity = measured === "wide" && page < NARROW_BELOW ? "mid" : measured;
  const wide = density === "wide";
  const [links, setLinks] = useState<{ item: FolderItem; refs: PrWritten[]; anchor: Anchor } | null>(null);
  const repos = props.repos;
  // A column's name sorts inside each group; the third press goes back to the list's own order.
  const [sorted, setSorted] = useState<Sorted | null>(null);
  const sortBy = (key: string) => setSorted(sorted?.key === key && sorted.dir === "desc" ? null : nextSort(sorted, key));
  const [menu, setMenu] = useState<{ kind: "lead" | "filter" | "group"; anchor: Anchor } | null>(null);
  const filtering = filter.owner.length + filter.status.length + filter.area.length > 0;
  const [quick, setQuick] = useState<ProjectQuick>("active");
  const doneWords = props.doneWords;
  const isDone = useCallback((status: string) => doneWords?.includes(status.toLowerCase()) === true, [doneWords]);
  const { items, lead, leadItems } = useProjectLead({ items: everyItem, chart: props.leadChart ?? null, picked: filter.lead, isDone, owners: props.owners });
  // One lead's projects are a narrowed list too: its empty priorities are not drawn as drop places.
  const narrowed = filtering || lead !== null;
  const counts = useMemo(() => quickCounts(items, now, isDone), [items, now, isDone]);

  const visible = useMemo(
    () => filterProjects(items, filter).filter((item) => quick === "active" || inQuick(item, quick, now, isDone)),
    [items, filter, quick, now, isDone],
  );
  const allGroups = useMemo(() => {
    const found = groupProjects(visible, by, isDone);
    // A priority with nothing in it is still a group to drop on, in its place, when nothing is filtered out.
    if (by === "priority") {
      if (narrowed || quick !== "active") return found;
      const present = new Map(found.map((group) => [group.key, group]));
      const priorities = PRIORITY_GROUPS.map(
        (priority) => present.get(priorityKey(priority)) ?? { key: priorityKey(priority), label: priorityWord(priority), count: 0, items: [] as FolderItem[] },
      );
      return [...priorities, ...found.filter((group) => !/^p[0-4]$/.test(group.key))];
    }
    // A status with nothing in it is still a column to drop on, when nothing is filtered out.
    if (by !== "status" || narrowed || props.statusWords === undefined) return found;
    const present = new Set(found.map((group) => group.key));
    const empty = props.statusWords.filter((word) => !present.has(word)).map((word) => ({ key: word, label: word, count: 0, items: [] as FolderItem[] }));
    return [...found, ...empty];
  }, [visible, by, narrowed, quick, isDone, props.statusWords]);
  // A phone names P0 and P1 only; later priorities fold under one "Other" head (the approved mock, 2026-12-09).
  const groups = useMemo(() => (by === "priority" && density === "narrow" ? foldLowPriorities(allGroups) : allGroups), [allGroups, by, density]);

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

  const canDrop = canWrite && props.write !== null;
  const drop = (path: string, group: ProjectGroup<FolderItem>, onHeader: boolean, groupEmpty: boolean) =>
    runGroupDrop(planGroupDrop({ by, items, dragged: path, group: group.key, onHeader, groupEmpty, write: writeOf(group, by) }, isDone), {
      write: props.write,
      say: props.say ?? null,
    });

  const menuItems =
    menu === null
      ? []
      : menu.kind === "lead"
        ? leadItems
        : menu.kind === "group"
        ? BYS.map((each) => ({ id: `by:${each}`, label: GROUP_WORDS[each], checked: each === by }))
        : [
            ...ownerOptions.map((owner) => ({ id: `owner:${owner}`, label: owner, checked: filter.owner.includes(owner) })),
            ...statusOptions.map((status) => ({ id: `status:${status}`, label: status, checked: filter.status.includes(status) })),
            ...areaOptions.map((area) => ({ id: `area:${area}`, label: area, checked: filter.area.includes(area) })),
          ];

  const pick = (id: string) => {
    if (menu?.kind === "lead") {
      const { lead: _was, ...rest } = filter;
      setFilter(id === EVERYONE ? rest : { ...rest, lead: id });
      return;
    }
    if (menu?.kind === "group") {
      onState({ by: id.slice(3) as ProjectGroupBy, filter });
      return;
    }
    const [kind, ...rest] = id.split(":");
    const value = rest.join(":");
    if (kind === "owner" || kind === "status" || kind === "area") toggle(kind, value);
  };

  // The quick filters as words, the pick swiped with the highlighter (the UI/UX guide, section 3: SwipeChoice; no capsule chips).
  const chips = counts.map((each) => (
    <SwipeChoice
      key={each.quick}
      label={each.label}
      on={each.quick === quick}
      onPress={() => setQuick(each.quick === quick ? "active" : each.quick)}
      accessibilityLabel={each.label}
      testID={`projects-count-${each.quick}`}
    />
  ));
  const tools = (
    <View style={styles.tools}>
      {leadItems.length === 0 ? null : (
        <Anchored label={`Lead: ${lead ?? "Everyone"}`} filtering={lead !== null} open={menu?.kind === "lead"} onOpen={(anchor) => setMenu({ kind: "lead", anchor })} testID="projects-lead" />
      )}
      <Anchored label="Filter" filtering={filtering} open={menu?.kind === "filter"} onOpen={(anchor) => setMenu({ kind: "filter", anchor })} testID="projects-filter" />
      <Anchored label={`Group: ${GROUP_WORDS[by]}`} filtering={false} open={menu?.kind === "group"} onOpen={(anchor) => setMenu({ kind: "group", anchor })} testID="projects-group" />
    </View>
  );

  return (
    <View style={styles.list} onLayout={(event) => setDrawn(Math.round(event.nativeEvent.layout.width))} testID="projects-ranked">
      <View style={styles.toolbar} testID="projects-toolbar">
        {wide ? (
          // Wide, the chips have the room to sit on one line as they are (#418).
          <View style={styles.chips} testID="projects-counts">
            {chips}
          </View>
        ) : (
          // Beside an open panel and on a phone the chips keep one line and scroll sideways with
          // the edge fade, never wrapping (UI guide call 4 A), so the List's first row stays put.
          <SideScroll style={styles.chipScroll} contentContainerStyle={styles.chipLine} testID="projects-counts">
            {chips}
          </SideScroll>
        )}
        {wide ? tools : null}
      </View>
      {/* Short of the table's width Filter and Group take a line of their own, so the chips keep theirs. */}
      {wide ? null : <View style={styles.toolsAlone}>{tools}</View>}
      {wide && groups.length > 0 ? <TableHead plain inset={0} columns={RANKED_COLUMNS} {...(sorted === null ? {} : { sorted })} onSort={sortBy} testID="projects-columns" sortTestID="projects-sort" /> : null}
      {links === null ? null : (
        <Menu
          items={links.refs.map((ref, at) => ({
            id: String(at),
            label: `#${ref.number}${ref.written === "" ? "" : `  ${ref.written}`}`,
            // The repository only where they differ; one with none known opens the project instead.
            ...(ref.repo === null
              ? { detail: "Open the project" }
              : new Set(links.refs.map((each) => each.repo)).size > 1
                ? { detail: ref.repo.split("/")[1]! }
                : {}),
          }))}
          anchor={links.anchor}
          title="Pull requests"
          onSelect={(id: string) => {
            const ref = links.refs[Number(id)];
            const url = ref === undefined ? null : prUrl(ref);
            if (url !== null) void Linking.openURL(url).catch(() => {});
            else props.onOpen(links.item);
            setLinks(null);
          }}
          onDismiss={() => setLinks(null)}
        />
      )}
      {menu === null ? null : (
        <Menu
          items={menuItems}
          anchor={menu.anchor}
          title={MENU_TITLES[menu.kind]}
          onSelect={(id: string) => {
            pick(id);
            setMenu(null);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
      {groups.length === 0 ? (
        <View style={styles.empty}>
          <Text variant="meta" style={styles.emptyWords} testID="projects-empty">
            Nothing matches the filter.
          </Text>
          <View style={styles.emptyWay}>
            <TextLink
              label="Show every project"
              tone="quiet"
              onPress={() => {
                setQuick("active");
                setFilter(NO_FILTER);
              }}
              testID="projects-show-all"
            />
          </View>
        </View>
      ) : null}
      {groups.map((group) => {
        const groupDrop = canDrop ? (path: string) => drop(path, group, true, false) : undefined;
        // An empty priority's head is its drop place: no dashed box under it (the design, 2026-12-08).
        const quietEmpty = by === "priority" && group.items.length === 0;
        return (
          <View key={group.key || "none"} style={[styles.group, quietEmpty && styles.groupQuiet]} testID="projects-group-block">
            <GroupHead caps label={group.label} count={group.count} {...(groupDrop === undefined ? {} : { onDrop: groupDrop })} testID="projects-group-head" />
            {quietEmpty ? null : group.items.length === 0 ? (
              <EmptyGroup canWrite={canDrop} onDrop={(path) => drop(path, group, false, true)} color={colors.chromeMuted} />
            ) : (
              <RowsBox phone={density === "narrow"}>
              {sortedItems(group.items, wide ? sorted : null, now).map((item) => (
                <RankedRow
                  key={item.path}
                  item={item}
                  row={rowOf.get(item.path) ?? fallbackRow(item)}
                  now={now}
                  density={density}
                  groupedByPriority={by === "priority"}
                  repos={repos}
                  {...(props.lifecycleSource === undefined ? {} : { lifecycleSource: props.lifecycleSource })}
                  {...(props.sheet === undefined ? {} : { sheet: props.sheet })}
                  onLinks={(refs, anchor) => {
                    // One pull request opens on GitHub at once; several ask which (a project with none known opens the panel).
                    const url = refs.length === 1 ? prUrl(refs[0]!) : null;
                    if (url !== null) void Linking.openURL(url).catch(() => {});
                    else setLinks({ item, refs, anchor });
                  }}
                  done={isDone(item.status)}
                  open={props.openPath === item.path}
                  canWrite={canDrop}
                  faceOf={props.faceOf}
                  owners={props.owners}
                  onOpen={props.onOpen}
                  onDrop={(path) => drop(path, group, false, false)}
                />
              ))}
              </RowsBox>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** A phone's rows are the app's list; a table's rows draw their own lines. */
function RowsBox({ phone, children }: { phone: boolean; children: ReactNode }) {
  return phone ? <ListGroup>{children}</ListGroup> : children;
}

const HEALTH_ORDER = { crit: 0, warn: 1, ok: 2 } as const;

/** A group's projects by the column that was pressed; without one, in the list's own order. A project with nothing in that column comes last. */
export function sortedItems(items: readonly FolderItem[], sorted: Sorted | null, now: number): readonly FolderItem[] {
  if (sorted === null) return items;
  const of = (item: FolderItem): string | number | null =>
    sorted.key === "name"
      ? projectName(item).toLowerCase()
      : sorted.key === "owner"
        ? (ownersOf(item.properties)[0]?.toLowerCase() ?? null)
        : sorted.key === "assignee"
          ? (assigneeOf(item.properties)?.toLowerCase() ?? null)
          : HEALTH_ORDER[healthOf(item, now).tone];
  const way = sorted.dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = of(a);
    const y = of(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return way * (typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : Number(x) - Number(y));
  });
}

const HEALTH_TONE: Record<ReturnType<typeof healthOf>["tone"], StatusTone> = { ok: "track", warn: "waiting", crit: "blocked" };

/**
 * A row's health words, the Board card's (`cardStatus`, from the project's own lifecycle; a folder's copy above it says
 * Not started). With no lifecycle source to read, today's `healthOf` words in the same tones. A done project says Done.
 */
export function healthWordsOf(
  item: FolderItem,
  now: number,
  done: boolean,
  lifecycleSource: FolderListSource | undefined,
  lifecycle: CardLifecycle | null,
): { tone: StatusTone; words: string } {
  if (done) return { tone: "done", words: "Done" };
  if (lifecycleSource === undefined) {
    const health = healthOf(item, now);
    return { tone: HEALTH_TONE[health.tone], words: health.label };
  }
  return cardStatus(lifecycle?.own === true ? lifecycle.steps : null, done);
}

/** The write a field change makes for a group: its status word, its owner, or its area folder; null to clear. */
function writeOf(group: ProjectGroup<FolderItem>, by: ProjectGroupBy): string | null {
  if (by === "priority") return group.key === "none" ? null : group.key;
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

function Anchored({ label, filtering, open, onOpen, testID }: { label: string; filtering: boolean; open: boolean; onOpen: (anchor: Anchor) => void; testID: string }) {
  const ref = useRef<View>(null);
  return (
    <View ref={ref}>
      <Button
        label={label}
        kind="quiet"
        size="sm"
        hasPopup="menu"
        expanded={open}
        trailing={filtering ? <Text variant="meta">•</Text> : undefined}
        onPress={() => ref.current?.measureInWindow((x, y, width, height) => onOpen({ x, y, width, height }))}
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
  density,
  groupedByPriority = false,
  repos,
  lifecycleSource,
  sheet,
  onLinks,
  done,
  open,
  canWrite,
  faceOf,
  owners,
  onOpen,
  onDrop,
}: {
  item: FolderItem;
  row: FileEntry;
  now: number;
  density: ListDensity;
  /** Grouped by priority, the group head already says it: the row draws none. */
  groupedByPriority?: boolean;
  repos: readonly string[] | undefined;
  lifecycleSource?: FolderListSource;
  sheet?: ReadonlyMap<string, readonly PrWritten[]>;
  /** "N PRs" pressed, at that point of the window. */
  onLinks: (refs: PrWritten[], anchor: Anchor) => void;
  /** A finished project: it carries no health, since nothing is late about work that is done. */
  done: boolean;
  open: boolean;
  canWrite: boolean;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
  onOpen: (item: FolderItem) => void;
  onDrop: (path: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [lifted, setLifted] = useState(false);
  const card = useCardDrag({ path: item.path, enabled: canWrite, onStart: () => setLifted(true), onEnd: () => setLifted(false) });
  const rowDrop = useRowDrop({ enabled: canWrite, onOver: () => undefined, onDrop: () => onDrop(item.path) });
  const narrow = density === "narrow";
  // The health words, the Board card's (`healthWordsOf`); the trail draws them at its own density.
  const lifecycle = useCardLifecycle(lifecycleSource, item.path, item.kind);
  const health = healthWordsOf(item, now, done, lifecycleSource, lifecycle);
  const trail = (
    <RankedTrail
      item={item}
      density={density}
      done={done}
      health={health}
      faceOf={faceOf}
      owners={owners}
    />
  );
  // Its priority leads the row, but only P0 and P1 are drawn (the approved mock: priority only where it matters), and none
  // when the list is grouped by priority (the group head says it); the cell keeps its width.
  const priority = priorityOf(item.properties);
  const shown = !groupedByPriority && (priority === 0 || priority === 1) ? priorityWord(priority) : "";
  const lead = (
    <Text
      variant="meta"
      style={[styles.priority, priority === 0 && styles.priorityTop]}
      {...(shown === "" ? {} : { accessibilityLabel: shown })}
      testID="projects-priority"
    >
      {shown}
    </Text>
  );
  // In Priority grouping, show the derived status label on every row so Verifying and Finished are visible
  // without switching to Group: Status (Steve Jobs, t_iict, 2026-12-19).
  const statusLabel = groupedByPriority ? formatStatusLabel(item.status) : "";
  const showStep = lifecycleSource !== undefined && !narrow;
  const titleAfter =
    statusLabel !== "" || showStep ? (
      <>
        {statusLabel !== "" ? (
          <Text variant="meta" style={styles.statusLabel} numberOfLines={1} testID="projects-status">
            {statusLabel}
          </Text>
        ) : null}
        {showStep ? <RowStep source={lifecycleSource} project={item.path} kind={item.kind} status={item.status} /> : null}
      </>
    ) : undefined;
  // Said whole, since the row is one button: where it stands, whose it is and whose turn it is.
  const owner = ownersOf(item.properties)[0];
  const assignee = assigneeOf(item.properties);
  const spoken = [projectName(item), statusLabel, done && statusLabel !== "" ? "" : health.words, owner === undefined ? "" : ownerLabel(owners, owner), assignee === undefined ? "" : `assigned to ${ownerLabel(owners, assignee)}`]
    .filter((each) => each !== "")
    .join(", ");
  return (
    <View ref={card as never} style={lifted && styles.lifted} testID={open ? "projects-row-open" : "projects-row"}>
      <View ref={rowDrop as never} style={!narrow && styles.ruled}>
        {narrow ? (
          // A phone's row is the app's own: the name, where it stands under it, and whose it is.
          <ListRow
            icon={row.kind === "folder" ? "folder" : "file"}
            title={projectName(item)}
            sub={
              <StatusWords tone={health.tone} variant="treeMeta" numberOfLines={1} testID="projects-health">
                {statusLabel === "" ? (
                  health.words
                ) : (
                  <>
                    {done ? "" : `${health.words} · `}
                    <Text variant="meta" testID="projects-status">
                      {statusLabel}
                    </Text>
                  </>
                )}
              </StatusWords>
            }
            side={trail}
            picked={open}
            label={spoken}
            onPress={() => onOpen(item)}
            testID="folder-row"
          />
        ) : (
          <FolderRow
            row={row}
            onSelect={() => onOpen(item)}
            trail={trail}
            title={projectName(item)}
            here={open}
            // No mark before the name (the approved mock, 2026-12-09): its priority, only where the groups do not say it.
            lead={groupedByPriority ? null : lead}
            {...(titleAfter === undefined ? {} : { titleAfter })}
            glyph={null}
            {...(density === "mid" ? { nameMinWidth: MID_NAME_MIN } : {})}
            spoken={spoken}
          />
        )}
        {density === "wide" ? <RankedLinks item={item} repos={repos} {...(sheet === undefined ? {} : { sheet })} onLinks={onLinks} /> : null}
      </View>
    </View>
  );
}

function distinct(words: readonly string[]): string[] {
  return [...new Set(words)].sort((a, b) => a.localeCompare(b));
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { gap: space.x2 },
    toolbar: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
    // The choices carry 6 of their own room for the highlighter; the first word still starts on the title's line.
    chips: { marginLeft: -6, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, flexGrow: 1, flexShrink: 1, maxWidth: "100%" },
    // Wraps: a lead's long name on a phone sends Group to a line of its own rather than off the edge.
    tools: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
    /** Short of the table there is no row of names between the filters and the first group. */
    toolsAlone: { marginBottom: space.x2 },
    group: { marginBottom: space.x4 },
    /** An empty priority: its head alone, closer to the next. */
    groupQuiet: { marginBottom: space.x2 },
    /* The line between two rows of a table. */
    ruled: { borderBottomWidth: 1, borderBottomColor: colors.line },
    priority: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    priorityTop: { color: colors.text, fontWeight: "600" },
    empty: { paddingVertical: space.x3 },
    // A row, so the link starts at the words' left edge.
    emptyWay: { flexDirection: "row" },
    emptyWords: { color: colors.chromeMuted },
    emptyGroup: {
      paddingVertical: space.x3,
      paddingHorizontal: space.x3,
      borderRadius: radii.md,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.lineStrong,
    },
    lifted: { opacity: 0.4 },
    // The scroll cuts what is past its edges, so it holds the room a thumb has round a word.
    chipScroll: { marginLeft: -6, marginVertical: -7, flexGrow: 0, flexShrink: 1, maxWidth: "100%" },
    chipLine: { paddingVertical: 7, flexDirection: "row", alignItems: "center", gap: space.x2 },
    // Always whole: beside a long name the step goes first (`RowStep`), then the name is cut, and never this (A-H27).
    // Up to a width no usual status reaches: a sentence written as a status ends in "…" and leaves the name its room (A-P40).
    statusLabel: { color: colors.chromeMuted, flexShrink: 0, maxWidth: STATUS_MAX },
  });
