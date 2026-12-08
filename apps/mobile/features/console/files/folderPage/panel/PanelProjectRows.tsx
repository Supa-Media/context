/**
 * A project's own rows in the side panel with the Projects redesign on (the
 * plan, step 10, 2026-12-05): its priority, its percent and its area, in the
 * same grid as the task's values (`PanelProperties.tsx`).
 *
 * - **Priority**: P0 to P4 as five pills (Dev, 2026-12-08, replacing the rank
 *   and its Up, Down and Remove rank). One press writes `priority: p2`;
 *   pressing the filled one clears it. Each is the page's own property write
 *   (`choose`), one toast with one Undo.
 * - **Percent**: a menu from 0% to 100% in steps of 10, picked as a value;
 *   each pick is the page's own property write (`choose`).
 * - **Area**: the area the project serves, picked as the page picks it.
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
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Menu } from "../../../../design/components/Menu";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { FolderItem } from "../model";
import { NEW_FRONT_NOTE } from "../model";
import { PropertyValue } from "../PropertyValue";
import { percentOf, priorityOf, priorityWord } from "../taskProps";
import { textOf } from "../items";
import { lifecycleWord, rowStepsOf, statusLineOption } from "../projects/statusLineOptions";
import { shortAgo } from "../projects/projectFilters";
import { daysAgo, healthOf, PRIORITY_GROUPS, priorityKey, threadsOf } from "../projects/projectFilters";
import { Pill, type PillTone } from "../../../../design/components/Pill";
import { prRefsOf, prUrl, usePrStates, type PrInfo, type PrState } from "../projects/prState";
import { sheetPrsOf, useSheetIndex, withLinePrs } from "../projects/sheetPrs";
import { isProjectId } from "../projects/projectIds";
import { dataFolderNow } from "../../jobIcons/jobFoldersNow";
import type { Anchor } from "../tasks/QuickAddParts";
import { Row, Value } from "./PanelRow";

/** The percents a project can be set to: 0 to 100 in steps of 10. */
export const PERCENT_STEPS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;

/** What the rows need of the page: the folder's projects and the areas. */
export interface PanelProjectWrites {
  /** Every project in the folder (the Backlog folder left out). */
  readonly items: readonly FolderItem[];
  /** The areas the project can serve (`useAreaChoices`); absent where there are none to offer. */
  readonly area?: { readonly choices: readonly string[]; readonly named: (folder: string) => string };
  /** The Projects folder's `repos:` line, so a short "tex#547" is read and opened in its repository (`reposOf`). */
  readonly repos?: readonly string[];
}

export function PanelProjectRows({
  item,
  write,
  projects,
  now,
  show = "all",
}: {
  /**
   * Which rows: every one ("all"); or, in the mock's order, the priority ("priority"), Done and Updated ("done"),
   * and what the mock leaves out, under the panel's More ("more": Area).
   */
  show?: "all" | "priority" | "done" | "more";
  item: FolderItem;
  /** Null for somebody who may not write: the rows are then words. */
  write: ((key: string, value: string | null) => void) | null;
  projects: PanelProjectWrites;
  now: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const [percentAt, setPercentAt] = useState<Anchor | undefined>(undefined);
  const priority = priorityOf(item.properties);
  const percent = percentOf(item.properties);
  const area = textOf(item.properties, "area");
  const priorityRow = (
    <Row label="Priority" testID="task-panel-project-priority">
      {write === null ? (
        <Text variant="tree" style={priority === null ? styles.muted : styles.value}>
          {priorityWord(priority)}
        </Text>
      ) : (
        <View style={styles.wrap} role="radiogroup" accessibilityLabel="Priority">
          {PRIORITY_GROUPS.map((each) => (
            <Pill
              key={each}
              selected={priority === each}
              onPress={() => write("priority", priority === each ? null : priorityKey(each))}
              accessibilityLabel={`Priority ${priorityWord(each)}`}
              testID={`task-panel-priority-${priorityKey(each)}`}
            >
              {priorityWord(each)}
            </Pill>
          ))}
        </View>
      )}
    </Row>
  );
  const doneRows = (
    <>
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
    </>
  );
  const areaRow = (
    <>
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
  return (
    <>
      {show === "all" || show === "priority" ? priorityRow : null}
      {show === "all" || show === "done" ? doneRows : null}
      {show === "all" || show === "more" ? areaRow : null}
    </>
  );
}

/** The local day a time falls on, as 2026-12-04. */
function isoDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The project's health, under its title in the panel, as on its row; a finished project has none. */
export function ProjectHealthLine({ item, now, done = false }: { item: FolderItem; now: number; done?: boolean }) {
  if (done) return null;
  const option = statusLineOption();
  const steps = option === 0 ? undefined : rowStepsOf(item.path);
  const health = option === 4 && steps !== undefined ? lifecycleWord(steps) : healthOf(item, now);
  if (option !== 0) {
    const stale = option === 1 && health.label.startsWith("No update");
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pill tone={health.tone} dot dashed={stale} testID="task-panel-health">
          {health.label}
        </Pill>
        {option === 1 && item.updatedAt !== null ? <Text variant="meta" style={{ opacity: 0.7 }}>{`Updated ${shortAgo(item.updatedAt, now)} · ${String(item.properties.owner ?? "no owner")}`}</Text> : null}
      </View>
    );
  }
  return (
    <Pill tone={health.tone} flat testID="task-panel-health">
      {health.label}
    </Pill>
  );
}

/** How a pull request's state is drawn: live is done, merged and staging on the way, held is stopped, the rest are words. */
const STATE_TONE: Record<PrState, { tone: PillTone; dashed?: boolean }> = {
  open: { tone: "ok" },
  draft: { tone: "neutral", dashed: true },
  held: { tone: "crit" },
  merged: { tone: "accent" },
  staging: { tone: "warn" },
  live: { tone: "ok" },
  closed: { tone: "neutral" },
  unknown: { tone: "neutral", dashed: true },
};

/**
 * After the values, as the approved mock lays them out: the latest update, then
 * "Pull requests · live state" (each one's title and state, from GitHub or
 * the note, for everyone since 2026-12-07, Steve Jobs), "Mail and chat" (the `threads:` line) and
 * "Notes in this folder". A section with nothing in it says "None linked".
 */
export function ProjectLinks({
  item,
  notes,
  onOpen,
  repos,
  readSheet,
}: {
  item: FolderItem;
  /** The Projects folder's `repos:` line (`reposOf`). */
  repos?: readonly string[];
  /** Reads the GitHub source's pull requests sheet, whose `project` column names this project's (`sheetPrs.ts`). */
  readSheet?: (path: string) => Promise<{ text: string; encrypted: boolean } | null>;
  /** The plain notes in the project's folder. */
  notes: readonly FolderItem[];
  /** Opens a note: a note of the folder, or the mail note a thread names. */
  onOpen: (path: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const latest = textOf(item.properties, "update") || textOf(item.properties, "next");
  // The sheet's, by the project's id; the hand-kept `prs:` line only for what the sheet does not name.
  const id = isProjectId(item.properties.id) ? String(item.properties.id).trim() : null;
  const fromSheet = sheetPrsOf(useSheetIndex(readSheet, dataFolderNow()), id);
  const refs = useMemo(() => withLinePrs(fromSheet, prRefsOf(item.properties, repos)), [fromSheet, item.properties, repos]);
  const infos = usePrStates(refs, true);
  const threads = useMemo(() => threadsOf(item), [item]);
  return (
    <View style={styles.links}>
      {latest === "" ? null : (
        <Text variant="meta" style={styles.latest} testID="task-panel-latest">
          {`${textOf(item.properties, "update") ? "Latest update" : "Next"}: ${latest}`}
        </Text>
      )}
      <View style={styles.section} testID="task-panel-prs">
        <Text variant="eyebrow" style={styles.head}>
          Pull requests · live state
        </Text>
        {infos.length === 0 ? <None /> : infos.map((pr) => <PrLine key={`${pr.repo ?? ""}#${pr.number}`} pr={pr} />)}
      </View>
      <View style={styles.section} testID="task-panel-threads">
        <Text variant="eyebrow" style={styles.head}>
          Mail and chat
        </Text>
        {threads.length === 0 ? (
          <None />
        ) : (
          threads.map((thread, at) => (
            <Pressable
              key={`${thread.words}-${at}`}
              disabled={thread.path === null}
              onPress={() => (thread.path === null ? undefined : onOpen(thread.path))}
              role={thread.path === null ? undefined : "link"}
              style={styles.line}
              testID="task-panel-thread"
            >
              <Text variant="meta" numberOfLines={1} style={styles.lineWords}>
                {thread.words}
              </Text>
              {thread.id === null ? null : (
                <Pill flat testID="task-panel-thread-id">
                  {thread.id}
                </Pill>
              )}
            </Pressable>
          ))
        )}
      </View>
      <View style={styles.section} testID="task-panel-folder-notes">
        <Text variant="eyebrow" style={styles.head}>
          Notes in this folder
        </Text>
        {notes.length === 0 ? (
          <None />
        ) : (
          notes.map((note) => (
            <Pressable key={note.path} onPress={() => onOpen(note.path)} role="link" style={styles.line} testID="task-panel-folder-note">
              <Text variant="meta" numberOfLines={1} style={styles.lineWords}>
                {note.label}
              </Text>
            </Pressable>
          ))
        )}
      </View>
    </View>
  );
}

function None() {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.line}>
      <Text variant="meta" style={styles.muted}>
        None linked
      </Text>
    </View>
  );
}

/**
 * One pull request: its number, its title and its state; a state nobody knows is left out, never guessed (Steve Jobs, 2026-12-07).
 * Pressed, it opens on GitHub where its repository is known (Dev2, 2026-12-07); with no title known, the repository stands in.
 */
export function PrLine({ pr }: { pr: PrInfo }) {
  const styles = useThemedStyles(makeStyles);
  const look = STATE_TONE[pr.state];
  const url = prUrl(pr);
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      disabled={url === null}
      onPress={() => (url === null ? undefined : void Linking.openURL(url).catch(() => {}))}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      role={url === null ? undefined : "link"}
      accessibilityLabel={url === null ? undefined : `Open pull request #${pr.number} on GitHub`}
      style={styles.line}
      testID="task-panel-pr"
    >
      <Text variant="meta" style={styles.prNumber}>{`#${pr.number}`}</Text>
      <Text variant="meta" style={[styles.lineWords, pr.title === "" && styles.muted, hovered && url !== null && styles.hover]} numberOfLines={1}>
        {pr.title !== "" ? pr.title : (pr.repo ?? "")}
      </Text>
      {pr.state !== "unknown" ? (
        <Pill tone={look.tone} flat dashed={look.dashed === true} testID="task-panel-pr-state">
          {pr.state}
        </Pill>
      ) : null}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
    value: { color: colors.text },
    muted: { color: colors.chromeMuted },
    links: { gap: space.x4 },
    latest: { color: colors.text2 },
    section: { gap: 0 },
    head: { paddingBottom: space.x1 },
    /** One line of a section, at the mock's height, over a hairline. */
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    lineWords: { flex: 1, minWidth: 0, color: colors.text },
    prNumber: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    hover: { textDecorationLine: "underline" },
  });
