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
import { OwnerFace, type Face } from "../Glyphs";
import { ownerLabel, type OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import { faceFor } from "../taskFace";
import { ownersOf } from "../taskProps";
import type { Column } from "../../../../design/components/Table";
import { daysAgo, daysBetween, shortAgo, STALE_DAYS } from "./projectFilters";
import { prRefsOf, prUrl, type PrWritten } from "./prState";
import { sheetPrsOf, withLinePrs } from "./sheetPrs";
import { isProjectId } from "./projectIds";

/** The table's columns after the name, as the mock lays them out: health, owner, updated, links. */
export const COLUMNS = { health: 176, owner: 124, updated: 72, links: 56 } as const;
/** The same columns, named over the table; pressed, each sorts inside its groups. */
export const RANKED_COLUMNS: readonly Column[] = [
  { label: "Name", sortKey: "name" },
  { label: "Health", width: COLUMNS.health, sortKey: "health", hint: "From its updated date and status" },
  { label: "Owner", width: COLUMNS.owner, sortKey: "owner" },
  { label: "Updated", width: COLUMNS.updated, sortKey: "updated" },
  { label: "Links", width: COLUMNS.links, align: "right" },
];
/** Beside a panel: the widest the health words grow (the table's column), and the narrowest a name is squeezed to make room for them. */
export const MID_HEALTH_MAX = COLUMNS.health;
export const MID_NAME_MIN = 120;
/** How much the List has room for (`densityOf` in `RankedList.tsx`). */
export type ListDensity = "wide" | "mid" | "narrow";

/**
 * A row's end, in the mock's columns: health, owner, Updated, and Links. On a phone, the owner's face alone; the health
 * words sit on the row's second line (`RankedList.tsx`). Beside an open panel the health words are kept for a row that
 * needs a look, and a done row says nothing there.
 */
export function RankedTrail({
  item,
  now,
  density,
  done,
  health,
  faceOf,
  owners,
}: {
  item: FolderItem;
  now: number;
  density: ListDensity;
  done: boolean;
  /** The row's health words and tone (`healthWordsOf`). */
  health: { tone: StatusTone; words: string };
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const owner = ownersOf(item.properties)[0];
  const face = faceFor({ ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) }, owner);
  const stale = !done && item.updatedAt !== null && daysBetween(item.updatedAt, now) >= STALE_DAYS;
  const updated = item.updatedAt === null ? null : shortAgo(item.updatedAt, now);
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
  const updatedCell = (
    <View style={density === "wide" ? styles.updatedCell : styles.updatedCellMid}>
      {updated === null ? null : (
        <Text
          variant="meta"
          style={stale ? styles.warn : styles.muted}
          accessibilityLabel={`Updated ${daysAgo(item.updatedAt!, now)}`}
          testID="projects-updated"
        >
          {updated}
        </Text>
      )}
    </View>
  );
  if (density === "mid") {
    // Beside an open panel in a laptop window: the name keeps the room, health is words where it needs a look, the owner a face.
    return (
      <View style={[styles.trail, styles.trailMid]} testID="projects-trail">
        {healthWords}
        <OwnerFace face={face} size={18} />
        {updatedCell}
      </View>
    );
  }
  return (
    <View style={styles.trail} testID="projects-trail">
      <View style={styles.healthCell}>{healthWords}</View>
      <View style={styles.ownerCell}>
        <OwnerFace face={face} size={18} />
        {owner === undefined ? null : (
          <Text variant="meta" numberOfLines={1} style={styles.ownerName} testID="projects-owner">
            {ownerLabel(owners, owner)}
          </Text>
        )}
      </View>
      {updatedCell}
      {/* The room `RankedLinks` is drawn over: a button of its own, beside the row's. */}
      <View style={styles.linksCell} />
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
    ownerCell: { width: COLUMNS.owner, flexDirection: "row", alignItems: "center", gap: space.x2 },
    ownerName: { color: colors.text2, flexShrink: 1 },
    updatedCell: { width: COLUMNS.updated },
    linksCell: { width: COLUMNS.links },
    links: { position: "absolute", top: 0, right: 0, bottom: 0, justifyContent: "center" },
    link: { minHeight: 32, minWidth: 32, justifyContent: "center", alignItems: "flex-end" },
    /** The mid row's narrower cell: "3d", its right edge the row's. */
    updatedCellMid: { width: 36, alignItems: "flex-end" },
    // Never narrower than the face and "3d", so a long name gives way and the two columns stay in line.
    trailMid: { gap: space.x3, flexShrink: 1, minWidth: 18 + space.x3 + 36 },
    linkHover: { color: colors.noteLink, textDecorationLine: "underline" },
    muted: { color: colors.text2, fontVariant: ["tabular-nums"] },
    warn: { color: colors.warnText, fontVariant: ["tabular-nums"] },
  });
