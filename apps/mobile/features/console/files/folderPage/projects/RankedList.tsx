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
 *
 * Drawn as the approved mock (Dev2, 2026-12-06: "the project page looks
 * nothing like the mock"): count chips over the list (active, in progress,
 * to do, need attention, not ranked; each one filters), then a table of
 * compact rows: "#3", the status mark, the short name, the health pill (On
 * track too), the owner, a bar and its percent, Updated ("today", "3d") and
 * Links (the pull requests the project's `prs:` line names).
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Menu } from "../../../../design/components/Menu";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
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
import { ProgressMeter } from "../ProgressMeter";
import {
  areaLabelOf,
  daysAgo,
  daysBetween,
  filterProjects,
  groupProjects,
  healthOf,
  inQuick,
  NO_AREA,
  projectName,
  prsOf,
  quickCounts,
  shortAgo,
  STALE_DAYS,
  type ProjectFilter,
  type ProjectGroup,
  type ProjectGroupBy,
  type ProjectQuick,
} from "./projectFilters";
import { planGroupDrop, type GroupDropPlan } from "./dropPlans";
import { botRankChange, rankUndoPlan, undoneRank } from "./rankMoves";
import { wroteMessage } from "../tasks/taskEdits";
import { percentOf, ownersOf, rankOf } from "../taskProps";
import type { Planned } from "../tasks/taskWrites";
import { projectAreaTag } from "../areas/areaProjects";
import { alreadyHeld, approvedMessage, approvePlans, changeWords, sameAsk, settleAfterWrite, declinedMessage, proposalCount, proposalFor, settleProblem, type AgentProposal } from "./agentProposals";
import { ProposalAsk } from "./ProposalAsk";
import type { ProposalsView } from "./useAgentProposals";

/** Under this many pixels a list is narrow: two-line names, no owner name, no percent. */
export const NARROW_BELOW = 880;
/** A name's width at its widest; longer names wrap or are cut. */
export const NAME_WIDTH = 360;
/** The table's columns after the name, as the mock lays them out: health, owner, done, updated, links. */
export const COLUMNS = { health: 116, owner: 128, done: 128, updated: 44, links: 52 } as const;
/** A wide page's List keeps this much: its rank, mark and name, and the columns after it. */
export const RANKED_WIDTH = NAME_WIDTH + 620;
/** The panel beside the ranked List: the mock's narrow detail column, so the table keeps its columns. */
export const RANKED_PANEL_WIDTH = 380;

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
  /** The project open in the panel beside the list, drawn as the chosen row; null for none. */
  readonly openPath?: string | null;
  /** Agents' pending changes, behind `projects.agent-proposals` (`useAgentProposals`); null or absent with it off. */
  readonly proposals?: ProposalsView | null;
  /** A toast with no undo: a decline's answer. */
  readonly say?: (message: string) => void;
}

export function RankedList(props: RankedListProps) {
  const { items, rows, by, filter, onState, now, canWrite, pageWidth } = props;
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const screen = useWindowDimensions();
  const narrow = (pageWidth > 0 ? pageWidth : screen.width) < NARROW_BELOW;
  const [menu, setMenu] = useState<{ kind: "filter" | "group"; x: number; y: number } | null>(null);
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

  /**
   * Approve (Bug Basher, 2026-12-06): checked still waiting, written as a person's change with its undo, and only then
   * marked approved, so a write that fails leaves the proposal waiting rather than approved on an unchanged note.
   */
  const approve = async (item: FolderItem, proposal: AgentProposal) => {
    const view = props.proposals;
    const performMany = props.performMany;
    if (view == null || performMany == null) return;
    const fresh = await view.stillPending(proposal);
    if (fresh === false || fresh === null) {
      void performMany([{ ok: false, problem: settleProblem(fresh === false ? "answered" : "failed") }], () => "");
      return;
    }
    // A newer proposal merged into this one since the row was drawn: approve only what the person saw (Bug Basher).
    if (!sameAsk(fresh, proposal)) {
      void performMany([{ ok: false, problem: `${proposal.by ?? "The agent"} changed it to ${changeWords(fresh)}. Look again, then approve.` }], () => "");
      return;
    }
    const plans = approvePlans(items, item, proposal, stamp);
    // The note already holds it: nothing to write, and the proposal is answered all the same.
    const held = alreadyHeld(plans);
    if (!held && (await performMany(plans, (count) => approvedMessage(proposal, count))) !== null) return;
    const answer = await settleAfterWrite(() => view.settle(proposal, "approve", null));
    // Written, but not marked after a second try: the change stands (Undo is on the toast), and the proposal expires as "No answer".
    if (!answer.ok && answer.why !== "answered") props.say?.("Approved here, but the agent was not told. Its proposal will lapse on its own.");
    else if (held) props.say?.(`Approved ${changeWords(proposal)} · the project already had it`);
  };
  const decline = async (proposal: AgentProposal, reason: string | null) => {
    const answer = await props.proposals?.settle(proposal, "decline", reason);
    if (answer === undefined) return;
    if (answer.ok) props.say?.(declinedMessage(proposal, answer.mailed));
    else void props.performMany?.([{ ok: false, problem: settleProblem(answer.why) }], () => "");
  };
  const pending = props.proposals?.proposals ?? [];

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

  const chips = counts.map((each) => (
    <Button
      key={each.quick}
      label={each.label}
      kind={each.quick === quick ? "primary" : "quiet"}
      size="sm"
      onPress={() => setQuick(each.quick === quick ? "active" : each.quick)}
      testID={`projects-count-${each.quick}`}
    />
  ));

  return (
    <View style={styles.list} testID="projects-ranked">
      <View style={narrow ? styles.toolbarNarrow : styles.toolbar} testID="projects-toolbar">
        {narrow ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll} contentContainerStyle={styles.chipsLine} testID="projects-counts">
            {chips}
          </ScrollView>
        ) : (
          <View style={styles.chips} testID="projects-counts">
            {chips}
          </View>
        )}
        <View style={styles.tools}>
          <Anchored label="Filter" filtering={filtering} onOpen={(x, y) => setMenu({ kind: "filter", x, y })} testID="projects-filter" />
          <Anchored label={`Group: ${GROUP_WORDS[by]}`} filtering={false} onOpen={(x, y) => setMenu({ kind: "group", x, y })} testID="projects-group" />
        </View>
      </View>
      <View style={styles.caption} testID="projects-caption">
        <Text variant="meta" style={styles.captionText} numberOfLines={1}>
          {by === "rank" ? "Sorted by rank · health from updated date and status" : `Grouped by ${GROUP_WORDS[by].toLowerCase()} · health from updated date and status`}
        </Text>
        {narrow ? null : (
          <Text variant="meta" style={styles.captionText} numberOfLines={1}>
            Rank · Health · Owner · Done · Updated · Links
          </Text>
        )}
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
                  open={props.openPath === item.path}
                  canWrite={canWrite && props.performMany !== null}
                  faceOf={props.faceOf}
                  owners={props.owners}
                  onOpen={props.onOpen}
                  onUndo={() => undo(item)}
                  proposal={proposalFor(pending, item)}
                  proposals={proposalCount(pending, item)}
                  onApprove={(proposal) => void approve(item, proposal)}
                  onDecline={(proposal, reason) => void decline(proposal, reason)}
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
  open,
  canWrite,
  faceOf,
  owners,
  onOpen,
  onUndo,
  onDrop,
  proposal,
  proposals,
  onApprove,
  onDecline,
}: {
  item: FolderItem;
  row: FileEntry;
  now: number;
  narrow: boolean;
  open: boolean;
  canWrite: boolean;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
  onOpen: (item: FolderItem) => void;
  onUndo: () => void;
  onDrop: (path: string, zone: "above" | "middle" | "below") => void;
  proposal: AgentProposal | null;
  proposals: number;
  onApprove: (proposal: AgentProposal) => void;
  onDecline: (proposal: AgentProposal, reason: string | null) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [lifted, setLifted] = useState(false);
  const card = useCardDrag({ path: item.path, enabled: canWrite, onStart: () => setLifted(true), onEnd: () => setLifted(false) });
  const rowDrop = useRowDrop({ enabled: canWrite, onOver: () => undefined, onDrop: (zone) => onDrop(item.path, zone) });
  const ask =
    proposal === null ? null : (
      <ProposalAsk
        proposal={proposal}
        more={proposals - 1}
        canAnswer={canWrite}
        onApprove={() => onApprove(proposal)}
        onDecline={(reason) => onDecline(proposal, reason)}
      />
    );
  const trail = <RankedTrail item={item} now={now} narrow={narrow} faceOf={faceOf} owners={owners} />;
  // A bot's rank change from the last 7 days says so, with an Undo, on the line under the name (an agent's waiting change comes first).
  const mark = ask === null ? botRankChange(item.properties, now) : null;
  const rank = rankOf(item.properties);
  const lead = (
    <Text variant="meta" style={styles.rank} testID="projects-rank">
      {rank === null ? "–" : `#${rank}`}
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
          {...(narrow ? { sub: <RankedSub item={item} now={now} faceOf={faceOf} owners={owners} /> } : { nameWidth: NAME_WIDTH })}
        />
      </View>
      {ask !== null ? (
        <View style={styles.askLine}>{ask}</View>
      ) : mark !== null ? (
        <View style={[styles.askLine, styles.markLine]}>
          <Text variant="meta" numberOfLines={1} style={styles.muted} testID="projects-rank-mark">
            {`${mark.name} changed rank`}
          </Text>
          {canWrite ? <TextLink label="Undo" onPress={onUndo} style={styles.link} testID="projects-undo-rank" /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** A row's end, in the mock's columns: health, owner, a bar and its percent, Updated, and Links. */
function RankedTrail({
  item,
  now,
  narrow,
  faceOf,
  owners,
}: {
  item: FolderItem;
  now: number;
  narrow: boolean;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const health = healthOf(item, now);
  const owner = ownersOf(item.properties)[0];
  const percent = percentOf(item.properties);
  const face = faceFor({ ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) }, owner);
  const stale = item.updatedAt !== null && daysBetween(item.updatedAt, now) >= STALE_DAYS;
  const updated = item.updatedAt === null ? null : shortAgo(item.updatedAt, now);
  const prs = prsOf(item);
  return (
    <View style={styles.trail} testID="projects-trail">
      {/* On a phone an on-track row says so on its second line; the pill stays for the rows that need a look. */}
      {narrow && health.tone === "ok" ? null : (
        <View style={narrow ? undefined : styles.healthCell}>
          <Pill tone={health.tone} testID="projects-health">
            {health.label}
          </Pill>
        </View>
      )}
      {narrow ? null : (
        <View style={styles.ownerCell}>
          <OwnerFace face={face} size={18} />
          {owner === undefined ? null : (
            <Text variant="meta" numberOfLines={1} style={styles.ownerName} testID="projects-owner">
              {ownerLabel(owners, owner)}
            </Text>
          )}
        </View>
      )}
      {narrow ? null : (
        <View style={styles.doneCell} testID="projects-percent">
          {percent === null ? (
            <Text variant="meta" style={styles.warn} accessibilityLabel="No percent">
              —
            </Text>
          ) : (
            <ProgressMeter done={percent} total={100} label={`${percent}%`} wide testID="projects-meter" />
          )}
        </View>
      )}
      {narrow ? null : (
        <View style={styles.updatedCell}>
          {updated === null ? null : (
            <Text variant="meta" style={stale ? styles.warn : styles.muted} accessibilityLabel={`Updated ${daysAgo(item.updatedAt!, now)}`} testID="projects-updated">
              {updated}
            </Text>
          )}
        </View>
      )}
      {narrow ? null : (
        <View style={styles.linksCell}>
          {prs.length === 0 ? null : (
            <Text variant="meta" numberOfLines={1} style={styles.muted} testID="projects-links">
              {prs.length === 1 ? "1 PR" : `${prs.length} PRs`}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * A phone row's second line, the mock's columns that do not fit beside the name:
 * the health word when on track, the owner, the percent, and when it changed.
 */
function RankedSub({
  item,
  now,
  faceOf,
  owners,
}: {
  item: FolderItem;
  now: number;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const health = healthOf(item, now);
  const owner = ownersOf(item.properties)[0];
  const percent = percentOf(item.properties);
  const face = faceFor({ ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) }, owner);
  const stale = item.updatedAt !== null && daysBetween(item.updatedAt, now) >= STALE_DAYS;
  const updated = item.updatedAt === null ? null : shortAgo(item.updatedAt, now);
  return (
    <View style={styles.sub} testID="projects-sub">
      {health.tone === "ok" ? (
        <Text variant="meta" numberOfLines={1} style={[styles.ok, styles.keep]} testID="projects-health">
          {health.label}
        </Text>
      ) : null}
      {owner === undefined ? null : (
        <View style={styles.subOwner}>
          <OwnerFace face={face} size={14} />
          <Text variant="meta" numberOfLines={1} style={styles.ownerName} testID="projects-owner">
            {ownerLabel(owners, owner)}
          </Text>
        </View>
      )}
      {/* The status ring beside the name already fills to the percent, so the phone says the number without a second bar. */}
      {percent === null ? null : (
        <Text variant="meta" style={[styles.muted, styles.keep]} accessibilityLabel={`${percent}% done`} testID="projects-percent">
          {`${percent}%`}
        </Text>
      )}
      {updated === null ? null : (
        <Text variant="meta" style={[stale ? styles.warn : styles.muted, styles.keep]} accessibilityLabel={`Updated ${daysAgo(item.updatedAt!, now)}`} testID="projects-updated">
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
    toolbar: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
    toolbarNarrow: { gap: space.x2 },
    chips: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, flexGrow: 1, flexShrink: 1, maxWidth: "100%" },
    tools: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    caption: { flexDirection: "row", justifyContent: "space-between", gap: space.x3, marginBottom: space.x2 },
    captionText: { color: colors.chromeMuted },
    group: { marginBottom: space.x4 },
    /** An agent's pending change, under the row's name: past the "#3" lead (36) and the row's gap (8). */
    askLine: { paddingLeft: 44, paddingBottom: space.x2 },
    rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowOpen: { backgroundColor: colors.surface3 },
    rank: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    empty: { paddingVertical: space.x3, color: colors.chromeMuted },
    emptyGroup: { paddingVertical: space.x3, paddingHorizontal: space.x3, borderRadius: radii.md, borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong },
    lifted: { opacity: 0.4 },
    trail: { flexDirection: "row", alignItems: "center", gap: space.x3, flexShrink: 0, marginLeft: "auto" as never },
    healthCell: { width: COLUMNS.health },
    ownerCell: { width: COLUMNS.owner, flexDirection: "row", alignItems: "center", gap: space.x2 },
    ownerName: { color: colors.text2, flexShrink: 1 },
    doneCell: { width: COLUMNS.done },
    updatedCell: { width: COLUMNS.updated },
    linksCell: { width: COLUMNS.links },
    muted: { color: colors.text2, fontVariant: ["tabular-nums"] },
    warn: { color: colors.warnText, fontVariant: ["tabular-nums"] },
    ok: { color: colors.okText },
    keep: { flexShrink: 0 },
    markLine: { flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    link: { paddingVertical: 2 },
    sub: { flexDirection: "row", alignItems: "center", gap: space.x3, minWidth: 0, overflow: "hidden" },
    subOwner: { flexDirection: "row", alignItems: "center", gap: space.x1, flexShrink: 1, minWidth: 0 },
    /** A phone's chips: one line that scrolls sideways, never a ragged wrap. */
    chipsScroll: { flexGrow: 0 },
    chipsLine: { flexDirection: "row", alignItems: "center", gap: space.x2 },
  });
