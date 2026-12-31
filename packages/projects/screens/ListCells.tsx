/**
 * The end of a row of the Projects List, by how much room the List has: the table's columns (health, owner, assignee,
 * pull requests), or beside an open panel the health words and two faces, or on a phone the owner's face.
 */

import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { space, StatusWords, Text, useHoverTitle, useThemedStyles, type Anchor, type Colors } from "@context/sdk/screens";
import { assigneeOf, ownerLabel, ownersOf, type Face, type FolderItem, type OwnerWords } from "@context/sdk/folder";
import { faceFor, OwnerFace } from "@context/sdk/folder/parts";
import type { healthWordsOf } from "./logic/healthWords";
import { isProjectId } from "./logic/projectIds";
import { COLUMNS, MID_HEALTH_MAX, type ListDensity } from "./logic/projectList";
import { prRefsOf, prUrl, type PrWritten } from "./logic/prState";
import { sheetPrsOf, withLinePrs } from "./logic/sheetPrs";

const PHONE_FACE = 24;
const FACE = 18;

export interface ListCellsProps {
  readonly item: FolderItem;
  readonly density: ListDensity;
  readonly done: boolean;
  readonly health: ReturnType<typeof healthWordsOf>;
  readonly faceOf: ((owner: string) => Face) | undefined;
  readonly owners: OwnerWords | undefined;
}

export function ListCells({ item, density, done, health, faceOf, owners }: ListCellsProps) {
  const styles = useThemedStyles(makeStyles);
  const faces = { ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) };
  const [owner] = ownersOf(item.properties);
  const ownerFace = faceFor(faces, owner);
  if (density === "narrow") return <OwnerFace face={ownerFace} size={PHONE_FACE} />;

  const wide = density === "wide";
  // The table says every row's health, Done too; beside a panel only a row that needs a look says it.
  const words =
    wide || (!done && health.tone !== "track") ? (
      <StatusWords
        tone={health.tone}
        variant="pill"
        numberOfLines={1}
        style={[styles.health, !wide && styles.healthBeside]}
        accessibilityLabel={health.words}
        testID="projects-health"
      >
        {health.words}
      </StatusWords>
    ) : null;
  const assignee = assigneeOf(item.properties);
  return (
    <View style={wide ? styles.cells : [styles.cells, styles.beside]} testID="projects-trail">
      {wide ? <View style={styles.healthCell}>{words}</View> : words}
      <Who role="Owner" face={ownerFace} name={owner && ownerLabel(owners, owner)} faceOnly={!wide} testID="projects-owner" />
      {/* Nobody assigned leaves the cell empty: the owner beside it is who answers for it. */}
      <Who role="Assignee" face={assignee === undefined ? null : faceFor(faces, assignee)} name={assignee && ownerLabel(owners, assignee)} faceOnly={!wide} testID="projects-assignee" />
      {/* The room `PullRequests` is drawn over. */}
      {wide ? <View style={styles.pullsCell} /> : null}
    </View>
  );
}

/** Who a row names, as a face and a name or the face alone. The pointer resting there says it in full. */
function Who({ role, face, name, faceOnly, testID }: { role: string; face: Face | null; name: string | undefined; faceOnly: boolean; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const cell = useRef<View>(null);
  useHoverTitle(cell, name === undefined ? null : `${role}: ${name}`);
  return (
    <View ref={cell} style={faceOnly ? styles.faceCell : styles.whoCell} testID={`${testID}-cell`}>
      {face === null ? null : <OwnerFace face={face} size={FACE} />}
      {faceOnly || name === undefined ? null : (
        <Text variant="meta" numberOfLines={1} style={styles.who} testID={testID}>
          {name}
        </Text>
      )}
    </View>
  );
}

interface PullRequestsProps {
  readonly item: FolderItem;
  readonly repos: readonly string[] | undefined;
  /** The pull requests sheet by project id: counted before the `prs:` line, as the panel lists them. */
  readonly sheet: ReadonlyMap<string, readonly PrWritten[]> | undefined;
  readonly onPress: (refs: PrWritten[], anchor: Anchor) => void;
}

/**
 * "3 PRs" at the end of a row of the table, pressed to open them on GitHub (Dev2, 2026-12-07). It lies beside the row's
 * own button, never inside it, so each is one stop for a keyboard and a screen reader. Beside an open panel there is
 * none: the panel lists them.
 */
export function PullRequests({ item: { properties }, repos, sheet, onPress }: PullRequestsProps) {
  const styles = useThemedStyles(makeStyles);
  const refs = useMemo(() => {
    const listed = sheet === undefined ? [] : sheetPrsOf(sheet, isProjectId(properties.id) ? String(properties.id) : null);
    return withLinePrs(listed, prRefsOf(properties, repos));
  }, [sheet, properties, repos]);
  if (refs.length === 0) return null;
  return (
    <View style={styles.pulls} pointerEvents="box-none">
      <PullCount refs={refs} onPress={onPress} />
    </View>
  );
}

function PullCount({ refs, onPress }: { refs: PrWritten[]; onPress: PullRequestsProps["onPress"] }) {
  const styles = useThemedStyles(makeStyles);
  const button = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const words = refs.length === 1 ? "1 PR" : `${refs.length} PRs`;
  const opens = refs.length === 1 && prUrl(refs[0]!) !== null;
  return (
    <Pressable
      ref={button}
      onPress={() => button.current?.measureInWindow((x, y, width, height) => onPress(refs, { x, y, width, height }))}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      role={opens ? "link" : "button"}
      accessibilityLabel={opens ? `Open pull request #${refs[0]!.number} on GitHub` : `${words}: choose one to open on GitHub`}
      style={styles.link}
      testID="projects-links"
    >
      <Text variant="meta" numberOfLines={1} style={[styles.count, hovered && styles.countHover]}>
        {words}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    cells: { flexDirection: "row", alignItems: "center", gap: space.x4, flexShrink: 0, marginLeft: "auto" as never },
    // Never narrower than the two faces, so a long name gives way and they stay in line.
    beside: { gap: space.x3, flexShrink: 1, minWidth: FACE + space.x3 + FACE },
    healthCell: { width: COLUMNS.health },
    health: { flexShrink: 1, minWidth: 0 },
    /**
     * Beside a panel the words have no column: they take the row's free room up to this, give way first when it is tight
     * (the name keeps `MID_NAME_MIN`), and end in "…". A long blocker once squeezed the name to nothing and ran across
     * the panel (Dev2, 2026-12-17).
     */
    healthBeside: { maxWidth: MID_HEALTH_MAX },
    whoCell: { width: COLUMNS.owner, flexDirection: "row", alignItems: "center", gap: space.x2 },
    // Its room is kept when there is no face, so the owners stay in line.
    faceCell: { width: FACE },
    who: { color: colors.text2, flexShrink: 1 },
    pullsCell: { width: COLUMNS.links },
    pulls: { position: "absolute", top: 0, right: 0, bottom: 0, justifyContent: "center" },
    link: { minHeight: 32, minWidth: 32, justifyContent: "center", alignItems: "flex-end" },
    count: { color: colors.text2, fontVariant: ["tabular-nums"] },
    countHover: { color: colors.noteLink, textDecorationLine: "underline" },
  });
