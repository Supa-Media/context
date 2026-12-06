/**
 * A project's own rows in the side panel with the Projects redesign on (the
 * plan, step 10, 2026-12-05): its rank, its percent and its area, in the
 * same grid as the task's values (`PanelProperties.tsx`).
 *
 * - **Rank**: "#3" with Up, Down and Remove rank; a project with none says
 *   "Rank it last". Every move is the list's own rank write (`planGroupDrop`
 *   with the rank grouping), so the ranks stay 1..N and the change is one
 *   toast with one Undo.
 * - **Percent**: a menu from 0% to 100% in steps of 10, picked as a value;
 *   each pick is the page's own property write (`choose`).
 * - **Area**: the area the project serves, picked as the page picks it.
 *
 * Under Rank, "Set by" says who last set the rank and when, from the note's
 * stamp (`rankedBy`), as a read-only row with the bot's own face when it is one.
 *
 * A member sees the three as words, with nothing to press.
 *
 * As the approved mock draws the panel (Dev2, 2026-12-06): the percent row is
 * called "Done", an "Updated" row says "today · 2026-12-04", and under the
 * title the project's health pill (`ProjectHealthLine`); after the values its
 * latest update (an `update:` line, else its `next:` line) and the pull
 * requests its `prs:` line names (`ProjectLinks`).
 */

import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Menu } from "../../../../design/components/Menu";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { FolderItem } from "../model";
import { NEW_FRONT_NOTE } from "../model";
import { OwnerFace } from "../Glyphs";
import { PropertyValue } from "../PropertyValue";
import { percentOf, rankOf } from "../taskProps";
import { faceFor } from "../taskFace";
import { textOf, type ItemActions } from "../items";
import { planGroupDrop, runGroupDrop, type GroupDropRun } from "../projects/dropPlans";
import { rankedBy } from "../projects/rankMoves";
import { daysAgo, healthOf, prsOf } from "../projects/projectFilters";
import { Pill, type PillTone } from "../../../../design/components/Pill";
import { useFlagWhereConnected } from "../../../../flags/useFlag";
import { prRefsOf, usePrStates, type PrInfo, type PrState } from "../projects/prState";
import type { Anchor } from "../tasks/QuickAddParts";
import { Row, Value } from "./PanelRow";

/** The percents a project can be set to: 0 to 100 in steps of 10. */
export const PERCENT_STEPS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;

/** What the rows need of the page: the folder's projects for the ranks, the page's rank write, and the areas. */
export interface PanelProjectWrites {
  /** Every project in the folder (the Backlog folder left out): the ranks are the folder's. */
  readonly items: readonly FolderItem[];
  /** The viewer's handle, stamped as who set a rank (`rankMoves.ts`); null where the page does not know it. */
  readonly viewer: string | null;
  /** Several writes as one change with one undo (`useTaskActions`'s `performMany`); null for who may not write. */
  readonly performMany: GroupDropRun["performMany"];
  /** The areas the project can serve (`useAreaChoices`); absent where there are none to offer. */
  readonly area?: { readonly choices: readonly string[]; readonly named: (folder: string) => string };
}

export function PanelProjectRows({
  item,
  write,
  projects,
  actions,
  now,
}: {
  item: FolderItem;
  /** Null for somebody who may not write: the rows are then words. */
  write: ((key: string, value: string | null) => void) | null;
  projects: PanelProjectWrites;
  /** The faces a "Set by" name is drawn with (`faceFor`). */
  actions: Pick<ItemActions, "faceOf" | "owners">;
  now: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const [percentAt, setPercentAt] = useState<Anchor | undefined>(undefined);
  const rank = rankOf(item.properties);
  const percent = percentOf(item.properties);
  const area = textOf(item.properties, "area");
  // The folder's ranked projects in order, for where a move lands.
  const ranked = useMemo(
    () => projects.items.filter((each) => rankOf(each.properties) !== null).sort((a, b) => (rankOf(a.properties) ?? 0) - (rankOf(b.properties) ?? 0)),
    [projects.items],
  );
  const at = ranked.findIndex((each) => each.path === item.path);
  const run = (group: "ranked" | "unranked", before: string | null) => {
    const plan = planGroupDrop({
      by: "rank",
      items: projects.items,
      dragged: item.path,
      group,
      before,
      onHeader: false,
      groupEmpty: false,
      write: null,
      stamp: { by: projects.viewer, now },
    });
    runGroupDrop(plan, { performMany: projects.performMany, write: null, say: null });
  };
  const canMove = write !== null && projects.performMany !== null;
  const stamped = rankedBy(item.properties);
  const face = stamped === null ? null : faceFor(actions, stamped.by);
  const setBy =
    stamped === null || face === null
      ? null
      : `${face.kind === "bot" || face.kind === "person" ? face.name : stamped.by}${stamped.at === null ? "" : ` · ${daysAgo(stamped.at, now)}`}`;
  return (
    <>
      <Row label="Rank" testID="task-panel-rank">
        {rank === null ? (
          canMove ? (
            <Button label="Rank it last" kind="quiet" size="sm" onPress={() => run("ranked", null)} testID="task-panel-rank-last" />
          ) : (
            <Text variant="tree" style={styles.muted}>
              Not ranked
            </Text>
          )
        ) : (
          <View style={styles.wrap}>
            <Text variant="tree" style={styles.value}>
              {`#${rank}`}
            </Text>
            {canMove ? (
              <>
                <Button label="Up" kind="quiet" size="sm" disabled={at <= 0} onPress={() => run("ranked", ranked[at - 1]?.path ?? null)} testID="task-panel-rank-up" />
                <Button
                  label="Down"
                  kind="quiet"
                  size="sm"
                  disabled={at < 0 || at >= ranked.length - 1}
                  onPress={() => run("ranked", ranked[at + 2]?.path ?? null)}
                  testID="task-panel-rank-down"
                />
                <Button label="Remove rank" kind="quiet" size="sm" onPress={() => run("unranked", null)} testID="task-panel-rank-remove" />
              </>
            ) : null}
          </View>
        )}
      </Row>
      {face === null || setBy === null ? null : (
        <Row label="Set by" testID="task-panel-ranked-by">
          <View style={styles.wrap}>
            <OwnerFace face={face} size={16} />
            <Text variant="tree" style={styles.value}>
              {setBy}
            </Text>
          </View>
        </Row>
      )}
      <Row label="Done" testID="task-panel-percent">
        {write === null ? (
          <Text variant="tree" style={percent === null ? styles.muted : styles.value}>
            {percent === null ? "No % yet" : `${percent}%`}
          </Text>
        ) : (
          <Value editable onOpen={setPercentAt} label={percent === null ? "Set a percent" : `Change percent, ${percent}%`} testID="task-panel-percent-button">
            <Text variant="tree" style={percent === null ? styles.muted : styles.value}>
              {percent === null ? "No % yet" : `${percent}%`}
            </Text>
          </Value>
        )}
      </Row>
      {percentAt === undefined ? null : (
        <Menu<string>
          items={PERCENT_STEPS.map((step) => ({ id: String(step), label: `${step}%`, checked: percent === step }))}
          {...(percentAt === null ? {} : { anchor: percentAt })}
          title="Percent"
          onDismiss={() => setPercentAt(undefined)}
          onSelect={(id) => {
            setPercentAt(undefined);
            write?.("percent", id);
          }}
        />
      )}
      {item.updatedAt === null ? null : (
        <Row label="Updated" testID="task-panel-updated">
          <Text variant="tree" style={styles.value}>
            {`${daysAgo(item.updatedAt, now)} · ${isoDay(item.updatedAt)}`}
          </Text>
        </Row>
      )}
      {projects.area === undefined ? null : (
        <Row label="Area" testID="task-panel-area">
          <PropertyValue
            property="area"
            value={area}
            choices={projects.area.choices}
            named={projects.area.named}
            unsetLabel={write === null ? undefined : "Set area"}
            savesTo={item.creates ? NEW_FRONT_NOTE : null}
            onChoose={write === null ? null : (next) => write("area", next)}
            style={styles.value}
            testID="task-panel-area-button"
          />
        </Row>
      )}
    </>
  );
}

/** The local day a time falls on, as 2026-12-04. */
function isoDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The project's health, under its title in the panel, as on its row. */
export function ProjectHealthLine({ item, now }: { item: FolderItem; now: number }) {
  const health = healthOf(item, now);
  return (
    <Pill tone={health.tone} testID="task-panel-health">
      {health.label}
    </Pill>
  );
}

/** How a pull request's state is drawn: merged is done, held is stopped, the rest are words. */
const STATE_TONE: Record<PrState, { tone: PillTone; dashed?: boolean }> = {
  open: { tone: "neutral" },
  draft: { tone: "neutral", dashed: true },
  held: { tone: "crit" },
  merged: { tone: "ok" },
  closed: { tone: "neutral" },
  unknown: { tone: "neutral", dashed: true },
};

/** Turns the GitHub state on where no flag can be read (the e2e fixture, `&prstate=1`). */
export const prStateLook = { forced: false };

/** The project's latest update and the pull requests it names, after its values. */
export function ProjectLinks({ item }: { item: FolderItem }) {
  const styles = useThemedStyles(makeStyles);
  // Steve Jobs, 2026-12-06: each pull request's state from GitHub, staff first (`projects.pr-state`).
  const flagged = useFlagWhereConnected("projects.pr-state");
  const live = flagged || prStateLook.forced;
  const latest = textOf(item.properties, "update") || textOf(item.properties, "next");
  const refs = useMemo(() => prRefsOf(item.properties), [item.properties]);
  const infos = usePrStates(refs, live);
  if (latest === "" && refs.length === 0) return null;
  return (
    <View style={styles.links}>
      {latest === "" ? null : (
        <Text variant="tree" style={styles.value} testID="task-panel-latest">
          {`${textOf(item.properties, "update") ? "Latest update" : "Next"}: ${latest}`}
        </Text>
      )}
      {refs.length === 0 ? null : (
        <View style={styles.section} testID="task-panel-prs">
          <Text variant="tree" style={styles.head}>
            {live ? `Pull requests · ${refs.length} · live state` : `Pull requests · ${refs.length}`}
          </Text>
          {infos.map((pr) => (
            <PrLine key={`${pr.repo ?? ""}#${pr.number}`} pr={pr} live={live} />
          ))}
        </View>
      )}
    </View>
  );
}

function PrLine({ pr, live }: { pr: PrInfo; live: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const look = STATE_TONE[pr.state];
  return (
    <View style={styles.prLine} testID="task-panel-pr">
      <Text variant="tree" style={styles.prNumber}>{`#${pr.number}`}</Text>
      <Text variant="tree" style={styles.prTitle} numberOfLines={1}>
        {pr.title}
      </Text>
      {live ? (
        <Pill tone={look.tone} dashed={look.dashed === true} testID="task-panel-pr-state">
          {pr.state === "unknown" ? (pr.repo === null ? "no repo:" : "unknown") : pr.state}
        </Pill>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2 },
    value: { color: colors.text },
    muted: { color: colors.chromeMuted },
    links: { gap: space.x4 },
    section: { gap: 2 },
    head: { color: colors.muted, fontWeight: "600", paddingBottom: space.x1 },
    prLine: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 28 },
    prNumber: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    prTitle: { flex: 1, minWidth: 0, color: colors.text },
  });
