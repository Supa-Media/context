/**
 * One card on a project's Board (the approved artboard): its priority (old look only) and
 * first tag, its name, how far along it is — a bar and "2/4" — for a
 * task that holds subtasks, when it is due, its estimate ("M"), and whose it
 * is as a face.
 *
 * With the Projects redesign on, a project's card keeps this body and adds its
 * step track (`FolderAppViews.board.CardSteps`) under its name in place of the bar and
 * "2/4": the track is how the guide's card shows how far along it is. On Lanes,
 * `showFace` is off because the lane's head already shows whose it is.
 *
 * Moving it is its status, two ways that land in the same write: drag it to
 * another column with a pointer (`boardDrag.web.ts`), or press its status
 * and pick — the only way on a phone or from a keyboard, so for somebody who
 * may write it is always drawn, never hidden until hover. A member sees the
 * card with nothing to press but the card itself.
 *
 * A card is `chipFill` on a `line` hairline, not `surface2` — in the dark
 * palette `surface2` is the page, and the card would vanish.
 */

import { useWaitingRow, useWaitingTarget } from "../../../offline/changes/WaitingRow";
import { withSyncMark } from "../SyncMarkDot";
import { useState } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useCardDrag } from "./boardDrag";
import { useNoteIntent } from "../noteIntent";
import { useHoverIntent } from "../../../design/useHoverIntent";
import { OwnerFace, PriorityGlyph } from "./Glyphs";
import type { ItemActions } from "./items";
import { NEW_FRONT_NOTE, type FolderItem } from "./model";
import { progressPercent } from "./ProgressMeter";
import { projectAreaTag } from "./projectAreas";
import { PropertyValue } from "./PropertyValue";
import { faceFor } from "./taskFace";
import { allTagsOf, dueOf, dueWord, estimateOf, ownersOf, percentOf } from "./taskProps";
import { projectsLook } from "./projectsLook";
import { StatusWords } from "../../../design/components/StatusWords";
import { statusWhy } from "./statusWhy";
import { estimateLabel } from "./EstimateCell";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import type { FolderListSource } from "../listBlock/model";
import type { AppCard } from "@context/sdk/folder";
import { folderApp } from "./appHost/appViews";

export function BoardCard({
  item,
  now,
  actions,
  compact,
  done,
  lifted,
  onLift,
  lifecycleSource,
  showFace = true,
  hideUnless,
}: {
  item: FolderItem;
  now: number;
  actions: ItemActions;
  compact: boolean;
  /** In a Done column: its name is drawn a step quieter. */
  done: boolean;
  lifted: boolean;
  onLift: (lifted: boolean) => void;
  /** The page's source of files, to read a project's own lifecycle for its step track (redesign only). */
  lifecycleSource?: FolderListSource;
  /** Whether the owner's face is drawn (off on Lanes, where the lane's head already shows it). */
  showFace?: boolean;
  /** Drawn only when this says so of the card's own lifecycle ("Waiting on me", `FolderAppViews.board.keeps`); absent, always drawn. */
  hideUnless?: (card: AppCard | null) => boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  const intent = useNoteIntent();
  const hoverIntent = useHoverIntent(item.kind === "note" && intent !== undefined ? () => intent(item.path) : undefined);
  const edit = actions.onChoose;
  const ref = useCardDrag({ path: item.path, enabled: edit !== null, onStart: () => onLift(true), onEnd: () => onLift(false) });
  const tag = allTagsOf(item)[0];
  const due = dueOf(item.properties);
  // The area the project serves, on the card's bottom line (the owner, 2026-11-25).
  const area = projectAreaTag(item.properties, null);
  const estimate = estimateOf(item.properties);
  const owners = ownersOf(item.properties);
  // The card says why, in status words (the approved pages mock, 2026-12-09): "Waiting on Lin", "Blocked: no data".
  const why = statusWhy(item.status, item.status === "" ? null : actions.toneOf(item.status), item.properties);
  // "Not started" gives no reason, and its column already says it, so the card says nothing; a writer finds the
  // status menu there under the pointer or by Tab (Mock Verifier, #674).
  const bare = why.tone === "quiet";
  const redesign = projectsLook.redesign;
  // With the redesign on, a project's own `percent:` draws the bar when it has no subtasks to count.
  const percent = redesign && item.progress === null ? percentOf(item.properties) : null;
  // The redesign draws no bar, percent or fraction on a card: the step track says how far along it is.
  const progress = redesign ? null : (item.progress ?? (percent === null ? null : { done: percent, total: 100 }));
  // The step track reads the project's own lifecycle (redesign only).
  const lifecycle = folderApp.board.useCard(redesign ? lifecycleSource : undefined, item.path, item.kind === "folder" ? "folder" : "note");
  const waiting = useWaitingRow(item.target, item.label, actions);
  const cardRef = useWaitingTarget(item.target, "card");
  const selected = actions.selected === item.path;
  // A card outside the loop the page shows is not drawn at all (the Board's columns stay, empty).
  if (hideUnless !== undefined && !hideUnless(lifecycle)) return null;
  const frame = [styles.card, hovered && styles.cardHover, selected && styles.cardSelected, edit !== null && !compact && styles.grab];
  const details = (
    <>
      {redesign && lifecycleSource !== undefined ? (
        <View style={styles.steps}>
          <folderApp.board.CardSteps card={lifecycle} />
        </View>
      ) : null}
      {progress === null ? null : (
        <View
          style={styles.bar}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
          aria-label={`${progress.done} of ${progress.total} done`}
          testID="folder-card-bar"
        >
          <View style={[styles.fill, { width: `${progressPercent(progress.done, progress.total)}%` }]} />
        </View>
      )}
      <View style={styles.line}>
        {progress === null ? null : (
          <Text variant="meta" numberOfLines={1} style={styles.fraction} testID="folder-card-progress">
            {percent !== null ? `${percent}%` : `${progress.done}/${progress.total}`}
          </Text>
        )}
        {area === undefined ? null : (
          <Text variant="meta" numberOfLines={1} style={styles.meta} testID="folder-card-area">
            {area.label}
          </Text>
        )}
        {due === null ? null : (
          <Text variant="meta" numberOfLines={1} style={styles.meta} testID="folder-card-due">
            {`Due ${dueWord(due, now)}`}
          </Text>
        )}
        {estimate === null ? null : (
          <Text variant="meta" style={styles.estimate} accessibilityLabel={estimateLabel(estimate)} testID="folder-card-estimate">
            {estimate}
          </Text>
        )}
        <View style={styles.push} />
        {edit === null ? null : (
          <PropertyValue
            property="status"
            value={item.status}
            choices={actions.choices("status")}
            sections={actions.statusMenu}
            onEditList={actions.onEditStatuses}
            savesTo={item.creates ? NEW_FRONT_NOTE : null}
            onChoose={(value) => edit(item, "status", value)}
            variant="meta"
            style={[styles.meta, styles.why]}
            quiet={bare}
            lead={
              <StatusWords tone={why.tone} variant="meta" numberOfLines={1} style={styles.why} testID="folder-card-status-words">
                {why.words}
              </StatusWords>
            }
            glyph
            testID="folder-card-status"
          />
        )}
        {edit === null && !bare ? (
          <StatusWords tone={why.tone} variant="meta" numberOfLines={1} style={styles.why} testID="folder-card-status-words">
            {why.words}
          </StatusWords>
        ) : null}
        {showFace ? <OwnerFace face={faceFor(actions, owners[0])} /> : null}
        {showFace && owners.length > 1 ? (
          <Text variant="meta" style={styles.meta} accessibilityLabel={`and ${owners.length - 1} more`} testID="folder-card-more-owners">
            {`+${owners.length - 1}`}
          </Text>
        ) : null}
      </View>
    </>
  );
  // Keep the whole card as the link when there is no sign. Otherwise the
  // frame holds the link, the independent action and the details below it.
  return (
    <View ref={ref as never} style={[lifted && styles.lifted, waiting && frame]} testID="folder-card-drag">
      <Pressable
        ref={cardRef}
        onPress={() => actions.onOpen(item)}
        onPressIn={item.kind === "note" && intent !== undefined ? hoverIntent.pressIn : undefined}
        onHoverIn={() => {
          setHovered(true);
          hoverIntent.hoverIn();
        }}
        onHoverOut={() => {
          setHovered(false);
          hoverIntent.hoverOut();
        }}
        role="link"
        aria-current={selected ? "true" : undefined}
        accessibilityLabel={withSyncMark(item.kind === "folder" ? `${item.label}, folder` : item.label, waiting?.sync)}
        style={waiting ? styles.heading : frame}
        testID="folder-card"
      >
        {/* The redesign's cards carry no priority (the approved mock; the Mock Verifier's grade of main, 2026-12-15, failed
            "P0-P4 on every card"). Priority is the List's grouping and the panel's Priority row. */}
        {redesign ? null : item.priority === null && tag === undefined ? null : (
          <View style={styles.line}>
            <PriorityGlyph priority={item.priority} />
            <View style={styles.push} />
            {tag === undefined ? null : (
              <SketchBox look="tape" color={colors.text} seed={`card-tag:${tag}`} style={styles.tagBox}>
                <Text variant="meta" numberOfLines={1} style={styles.tag} testID="folder-card-tag">
                  {isolateForDisplay(tag)}
                </Text>
              </SketchBox>
            )}
          </View>
        )}
        <Text variant="body" numberOfLines={2} style={done ? styles.nameDone : styles.name}>
          {item.label}
        </Text>
        {waiting === null ? details : null}
      </Pressable>
      {waiting?.sign}
      {waiting === null ? null : (
        <Pressable tabIndex={-1} accessible={false} onPress={() => actions.onOpen(item)} style={styles.heading}>
          {details}
        </Pressable>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /** The why words give way before the face: they end in an ellipsis rather than push it off the card. */
    why: { flexShrink: 1, minWidth: 0 },
    card: {
      backgroundColor: colors.chipFill,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      paddingVertical: space.x3,
      paddingHorizontal: space.x3,
      gap: space.x2,
    },
    heading: { gap: space.x2 },
    cardHover: { borderColor: colors.lineStrong },
    cardSelected: { borderColor: colors.accent },
    // Web only, and not in `ViewStyle`s cursor names: asserted through, as `AppFrame` does for its resize cursor.
    grab: { cursor: "grab" as unknown as ViewStyle["cursor"] },
    lifted: { opacity: 0.4 },
    line: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      minWidth: 0,
    },
    push: { flexGrow: 1, flexShrink: 1 },
    // Laid out at the card's width, but adds nothing to how wide the card asks to be: a long step track would otherwise
    // widen every column of a sideways-scrolling Board (its content sizes to what the cards ask for).
    steps: { width: 0, minWidth: "100%" },
    // A tag is a strip of paper tape (owner, 2026-11-04, `design/components/sketch`).
    tagBox: { flexShrink: 1, paddingHorizontal: space.x2, paddingVertical: 2 },
    tag: { flexShrink: 1, color: colors.text2 },
    name: { color: colors.text },
    nameDone: { color: colors.muted },
    bar: {
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.lineStrong,
      overflow: "hidden",
    },
    fill: { height: "100%", backgroundColor: colors.accent },
    meta: { flexShrink: 1, color: colors.muted },
    fraction: {
      flexShrink: 0,
      color: colors.muted,
      fontVariant: ["tabular-nums"],
    },
    estimate: {
      flexShrink: 0,
      color: colors.text2,
      fontWeight: "600",
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.sm,
      paddingHorizontal: 5,
    },
  });
