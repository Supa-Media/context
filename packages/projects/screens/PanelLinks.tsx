/**
 * What a project points at, in its side panel: its latest update, its pull requests with their state from GitHub, its
 * mail and chat, and the notes in its folder. A section with nothing in it says "None linked".
 */

import type { FolderAppViews, FolderItem } from "@context/sdk/folder";
import { StatusWords, Text, space, useThemedStyles, type Colors, type StatusTone } from "@context/sdk/screens";
import { Children, useMemo, useState, type ReactNode } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { threadsOf } from "./logic/projectFilters";
import { isProjectId } from "./logic/projectIds";
import { prRefsOf, prUrl, reposOf, usePrStates, type PrInfo, type PrState } from "./logic/prState";
import { sheetPrsOf, useSheetIndex, withLinePrs } from "./logic/sheetPrs";

export const PanelLinks: FolderAppViews["panel"]["Links"] = function PanelLinks({ item, notes, onOpen, dataFolder, settings, source }) {
  const styles = useThemedStyles(makeStyles);
  const update = firstWords(item, "update");
  const latest = update === "" ? firstWords(item, "next") : update;
  const threads = useMemo(() => threadsOf(item), [item]);
  const pulls = usePulls(item, dataFolder, settings, source?.readBody);
  return (
    <View style={styles.links}>
      {latest === "" ? null : (
        <Text variant="meta" style={styles.latest} testID="task-panel-latest">
          {`${update === "" ? "Next" : "Latest update"}: ${latest}`}
        </Text>
      )}
      <Section title="Pull requests · live state" testID="task-panel-prs">
        {pulls.map((pull) => (
          <PullLine key={`${pull.repo ?? ""}#${pull.number}`} pull={pull} />
        ))}
      </Section>
      <Section title="Mail and chat" testID="task-panel-threads">
        {threads.map(({ words, path, id }, at) => (
          <Line key={`${words}-${at}`} words={words} testID="task-panel-thread" {...(path === null ? {} : { onPress: () => onOpen(path) })}>
            {id === null ? null : (
              <Text variant="meta" style={styles.quiet} testID="task-panel-thread-id">
                {id}
              </Text>
            )}
          </Line>
        ))}
      </Section>
      <Section title="Notes in this folder" testID="task-panel-folder-notes">
        {notes.map((note) => (
          <Line key={note.path} words={note.label} onPress={() => onOpen(note.path)} testID="task-panel-folder-note" />
        ))}
      </Section>
    </View>
  );
};

/** The pull requests sheet's, by the project's ID, then those only its hand-kept `prs:` line names. */
function usePulls(
  { properties }: FolderItem,
  dataFolder: string,
  settings: Parameters<typeof reposOf>[0],
  readSheet: Parameters<typeof useSheetIndex>[0],
): readonly PrInfo[] {
  const id = isProjectId(properties.id) ? String(properties.id).trim() : null;
  const fromSheet = sheetPrsOf(useSheetIndex(readSheet, dataFolder), id);
  const refs = useMemo(() => withLinePrs(fromSheet, prRefsOf(properties, reposOf(settings))), [fromSheet, properties, settings]);
  return usePrStates(refs, true);
}

function firstWords({ properties }: FolderItem, key: string): string {
  const value = [properties[key]].flat()[0];
  return typeof value === "string" ? value.trim() : "";
}

function Section({ title, testID, children }: { title: string; testID: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View testID={testID}>
      <Text variant="eyebrow" style={styles.title}>
        {title}
      </Text>
      {Children.count(children) > 0 ? children : (
        <View style={styles.line}>
          <Text variant="meta" style={styles.quiet}>
            None linked
          </Text>
        </View>
      )}
    </View>
  );
}

/** One line of a section: a link where there is something to open, and plain words where there isn't. */
function Line({ words, quiet = false, leaves = false, lead, label, onPress, testID, children }: {
  words: string;
  /** Drawn quieter: the words stand in for a title nobody knows. */
  quiet?: boolean;
  /** Opens a page outside Context, so its words are underlined under a pointer. */
  leaves?: boolean;
  lead?: ReactNode;
  /** What a screen reader says, where the words alone don't say what opens. */
  label?: string;
  onPress?: () => void;
  testID: string;
  children?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const [pointed, setPointed] = useState(false);
  return (
    <Pressable
      disabled={onPress === undefined}
      onPress={onPress}
      onHoverIn={() => setPointed(true)}
      onHoverOut={() => setPointed(false)}
      role={onPress === undefined ? undefined : "link"}
      accessibilityLabel={label}
      style={styles.line}
      testID={testID}
    >
      {lead}
      <Text variant="meta" numberOfLines={1} style={[styles.words, quiet && styles.quiet, pointed && leaves && styles.pointed]}>
        {words}
      </Text>
      {children}
    </Pressable>
  );
}

/** How far a pull request has got: live is done, merged and staging are on the way, held is stopped, the rest are words. */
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

/** A pull request opens on GitHub where its repository is known. A state nobody knows is left out, never guessed. */
function PullLine({ pull }: { pull: PrInfo }) {
  const styles = useThemedStyles(makeStyles);
  const url = prUrl(pull);
  return (
    <Line
      words={pull.title === "" ? (pull.repo ?? "") : pull.title}
      quiet={pull.title === ""}
      leaves={url !== null}
      lead={<Text variant="meta" style={styles.number}>{`#${pull.number}`}</Text>}
      testID="task-panel-pr"
      {...(url === null ? {} : { label: `Open pull request #${pull.number} on GitHub`, onPress: () => void Linking.openURL(url).catch(() => {}) })}
    >
      {pull.state === "unknown" ? null : (
        <StatusWords tone={STATE_TONE[pull.state]} variant="meta" style={styles.state} testID="task-panel-pr-state">
          {pull.state.charAt(0).toUpperCase() + pull.state.slice(1)}
        </StatusWords>
      )}
    </Line>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    links: { gap: space.x4 },
    latest: { color: colors.text2 },
    title: { paddingBottom: space.x1 },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      minHeight: 26,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    words: { flex: 1, minWidth: 0, color: colors.text },
    quiet: { color: colors.chromeMuted },
    pointed: { textDecorationLine: "underline" },
    number: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    state: { alignSelf: "center" },
  });
