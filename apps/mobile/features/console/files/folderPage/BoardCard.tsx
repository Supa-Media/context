/**
 * One card on a project's Board (the approved artboard): its priority and
 * first tag, its name, how far along it is — a bar and "2/4" — for a
 * task that holds subtasks, when it is due, its estimate ("M"), and whose it
 * is as a face.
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

import { useState } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { Text } from "../../../design/components/Text";
import { leading, pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useCardDrag } from "./boardDrag";
import { useNoteIntent } from "../noteIntent";
import { useHoverIntent } from "../../../design/useHoverIntent";
import { OwnerFace, PriorityGlyph } from "./Glyphs";
import type { ItemActions } from "./items";
import { NEW_FRONT_NOTE, type FolderItem } from "./model";
import { progressPercent } from "./ProgressMeter";
import { projectAreaTag } from "./areas/areaProjects";
import { PropertyValue } from "./PropertyValue";
import { faceFor } from "./taskFace";
import { allTagsOf, dueOf, dueWord, estimateOf, ownersOf, percentOf, priorityWord } from "./taskProps";
import { projectsLook } from "./projectsLook";
import { StatusWords } from "../../../design/components/StatusWords";
import { statusWhy } from "./statusWhy";
import { estimateLabel } from "./EstimateCell";
import { SketchBox } from "../../../design/components/sketch/SketchBox";

export function BoardCard({
  item,
  now,
  actions,
  compact,
  done,
  lifted,
  onLift,
}: {
  item: FolderItem;
  now: number;
  actions: ItemActions;
  compact: boolean;
  /** In a Done column: its name is drawn a step quieter. */
  done: boolean;
  lifted: boolean;
  onLift: (lifted: boolean) => void;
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
  const progress = item.progress ?? (percent === null ? null : { done: percent, total: 100 });
  const selected = actions.selected === item.path;
  return (
    <View ref={ref as never} style={lifted && styles.lifted} testID="folder-card-drag">
      <Pressable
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
        accessibilityLabel={item.kind === "folder" ? `${item.label}, folder` : item.label}
        style={[styles.card, hovered && styles.cardHover, selected && styles.cardSelected, edit !== null && !compact && styles.grab]}
        testID="folder-card"
      >
        {redesign ? (
          // With the redesign on, a project says its priority in a flat Pill, "P1" (Dev, 2026-12-08); with none, no line.
          item.priority === null ? null : (
            <View style={styles.line}>
              <StatusWords tone="quiet" variant="pill" testID="folder-card-priority">
                {priorityWord(item.priority)}
              </StatusWords>
            </View>
          )
        ) : item.priority === null && tag === undefined ? null : (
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
        <View style={[styles.line, styles.lineTop]} testID="folder-card-line">
          {progress === null ? null : (
            <Text variant="meta" numberOfLines={1} style={[styles.fraction, styles.onLine1]} testID="folder-card-progress">
              {percent !== null ? `${percent}%` : `${progress.done}/${progress.total}`}
            </Text>
          )}
          {area === undefined ? null : (
            <Text variant="meta" numberOfLines={1} style={[styles.meta, styles.onLine1]} testID="folder-card-area">
              {area.label}
            </Text>
          )}
          {due === null ? null : (
            <Text variant="meta" numberOfLines={1} style={[styles.meta, styles.onLine1]} testID="folder-card-due">
              {`Due ${dueWord(due, now)}`}
            </Text>
          )}
          {estimate === null ? null : (
            <Text variant="meta" style={[styles.estimate, styles.onLine1Boxed]} accessibilityLabel={estimateLabel(estimate)} testID="folder-card-estimate">
              {estimate}
            </Text>
          )}
          <View style={[styles.push, styles.pushFirst]} />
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
              lead={<StatusWords tone={why.tone} variant="meta" numberOfLines={2} style={[styles.why, styles.onLine1Boxed]} testID="folder-card-status-words">{why.words}</StatusWords>}
              glyph
              testID="folder-card-status"
            />
          )}
          {edit === null && !bare ? (
            <StatusWords tone={why.tone} variant="meta" numberOfLines={2} style={[styles.why, styles.onLine1Boxed]} testID="folder-card-status-words">
              {why.words}
            </StatusWords>
          ) : null}
          <OwnerFace face={faceFor(actions, owners[0])} />
          {owners.length > 1 ? (
            <Text variant="meta" style={[styles.meta, styles.onLine1]} accessibilityLabel={`and ${owners.length - 1} more`} testID="folder-card-more-owners">
              {`+${owners.length - 1}`}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

/**
 * The bottom line's first line is the owner's face, 24 tall, and a meta line is shorter, so with the row's items at
 * the top each one steps down to sit centred on the face, where `alignItems: "center"` used to put it. A boxed item
 * (the estimate's 1px borders, status words' 2px room under the mark) is 2 taller and steps down 1 less.
 */
const FACE = 24;
const META_LINE = leading(pointerType.meta, 1.55);
const LINE_1 = (FACE - META_LINE) / 2;
const LINE_1_BOXED = (FACE - META_LINE - 2) / 2;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /**
     * The why words give way before the face: they wrap to 2 lines and then end in an ellipsis rather than push it
     * off the card (Urkel, 2026-12-12). The face, the +N, the due and the estimate stay on line 1.
     */
    why: { flexShrink: 1, minWidth: 0 },
    /** The bottom line only: items sit at the top, so a 2-line why grows down and leaves line 1 where it was. */
    lineTop: { alignItems: "flex-start" },
    onLine1: { marginTop: LINE_1 },
    onLine1Boxed: { marginTop: LINE_1_BOXED },
    /** The spacer gives way first: the why claims the width before the spacer does. */
    pushFirst: { flexBasis: 0 },
    card: {
      backgroundColor: colors.chipFill,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      paddingVertical: space.x3,
      paddingHorizontal: space.x3,
      gap: space.x2,
    },
    cardHover: { borderColor: colors.lineStrong },
    cardSelected: { borderColor: colors.accent },
    // Web only, and not in `ViewStyle`s cursor names: asserted through, as `AppFrame` does for its resize cursor.
    grab: { cursor: "grab" as unknown as ViewStyle["cursor"] },
    lifted: { opacity: 0.4 },
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minWidth: 0 },
    push: { flexGrow: 1, flexShrink: 1 },
    // A tag is a strip of paper tape (owner, 2026-11-04, `design/components/sketch`).
    tagBox: { flexShrink: 1, paddingHorizontal: space.x2, paddingVertical: 2 },
    tag: { flexShrink: 1, color: colors.text2 },
    name: { color: colors.text },
    nameDone: { color: colors.muted },
    bar: { height: 4, borderRadius: 2, backgroundColor: colors.lineStrong, overflow: "hidden" },
    fill: { height: "100%", backgroundColor: colors.accent },
    meta: { flexShrink: 1, color: colors.muted },
    fraction: { flexShrink: 0, color: colors.muted, fontVariant: ["tabular-nums"] },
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
