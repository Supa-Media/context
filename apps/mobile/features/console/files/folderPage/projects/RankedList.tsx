/**
 * The Projects List with the redesign on (the plan, step 6, 2026-12-05): the
 * projects in groups under a toolbar that filters them and says how they are
 * grouped. Each group head is `GroupHead` (the Board's own); each project is a
 * `FolderRow` called by its note's heading (its file name when it has none:
 * Steve Jobs, 2026-12-05) and ending in its health word, owner, percent and
 * "N days ago".
 *
 * A project is dragged by its row: grouped by priority, dropped anywhere in a
 * group it takes that group's priority; grouped otherwise, dropped on a head or
 * an empty group it changes that field (`dropPlans.ts` says which).
 * Under 880 wide the owner's name and the percent are dropped, and names take
 * two lines. Rows are drawn inside the page's `RowExtrasProvider`, which gives
 * them their status dot.
 *
 * Drawn as the approved mock (Dev2, 2026-12-06: "the project page looks
 * nothing like the mock"): count chips over the list (active, in progress,
 * to do, need attention, no priority; each one filters), then a table of
 * compact rows: its priority ("P1"; Dev, 2026-12-08, replacing the rank), the status mark, the short name, the health pill (On
 * track too), the owner, a bar and its percent, Updated ("today", "3d") and
 * Links (the pull requests the project's `prs:` line names).
 */

import type { FolderListSource } from "../../listBlock/model";
import { RowStep } from "./RowStep";
import { useCallback, useMemo, useRef, useState } from "react";
import { Linking, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Menu } from "../../../../design/components/Menu";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { FileEntry } from "../../types";
import { baseName } from "../../paths";
import { FolderRow } from "../../FolderRow";
import { GroupHead } from "../Board";
import { useCardDrag, useRowDrop, useColumnDrop } from "../boardDrag";
import type { Face } from "../Glyphs";
import type { OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import {
  areaLabelOf,
  filterProjects,
  groupProjects,
  healthOf,
  inQuick,
  NO_AREA,
  PRIORITY_GROUPS,
  priorityKey,
  projectName,
  quickCounts,
  type ProjectFilter,
  type ProjectGroup,
  type ProjectGroupBy,
  type ProjectQuick,
} from "./projectFilters";
import { planGroupDrop, runGroupDrop } from "./dropPlans";
import { prUrl, type PrWritten } from "./prState";
import { COLUMNS, RankedTrail, type ListDensity } from "./RankedTrail";
import { ownersOf, priorityOf, priorityWord } from "../taskProps";
import { projectAreaTag } from "../areas/areaProjects";

/** Under this many pixels a page is narrow: a phone's List, and a row's panel opens in place of it. */
export const NARROW_BELOW = 880;
/**
 * The List draws by its own width, not the page's (Dev2, 2026-12-07: with the panel open in a laptop window the
 * names were squeezed to nothing and "12 PRs" ran past the panel's rule): from `WIDE_FROM` the mock's full table,
 * from `MID_FROM` a row of priority, mark, name, a health dot, face, bar, Updated and Links, and under it the phone's row.
 */
export const WIDE_FROM = 760;
export const MID_FROM = 520;
export type { ListDensity };
export function densityOf(width: number): ListDensity {
  return width >= WIDE_FROM ? "wide" : width >= MID_FROM ? "mid" : "narrow";
}
/** A name's width at its widest; longer names wrap or are cut. */
export const NAME_WIDTH = 360;
export { COLUMNS };
/** A wide page's List keeps this much: its priority, mark and name, and the columns after it. */
export const RANKED_WIDTH = NAME_WIDTH + 620;
/** The panel beside the ranked List: the mock's narrow detail column, so the table keeps its columns. */
export const RANKED_PANEL_WIDTH = 380;

const GROUP_WORDS: Record<ProjectGroupBy, string> = { priority: "Priority", status: "Status", owner: "Owner", area: "Area" };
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
}

export function RankedList(props: RankedListProps) {
  const { items, rows, by, filter, onState, now, canWrite, pageWidth } = props;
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
  const [menu, setMenu] = useState<{ kind: "filter" | "group"; anchor: Anchor } | null>(null);
  const filtering = filter.owner.length + filter.status.length + filter.area.length > 0;
  const [quick, setQuick] = useState<ProjectQuick>("active");
  const doneWords = props.doneWords;
  const isDone = useCallback((status: string) => doneWords?.includes(status.toLowerCase()) === true, [doneWords]);
  const counts = useMemo(() => quickCounts(items, now, isDone), [items, now, isDone]);

  const visible = useMemo(
    () => filterProjects(items, filter).filter((item) => quick === "active" || inQuick(item, quick, now, isDone)),
    [items, filter, quick, now, isDone],
  );
  const groups = useMemo(() => {
    const found = groupProjects(visible, by, isDone);
    // A priority with nothing in it is still a group to drop on, in its place, when nothing is filtered out.
    if (by === "priority") {
      if (filtering || quick !== "active") return found;
      const present = new Map(found.map((group) => [group.key, group]));
      const priorities = PRIORITY_GROUPS.map((priority) => present.get(priorityKey(priority)) ?? { key: priorityKey(priority), label: priorityWord(priority), count: 0, items: [] as FolderItem[] });
      return [...priorities, ...found.filter((group) => !/^p[0-4]$/.test(group.key))];
    }
    // A status with nothing in it is still a column to drop on, when nothing is filtered out.
    if (by !== "status" || filtering || props.statusWords === undefined) return found;
    const present = new Set(found.map((group) => group.key));
    const empty = props.statusWords.filter((word) => !present.has(word)).map((word) => ({ key: word, label: word, count: 0, items: [] as FolderItem[] }));
    return [...found, ...empty];
  }, [visible, by, filtering, quick, isDone, props.statusWords]);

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

  // The approved mock's quiet count chips: the number in bold, the picked one in ink.
  const chips = counts.map((each) => (
    <Pill
      key={each.quick}
      selected={each.quick === quick}
      onPress={() => setQuick(each.quick === quick ? "active" : each.quick)}
      accessibilityLabel={each.label}
      testID={`projects-count-${each.quick}`}
    >
      <Text variant="pill">{String(each.count)}</Text>
      <Text variant="meta" style={each.quick === quick ? styles.chipWordsPicked : styles.chipWords}>{` ${each.label.slice(String(each.count).length + 1)}`}</Text>
    </Pill>
  ));
  const tools = (
    <View style={styles.tools}>
      <Anchored label="Filter" filtering={filtering} onOpen={(anchor) => setMenu({ kind: "filter", anchor })} testID="projects-filter" />
      <Anchored label={`Group: ${GROUP_WORDS[by]}`} filtering={false} onOpen={(anchor) => setMenu({ kind: "group", anchor })} testID="projects-group" />
    </View>
  );

  return (
    <View style={styles.list} onLayout={(event) => setDrawn(Math.round(event.nativeEvent.layout.width))} testID="projects-ranked">
      <View style={styles.toolbar} testID="projects-toolbar">
        {density !== "mid" ? (
          // Wide and on a phone the chips wrap, as the mock draws them (#418).
          <View style={styles.chips} testID="projects-counts">
            {chips}
          </View>
        ) : (
          // Beside an open panel the chips keep one line and scroll sideways, so the List's first row stays put.
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipLine} testID="projects-counts">
            {chips}
          </ScrollView>
        )}
        {wide ? tools : null}
      </View>
      <View style={[styles.caption, !wide && styles.captionNarrow]} testID="projects-caption">
        <Text variant="meta" style={[styles.captionText, styles.captionLead]} numberOfLines={1}>
          {by === "priority"
            ? !wide
              ? "Sorted by priority"
              : "Sorted by priority · health from updated date and status"
            : `Grouped by ${GROUP_WORDS[by].toLowerCase()}${!wide ? "" : " · health from updated date and status"}`}
        </Text>
        {/* Short of the table's width Filter and Group sit at the end of this line, so the chips keep theirs. */}
        {!wide ? (
          tools
        ) : (
          <Text variant="meta" style={styles.captionText} numberOfLines={1}>
            Priority · Health · Owner · Done · Updated · Links
          </Text>
        )}
      </View>
      {links === null ? null : (
        <Menu
          items={links.refs.map((ref, at) => ({
            id: String(at),
            label: `#${ref.number}${ref.written === "" ? "" : `  ${ref.written}`}`,
            // The repository only where they differ; one with none known opens the project instead.
            ...(ref.repo === null ? { detail: "Open the project" } : new Set(links.refs.map((each) => each.repo)).size > 1 ? { detail: ref.repo.split("/")[1]! } : {}),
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
        const groupDrop = canDrop ? (path: string) => drop(path, group, true, false) : undefined;
        // An empty priority's head is its drop place: no dashed box under it (the design, 2026-12-08).
        const quietEmpty = by === "priority" && group.items.length === 0;
        return (
          <View key={group.key || "none"} style={[styles.group, quietEmpty && styles.groupQuiet]} testID="projects-group-block">
            <GroupHead caps label={group.label} count={group.count} {...(groupDrop === undefined ? {} : { onDrop: groupDrop })} testID="projects-group-head" />
            {quietEmpty ? null : group.items.length === 0 ? (
              <EmptyGroup
                canWrite={canDrop}
                onDrop={(path) => drop(path, group, false, true)}
                color={colors.chromeMuted}
              />
            ) : (
              group.items.map((item) => (
                <RankedRow
                  key={item.path}
                  item={item}
                  row={rowOf.get(item.path) ?? fallbackRow(item)}
                  now={now}
                  density={density}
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

function Anchored({ label, filtering, onOpen, testID }: { label: string; filtering: boolean; onOpen: (anchor: Anchor) => void; testID: string }) {
  const ref = useRef<View>(null);
  return (
    <View ref={ref}>
      <Button
        label={label}
        kind="quiet"
        size="sm"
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
  const trail = <RankedTrail item={item} now={now} density={density} repos={repos} {...(sheet === undefined ? {} : { sheet })} onLinks={onLinks} done={done} faceOf={faceOf} owners={owners} />;
  // A phone row is the mock's priority, name, face, bar and percent. No coloured attention dot in the ring's slot
  // (the owner, 2026-12-08): the status word rides in the trail instead, and the slot stays empty so the name has room.
  const glyph = !narrow ? undefined : null;
  // On a phone the health word with its pencil mark takes the row's second line, so the name never gives way to it
  // (guide section 5: a row drops its least important part first). On track says nothing.
  const health = healthOf(item, now);
  const healthLine =
    !narrow || done || health.tone === "ok" ? null : (
      <View style={styles.healthLine}>
        <Pill tone={health.tone} numberOfLines={1} testID="projects-health">
          {health.label}
        </Pill>
      </View>
    );
  // Its priority leads the row: "P0" in ink, the others muted, a dash for none (the design, 2026-12-08).
  const priority = priorityOf(item.properties);
  const lead = (
    <Text variant="meta" style={[styles.priority, priority === 0 && styles.priorityTop]} accessibilityLabel={priorityWord(priority)} testID="projects-priority">
      {priority === null ? "–" : priorityWord(priority)}
    </Text>
  );
  return (
    <View ref={card as never} style={[styles.rowLine, open && styles.rowOpen, lifted && styles.lifted]} testID={open ? "projects-row-open" : "projects-row"}>
      <View ref={rowDrop as never}>
        <FolderRow
          row={row}
          onSelect={() => onOpen(item)}
          trail={trail}
          title={projectName(item)}
          lead={lead}
          {...(lifecycleSource === undefined || narrow ? {} : { titleAfter: <RowStep source={lifecycleSource} project={item.path} kind={item.kind} /> })}
          {...(narrow ? { glyph } : density === "wide" ? { nameWidth: NAME_WIDTH } : {})}
        />
        {healthLine}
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
    chips: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, flexGrow: 1, flexShrink: 1, maxWidth: "100%" },
    tools: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    caption: { flexDirection: "row", justifyContent: "space-between", gap: space.x3, marginBottom: space.x2 },
    captionText: { color: colors.chromeMuted },
    group: { marginBottom: space.x4 },
    /** An empty priority: its head alone, closer to the next. */
    groupQuiet: { marginBottom: space.x2 },
    rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    // Under the name: the priority's 28 and the row's gaps before it, less the words' own 4 of room for the mark.
    healthLine: { paddingLeft: 56, marginTop: -space.x2, paddingBottom: space.x2 },
    rowOpen: { backgroundColor: colors.surface3 },
    priority: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    priorityTop: { color: colors.text, fontWeight: "600" },
    empty: { paddingVertical: space.x3, color: colors.chromeMuted },
    emptyGroup: { paddingVertical: space.x3, paddingHorizontal: space.x3, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong },
    lifted: { opacity: 0.4 },
    chipScroll: { flexGrow: 0, flexShrink: 1, maxWidth: "100%" },
    chipLine: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    chipWords: { color: colors.text2 },
    chipWordsPicked: { color: colors.text },
    captionNarrow: { alignItems: "center", marginBottom: 0 },
    captionLead: { flexShrink: 1 },
  });
