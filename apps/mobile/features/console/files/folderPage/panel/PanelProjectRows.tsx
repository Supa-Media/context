/**
 * A project's own rows in the side panel with the Projects redesign on (the
 * plan, step 10, 2026-12-05): its priority, its percent and its area, in the
 * same grid as the task's values (`PanelProperties.tsx`).
 *
 * - **Priority**: the current priority as plain words (P0 to P4, or None) that
 *   open the panel's priority menu, the same menu the task row uses.
 *   Not a row of choices.
 * - **Updated**: when the project last changed.
 * - **Area**: the area the project serves, picked as the page picks it.
 *
 * A member sees the three as words, with nothing to press.
 *
 * As the approved mock draws the panel (Dev2, 2026-12-06): an "Updated" row
 * says "today · 2026-12-04" (the step track, not a percent row, says how far
 * along it is), and under the title the project's health pill (`ProjectHealthLine`); after the values its
 * latest update (an `update:` line, else its `next:` line) and the pull
 * requests its `prs:` line names (`ProjectLinks`).
 */

import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { FolderItem } from "../model";
import { NEW_FRONT_NOTE } from "../model";
import { PropertyValue } from "../PropertyValue";
import { priorityOf, priorityWord } from "../taskProps";
import { textOf } from "../items";
import { daysAgo, threadsOf } from "../projects/projectFilters";
import { StatusWords, type StatusTone } from "../../../../design/components/StatusWords";
import { useCardLifecycle } from "../projects/CardSteps";
import { healthWordsOf } from "../projects/RankedList";
import type { FolderListSource } from "../../listBlock/model";
import { prRefsOf, prUrl, usePrStates, type PrInfo, type PrState } from "../projects/prState";
import { sheetPrsOf, useSheetIndex, withLinePrs } from "../projects/sheetPrs";
import { isProjectId } from "../projects/projectIds";
import { dataFolderNow } from "../../jobIcons/jobFoldersNow";
import type { Anchor } from "../tasks/QuickAddParts";
import { Row, Value } from "./PanelRow";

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
  onPriority,
}: {
  /**
   * Which rows: every one ("all"); or, in the mock's order, the priority ("priority"), Done and Updated ("done"),
   * and what the mock leaves out, under the panel's More ("more": Area).
   */
  show?: "all" | "priority" | "done" | "more";
  /** Opens the panel's priority menu from the priority's words; absent, the words are only drawn. */
  onPriority?: (anchor: Anchor) => void;
  item: FolderItem;
  /** Null for somebody who may not write: the rows are then words. */
  write: ((key: string, value: string | null) => void) | null;
  projects: PanelProjectWrites;
  now: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const priority = priorityOf(item.properties);
  const area = textOf(item.properties, "area");
  const priorityWords = priorityWord(priority);
  const priorityRow = (
    <Row label="Priority" testID="task-panel-project-priority">
      {write === null || onPriority === undefined ? (
        <Text variant="tree" style={priority === null ? styles.muted : styles.value}>
          {priorityWords}
        </Text>
      ) : (
        <Value editable onOpen={onPriority} label={`Change priority, ${priorityWords}`} testID="task-panel-priority-button">
          <Text variant="tree" style={priority === null ? styles.muted : styles.value}>
            {priorityWords}
          </Text>
        </Value>
      )}
    </Row>
  );
  const doneRows = (
    <>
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

/** The project's status under its title in the panel: the same words as its card and row (`cardStatus`), with its pencil mark. */
export function ProjectHealthLine({ item, now, done = false, source }: { item: FolderItem; now: number; done?: boolean; source?: FolderListSource }) {
  const lifecycle = useCardLifecycle(source, item.path, item.kind === "folder" ? "folder" : "note");
  const health = healthWordsOf(item, now, done, source, lifecycle);
  return (
    <StatusWords tone={health.tone} variant="meta" testID="task-panel-health">
      {health.words}
    </StatusWords>
  );
}

/** How a pull request's state is drawn: live is done, merged and staging on the way, held is stopped, the rest are words. */
const STATE_TONE: Record<PrState, StatusTone> = {
  open: "track",
  draft: "quiet",
  held: "blocked",
  merged: "done",
  staging: "waiting",
  live: "ok",
  closed: "quiet",
  unknown: "quiet",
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
                <Text variant="meta" style={styles.muted} testID="task-panel-thread-id">
                  {thread.id}
                </Text>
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
        <StatusWords tone={look} variant="meta" style={styles.state} testID="task-panel-pr-state">
          {pr.state.charAt(0).toUpperCase() + pr.state.slice(1)}
        </StatusWords>
      ) : null}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    value: { color: colors.text },
    muted: { color: colors.chromeMuted },
    links: { gap: space.x4 },
    latest: { color: colors.text2 },
    section: { gap: 0 },
    head: { paddingBottom: space.x1 },
    /** One line of a section, at the mock's height, over a hairline. */
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      minHeight: 26,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    lineWords: { flex: 1, minWidth: 0, color: colors.text },
    state: { alignSelf: "center" },
    prNumber: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    hover: { textDecorationLine: "underline" },
  });
