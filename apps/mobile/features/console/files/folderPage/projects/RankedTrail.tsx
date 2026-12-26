/**
 * The end of a ranked List row (`RankedList.tsx`), at the List's density: the mock's columns when wide, a mid
 * row beside an open panel, the phone's face. Its health words are StatusWords, the Board card's words (`healthWordsOf`).
 * No progress bar and no percent at any width: the step words say how far along a project is (the approved mock, 2026-12-09).
 * Its "N PRs" opens them on GitHub (Dev2, 2026-12-07).
 */

import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { StatusWords, type StatusTone } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { OwnerFace, type Face } from "../Glyphs";
import { ownerLabel, type OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import { faceFor } from "../taskFace";
import { assigneeOf, ownersOf } from "../taskProps";
import type { Column } from "../../../../design/components/Table";
import { prRefsOf, prUrl, type PrWritten } from "./prState";
import { sheetPrsOf, withLinePrs } from "./sheetPrs";
import { isProjectId } from "./projectIds";

/**
 * The table's columns after the name: health, owner, assignee, links. Assignee took the place of the mock's Updated
 * (Dev2, 2026-12-26).
 */
export const COLUMNS = { health: 176, owner: 124, assignee: 124, links: 56 } as const;
/** The same columns, named over the table; pressed, each sorts inside its groups. */
export const RANKED_COLUMNS: readonly Column[] = [
  { label: "Name", sortKey: "name" },
  { label: "Health", width: COLUMNS.health, sortKey: "health", hint: "From its updated date and status" },
  { label: "Owner", width: COLUMNS.owner, sortKey: "owner" },
  { label: "Assignee", width: COLUMNS.assignee, sortKey: "assignee" },
  { label: "Links", width: COLUMNS.links, align: "right" },
];
/** Beside a panel: the widest the health words grow (the table's column), and the narrowest a name is squeezed to make room for them. */
export const MID_HEALTH_MAX = COLUMNS.health;
export const MID_NAME_MIN = 120;
/** How much the List has room for (`densityOf` in `RankedList.tsx`). */
export type ListDensity = "wide" | "mid" | "narrow";

/**
 * A row's end, in the table's columns: health, owner, assignee, and Links. On a phone, the owner's face alone; the health
 * words sit on the row's second line (`RankedList.tsx`). Beside an open panel the health words are kept for a row that
 * needs a look, and a done row says nothing there.
 */
export function RankedTrail({
  item,
  density,
  done,
  health,
  faceOf,
  owners,
}: {
  item: FolderItem;
  density: ListDensity;
  done: boolean;
  /** The row's health words and tone (`healthWordsOf`). */
  health: { tone: StatusTone; words: string };
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const owner = ownersOf(item.properties)[0];
  const assignee = assigneeOf(item.properties);
  const faces = { ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) };
  const face = faceFor(faces, owner);
  const narrow = density === "narrow";
  // Wide, every row says its health (Done too); beside a panel or on a phone only a row that needs a look does.
  const healthWords =
    density === "wide" || (!done && health.tone !== "track") ? (
      <StatusWords
        tone={health.tone}
        variant="pill"
        numberOfLines={1}
        style={[styles.healthWords, density === "mid" && styles.healthWordsMid]}
        accessibilityLabel={health.words}
        testID="projects-health"
      >
        {health.words}
      </StatusWords>
    ) : null;
  if (narrow) return <OwnerFace face={face} size={24} />;
  // Nobody assigned leaves the cell empty: the owner beside it is who answers for it.
  const assigneeFace = assignee === undefined ? null : faceFor(faces, assignee);
  if (density === "mid") {
    // Beside an open panel in a laptop window: the name keeps the room, health is words where it needs a look, the owner and then the assignee a face.
    return (
      <View style={[styles.trail, styles.trailMid]} testID="projects-trail">
        {healthWords}
        <WhoCell role="Owner" face={face} name={owner && ownerLabel(owners, owner)} faceOnly />
        <WhoCell role="Assignee" face={assigneeFace} name={assignee && ownerLabel(owners, assignee)} faceOnly />
      </View>
    );
  }
  return (
    <View style={styles.trail} testID="projects-trail">
      <View style={styles.healthCell}>{healthWords}</View>
      <WhoCell role="Owner" face={face} name={owner && ownerLabel(owners, owner)} />
      <WhoCell role="Assignee" face={assigneeFace} name={assignee && ownerLabel(owners, assignee)} />
      {/* The room `RankedLinks` is drawn over: a button of its own, beside the row's. */}
      <View style={styles.linksCell} />
    </View>
  );
}

/** Who a row names, as a face and a name, or the face alone beside a panel. The pointer resting there says it in full. */
function WhoCell({ role, face, name, faceOnly = false }: { role: "Owner" | "Assignee"; face: Face | null; name: string | undefined; faceOnly?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const cell = useRef<View>(null);
  useHoverTitle(cell, name === undefined ? null : `${role}: ${name}`);
  const testID = role === "Owner" ? "projects-owner" : "projects-assignee";
  return (
    <View ref={cell} style={faceOnly ? styles.faceCell : styles.whoCell} testID={`${testID}-cell`}>
      {face === null ? null : <OwnerFace face={face} size={18} />}
      {faceOnly || name === undefined ? null : (
        <Text variant="meta" numberOfLines={1} style={styles.whoName} testID={testID}>
          {name}
        </Text>
      )}
    </View>
  );
}

/**
 * A wide row's Links, over the empty cell its trail keeps for it: a button beside the row's own, never inside it, so
 * each is one stop for a keyboard and a screen reader. Beside an open panel there are none: the panel lists them.
 */
export function RankedLinks({
  item,
  repos,
  sheet,
  onLinks,
}: {
  item: FolderItem;
  repos: readonly string[] | undefined;
  /** The pull requests sheet's index by project id (`sheetPrs.ts`): counted before the `prs:` line, as the panel lists them. */
  sheet?: ReadonlyMap<string, readonly PrWritten[]>;
  onLinks: (refs: PrWritten[], anchor: Anchor) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const refs = useMemo(
    () =>
      withLinePrs(
        sheet === undefined ? [] : sheetPrsOf(sheet, isProjectId(item.properties.id) ? String(item.properties.id) : null),
        prRefsOf(item.properties, repos),
      ),
    [sheet, item.properties, repos],
  );
  if (refs.length === 0) return null;
  return (
    <View style={styles.links} pointerEvents="box-none">
      <PrCount refs={refs} onPress={onLinks} />
    </View>
  );
}

/** "3 PRs", pressed to open them on GitHub (Dev2, 2026-12-07): one opens at once, several ask which. */
function PrCount({ refs, onPress }: { refs: PrWritten[]; onPress: (refs: PrWritten[], anchor: Anchor) => void }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const words = refs.length === 1 ? "1 PR" : `${refs.length} PRs`;
  const one = refs.length === 1 ? prUrl(refs[0]!) : null;
  return (
    <Pressable
      ref={ref}
      onPress={() => ref.current?.measureInWindow((x, y, width, height) => onPress(refs, { x, y, width, height }))}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      role={one === null ? "button" : "link"}
      accessibilityLabel={one === null ? `${words}: choose one to open on GitHub` : `Open pull request #${refs[0]!.number} on GitHub`}
      style={styles.link}
      testID="projects-links"
    >
      <Text variant="meta" numberOfLines={1} style={[styles.muted, hovered && styles.linkHover]}>
        {words}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    trail: { flexDirection: "row", alignItems: "center", gap: space.x4, flexShrink: 0, marginLeft: "auto" as never },
    healthCell: { width: COLUMNS.health },
    healthWords: { flexShrink: 1, minWidth: 0 },
    /**
     * Beside a panel the words have no column of their own: they take the row's free room up to this, give way first
     * when the row is tight (the trail shrinks, the name keeps `MID_NAME_MIN`), and are cut with an ellipsis. A long
     * blocker once pushed the trail wider than the List, squeezed the name to nothing and ran across the panel (Dev2,
     * 2026-12-17).
     */
    healthWordsMid: { maxWidth: MID_HEALTH_MAX },
    whoCell: { width: COLUMNS.owner, flexDirection: "row", alignItems: "center", gap: space.x2 },
    whoName: { color: colors.text2, flexShrink: 1 },
    linksCell: { width: COLUMNS.links },
    links: { position: "absolute", top: 0, right: 0, bottom: 0, justifyContent: "center" },
    link: { minHeight: 32, minWidth: 32, justifyContent: "center", alignItems: "flex-end" },
    /** A mid row's face, its room kept when there is none so the owners stay in line. */
    faceCell: { width: 18 },
    // Never narrower than the two faces, so a long name gives way and they stay in line.
    trailMid: { gap: space.x3, flexShrink: 1, minWidth: 18 + space.x3 + 18 },
    linkHover: { color: colors.noteLink, textDecorationLine: "underline" },
    muted: { color: colors.text2, fontVariant: ["tabular-nums"] },
  });
