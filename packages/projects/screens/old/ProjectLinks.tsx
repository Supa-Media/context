/**
 * What only the project knows, in its side panel: its health under the title, then its latest update (an `update:`
 * line, else its `next:` line), its pull requests, mail and chat, and the notes in its folder.
 */

import type { FolderItem, FolderListSource } from "@context/sdk/folder";
import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { space, StatusWords, Text, useThemedStyles, type Colors, type StatusTone } from "@context/sdk/screens";
import { useCardLifecycle } from "../logic/cardLifecycle";
import { threadsOf } from "../logic/projectFilters";
import { isProjectId } from "../logic/projectIds";
import { prRefsOf, prUrl, usePrStates, type PrInfo, type PrState } from "../logic/prState";
import { healthWordsOf } from "../logic/healthWords";
import { sheetPrsOf, useSheetIndex, withLinePrs } from "../logic/sheetPrs";

const textOf = (properties: FolderItem["properties"], key: string): string => {
  const raw = properties[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim() : "";
};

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
  dataFolder,
}: {
  item: FolderItem;
  /** The Projects folder's `repos:` line (`reposOf`). */
  repos?: readonly string[];
  /** Reads the GitHub source's pull requests sheet, whose `project` column names this project's (`sheetPrs.ts`). */
  readSheet?: (path: string) => Promise<{ text: string; encrypted: boolean } | null>;
  /** The workspace's data folder, where that sheet is. */
  dataFolder: string;
  /** The plain notes in the project's folder. */
  notes: readonly FolderItem[];
  /** Opens a note: a note of the folder, or the mail note a thread names. */
  onOpen: (path: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const latest = textOf(item.properties, "update") || textOf(item.properties, "next");
  // The sheet's, by the project's id; the hand-kept `prs:` line only for what the sheet does not name.
  const id = isProjectId(item.properties.id) ? String(item.properties.id).trim() : null;
  const fromSheet = sheetPrsOf(useSheetIndex(readSheet, dataFolder), id);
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
