/**
 * The end of a ranked List row (`RankedList.tsx`), at the List's density: the mock's columns when wide, a mid
 * row beside an open panel, the phone's face and bar. Its "N PRs" opens them on GitHub (Dev2, 2026-12-07).
 */

import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Dot } from "../../../../design/components/Dot";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { OwnerFace, type Face } from "../Glyphs";
import { ownerLabel, type OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import { faceFor } from "../taskFace";
import { ProgressMeter } from "../ProgressMeter";
import { percentOf, ownersOf } from "../taskProps";
import { lifecycleWord, rowStepsOf, statusLineOption } from "./statusLineOptions";
import { daysAgo, daysBetween, healthOf, shortAgo, STALE_DAYS } from "./projectFilters";
import { prRefsOf, prUrl, type PrWritten } from "./prState";
import { sheetPrsOf, withLinePrs } from "./sheetPrs";
import { isProjectId } from "./projectIds";

/** The table's columns after the name, as the mock lays them out: health, owner, done, updated, links. */
export const COLUMNS = { health: 116, owner: 128, done: 128, updated: 44, links: 52 } as const;
/** How much the List has room for (`densityOf` in `RankedList.tsx`). */
export type ListDensity = "wide" | "mid" | "narrow";

/**
 * A row's end, in the mock's columns: health, owner, a bar and its percent, Updated, and Links.
 * On a phone, the mock's one line: the owner's face and the bar with its percent, and a health
 * dot only for a row that needs a look (Steve Jobs's review of the mock, 2026-12-05).
 */
export function RankedTrail({
  item,
  now,
  density,
  repos,
  onLinks,
  done,
  faceOf,
  owners,
  sheet,
}: {
  item: FolderItem;
  now: number;
  density: ListDensity;
  repos: readonly string[] | undefined;
  /** The pull requests sheet's index by project id (`sheetPrs.ts`): counted before the `prs:` line, as the panel lists them. */
  sheet?: ReadonlyMap<string, readonly PrWritten[]>;
  onLinks: (refs: PrWritten[], x: number, y: number) => void;
  done: boolean;
  faceOf: ((owner: string) => Face) | undefined;
  owners: OwnerChoice | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const health = healthOf(item, now);
  const owner = ownersOf(item.properties)[0];
  const percent = percentOf(item.properties);
  const face = faceFor({ ...(faceOf === undefined ? {} : { faceOf }), ...(owners === undefined ? {} : { owners }) }, owner);
  const stale = !done && item.updatedAt !== null && daysBetween(item.updatedAt, now) >= STALE_DAYS;
  const updated = item.updatedAt === null ? null : shortAgo(item.updatedAt, now);
  const narrow = density === "narrow";
  const refs = useMemo(
    () => withLinePrs(sheet === undefined ? [] : sheetPrsOf(sheet, isProjectId(item.properties.id) ? String(item.properties.id) : null), prRefsOf(item.properties, repos)),
    [sheet, item.properties, repos],
  );
  const meter =
    percent === null ? (
      <Text variant="meta" style={done ? styles.muted : styles.warn} accessibilityLabel="No percent">
        —
      </Text>
    ) : (
      <ProgressMeter done={percent} total={100} label={`${percent}%`} wide={density === "wide"} short={density !== "wide"} testID="projects-meter" />
    );
  if (narrow) {
    return (
      <View style={[styles.trail, styles.trailNarrow]} testID="projects-trail">
        <OwnerFace face={face} size={18} />
        <View style={styles.phoneDone} testID="projects-percent">
          {meter}
        </View>
      </View>
    );
  }
  const linksCell = (
    <View style={density === "wide" ? styles.linksCell : styles.linksCellMid}>
      {refs.length === 0 ? null : <PrCount refs={refs} onPress={onLinks} />}
    </View>
  );
  const updatedCell = (
    <View style={density === "wide" ? styles.updatedCell : styles.updatedCellMid}>
      {updated === null ? null : (
        <Text variant="meta" style={stale ? styles.warn : styles.muted} accessibilityLabel={`Updated ${daysAgo(item.updatedAt!, now)}`} testID="projects-updated">
          {updated}
        </Text>
      )}
    </View>
  );
  if (density === "mid") {
    // Beside an open panel in a laptop window: the name keeps the room, health is a dot where it needs a look, the owner a face.
    return (
      <View style={[styles.trail, styles.trailMid]} testID="projects-trail">
        <View style={styles.dotCell}>
          {done || health.tone === "ok" ? null : (
            <View accessibilityLabel={health.label} testID="projects-health">
              <Dot tone={health.tone} />
            </View>
          )}
        </View>
        <OwnerFace face={face} size={18} />
        <View style={styles.phoneDone} testID="projects-percent">
          {meter}
        </View>
        {updatedCell}
        {linksCell}
      </View>
    );
  }
  return (
    <View style={styles.trail} testID="projects-trail">
      <View style={[styles.healthCell, statusLineOption() !== 0 && { width: COLUMNS.health + 22 }]}>
        {done ? null : (
          statusLineOption() === 0 ? (
            <Pill tone={health.tone} flat testID="projects-health">
              {health.label}
            </Pill>
          ) : (
            (() => {
              const steps = rowStepsOf(item.path);
              const shown = statusLineOption() === 4 && steps !== undefined ? lifecycleWord(steps) : health;
              return (
                <Pill tone={shown.tone} dot dashed={statusLineOption() === 1 && shown.label.startsWith("No update")} numberOfLines={1} testID="projects-health">
                  {shown.label}
                </Pill>
              );
            })()
          )
        )}
      </View>
      <View style={styles.ownerCell}>
        <OwnerFace face={face} size={18} />
        {owner === undefined ? null : (
          <Text variant="meta" numberOfLines={1} style={styles.ownerName} testID="projects-owner">
            {ownerLabel(owners, owner)}
          </Text>
        )}
      </View>
      <View style={styles.doneCell} testID="projects-percent">
        {meter}
      </View>
      {updatedCell}
      {linksCell}
    </View>
  );
}

/** "3 PRs", pressed to open them on GitHub (Dev2, 2026-12-07): one opens at once, several ask which. */
function PrCount({ refs, onPress }: { refs: PrWritten[]; onPress: (refs: PrWritten[], x: number, y: number) => void }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const words = refs.length === 1 ? "1 PR" : `${refs.length} PRs`;
  const one = refs.length === 1 ? prUrl(refs[0]!) : null;
  return (
    <Pressable
      ref={ref}
      onPress={() => ref.current?.measureInWindow((x, y, _width, height) => onPress(refs, x, y + height + 4))}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      role={one === null ? "button" : "link"}
      accessibilityLabel={one === null ? `${words}: choose one to open on GitHub` : `Open pull request #${refs[0]!.number} on GitHub`}
      hitSlop={6}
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
    trail: { flexDirection: "row", alignItems: "center", gap: space.x3, flexShrink: 0, marginLeft: "auto" as never },
    /** A phone row's end: face, bar and percent, close together so the name keeps the room. */
    trailNarrow: { gap: space.x2 },
    healthCell: { width: COLUMNS.health },
    ownerCell: { width: COLUMNS.owner, flexDirection: "row", alignItems: "center", gap: space.x2 },
    ownerName: { color: colors.text2, flexShrink: 1 },
    doneCell: { width: COLUMNS.done },
    updatedCell: { width: COLUMNS.updated },
    linksCell: { width: COLUMNS.links },
    /** The mid row's narrower cells: "3d" and "12 PRs" at their own widths. */
    updatedCellMid: { width: 36 },
    linksCellMid: { width: 48 },
    dotCell: { width: 8, alignItems: "center" },
    trailMid: { gap: space.x2 },
    linkHover: { color: colors.text, textDecorationLine: "underline" },
    muted: { color: colors.text2, fontVariant: ["tabular-nums"] },
    warn: { color: colors.warnText, fontVariant: ["tabular-nums"] },
    /** A phone row's short bar and percent, the mock's 54-wide column. */
    phoneDone: { width: 56 },
  });
