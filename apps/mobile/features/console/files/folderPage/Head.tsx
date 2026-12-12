/**
 * The top of a folder page: its title with the List · Board switch beside it,
 * and — for a folder that is a project, or can become one — the
 * quiet property line and the first paragraph of its front note (spec A5).
 *
 * ## The property line
 *
 * `active · Seyi · priority high · updated 2h ago`: words separated by `·`,
 * no pills, no boxes, nothing drawn for an unset property. Status and owner
 * open the same choices a list's values do, for somebody who may write;
 * everybody else reads plain words. A plain folder shows just `Set status`
 * to a writer, which is how "do this" becomes a project in one press — and
 * the write goes to its front note, or creates `overview.md` when it has
 * none, which the menu says before anything is pressed.
 *
 * ## The switch
 *
 * Plain words, no track and no fill: the chosen one in ink with a pencil
 * underline under it (`SketchMark`, look `underline`), the others in `text2`.
 * It sits on the title's own row so it costs no line of its own. There were
 * three until the owner merged Notes into List (2026-10-14: "they are very
 * similar. It's just that for projects, we have special UI on it").
 *
 * ## The chaos line
 *
 * Under the title row, never beside it: squeezed between a long project name
 * and the switch it wrapped the name onto two lines and ellipsised itself to
 * "calm…" (the owner, 2026-10-14: "it just kind of squished everything").
 * The title and the switch keep the row; the line reads as the page's first
 * quiet fact, as it already did under a phone's big title.
 *
 * ## A built-in folder
 *
 * Its job's drawn icon on a paper tile in place of an emoji (board 9 of the
 * system folders set), and, when its name no longer says the job, one plain
 * line under the title saying which built-in folder it is and what lands in
 * it: "Built-in Inbox. Unfiled captures. …" (`builtInLine`). No tint, no box.
 *
 * Tex's folder has the same one line, saying its notes are kept with Tex
 * (`TEX_HOME_LINE`).
 */

import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { TEX_FIGURE_ICON } from "@context/shared/src/folderIcons.cjs";
import { Settle } from "../../../design/components/Settle";
import { Text } from "../../../design/components/Text";
import { EmojiGlyph } from "../../emoji/EmojiGlyph";
import { JobIcon } from "../jobIcons/JobIcon";
import { TEX_HOME_LINE, builtInLine } from "../jobIcons/folderJobs";
import { JOB_LABEL, ROLE_DESCRIPTION } from "@context/shared/src/folderRoles.cjs";
import { isNestedJobIcon, jobOfIcon, twinJobOfIcon } from "../jobIcons/marker";
import { fonts, leading, pointerType, space, touchType, tracking } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { shortWhen } from "../listBlock/words";
import { NEW_FRONT_NOTE, type FolderPageView, type FolderSummary } from "./model";
import type { StatusMenuSection } from "./statuses";
import { PropertyValue } from "./PropertyValue";
import type { OwnerChoice } from "./items";

const VIEWS: ReadonlyArray<{ view: FolderPageView; label: string }> = [
  { view: "list", label: "List" },
  { view: "board", label: "Board" },
];

/** A projects folder with the redesign on: its List, its Board and its Lanes (the plan, 2026-12-05). */
export const PROJECT_VIEWS: ReadonlyArray<{ view: FolderPageView; label: string }> = [
  { view: "list", label: "List" },
  { view: "board", label: "Board" },
  { view: "lanes", label: "Lanes" },
];

/** The Areas folder's two views: its outline, and its accountability chart (`areas/`). */
export const AREA_VIEWS: ReadonlyArray<{ view: FolderPageView; label: string }> = [
  { view: "list", label: "List" },
  { view: "chart", label: "Chart" },
];

/** Shown after status and owner when set, as `priority high`. */
const QUIET_KEYS = ["priority", "due"];

export function ViewSwitch({
  view,
  onChange,
  compact,
  views = VIEWS,
}: {
  view: FolderPageView;
  onChange: (view: FolderPageView) => void;
  compact: boolean;
  views?: ReadonlyArray<{ view: FolderPageView; label: string }>;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.switch, compact && styles.switchCompact]} role="tablist" accessibilityLabel="Show this folder as" testID="folder-view-switch">
      {views.map(({ view: each, label }) => (
        <SwitchWord key={each} label={label} on={view === each} compact={compact} onPress={() => onChange(each)} testID={`folder-view-${each}`} />
      ))}
    </View>
  );
}

function SwitchWord({ label, on, compact, onPress, testID }: { label: string; on: boolean; compact: boolean; onPress: () => void; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      role="tab"
      aria-selected={on}
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      hitSlop={compact ? 6 : 2}
      testID={testID}
    >
      {/* The word is measured by its box, and the pencil underline is drawn under the chosen one only (as `LoopChoice` does). */}
      <SketchBox look={on ? "underline" : null} color={colors.text} seed={label} style={styles.wordBox} testID={`${testID}-word`}>
        <Text variant="tree" style={[styles.word, hovered && styles.wordHover, on && styles.wordOn]}>
          {label}
        </Text>
      </SketchBox>
    </Pressable>
  );
}

export function FolderHead({
  title,
  icon = null,
  onOpenTitle,
  switcher,
  actions,
  children,
  large = false,
  pageTitle = false,
  plain = false,
  countLine = null,
}: {
  title: string;
  /**
   * A plain folder's page (ui-guide 4, Dec 9): the same head as a note's. The serif note title with no tile beside
   * it, a built-in folder named by its display name, and one muted line under it. The projects and areas pages keep
   * their own head, so they pass `false`.
   */
  plain?: boolean;
  /** Plain folders only: the muted count line ("1 note · 2 folders"), when the folder has no description and no built-in line. */
  countLine?: string | null;
  /** The emoji somebody gave this folder, drawn before its title as it is beside its name in every listing. */
  icon?: string | null;
  /** A phone's page: Home's big title, so a folder reads as a place (board 07). */
  large?: boolean;
  /** On a desktop, a page's heading rather than a note's: the Projects List's "Projects" at the `h2` size (the approved mock). */
  pageTitle?: boolean;
  /** Opens the front note; absent when there is none to open. */
  onOpenTitle?: () => void;
  switcher: ReactNode;
  /** After the switch: the website folder's Publish, and a phone's two folder buttons. */
  actions?: ReactNode;
  /** The property line, the lede, the visibility sentence. */
  children?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const job = jobOfIcon(icon);
  const twin = twinJobOfIcon(icon);
  // Tex's folder draws Tex's marker, which `jobOfIcon` does not read as a built-in job.
  const texHome = icon === TEX_FIGURE_ICON;
  // A plain folder's built-in job is drawn as a word, its display name (`JOB_LABEL`), and its line is the job's description.
  const drawnJob = job ?? twin;
  const shownTitle = plain && drawnJob !== null ? JOB_LABEL[drawnJob] : title;
  // The icon tile is not drawn beside a plain folder's title: the drawing is the folder's icon in its listing, not a heading.
  const tileShown = icon !== null && !(plain && drawnJob !== null);
  const jobLine = plain
    ? texHome
      ? TEX_HOME_LINE
      : job === null
        ? null
        : (ROLE_DESCRIPTION as Readonly<Record<string, string>>)[job] ?? `Built-in ${JOB_LABEL[job]}.`
    : texHome
      ? TEX_HOME_LINE
      : job === null
        ? null
        : builtInLine(job, title);
  const line = plain ? jobLine ?? countLine : jobLine;
  const heading = (
    <Text
      variant="noteTitle"
      role="heading"
      aria-level={2}
      style={[
        plain ? [styles.notePage, large && styles.notePageLarge] : [styles.title, pageTitle && !large && styles.titlePage, large && styles.titleLarge],
        hovered && styles.titleHover,
      ]}
    >
      {shownTitle}
    </Text>
  );
  return (
    /*
      What is under the title answers late — the chaos line, the status line,
      the about's words — so the head eases to its height rather than pushing
      the list down a frame at a time (the owner, 2026-10-14: "When the about
      content loads in a folder, everything is jumpy"). The title row is in
      the box too, so the page column's gap between the head's parts is the
      box's own and an empty head adds none.
    */
    <Settle testID="folder-head-settle" contentStyle={styles.stack}>
      <View style={[styles.head, large && styles.headLarge]} testID="folder-head-row">
        <View style={[styles.titleBox, tileShown && styles.titleRow]}>
          {!tileShown ? null : job !== null ? (
            <JobIcon job={job} size={large ? TILE_LARGE : TILE} tile nested={isNestedJobIcon(icon)} testID="folder-head-job" />
          ) : twin !== null ? (
            <JobIcon job={twin} size={large ? TILE_LARGE : TILE} tile archived testID="folder-head-twin" />
          ) : (
            <EmojiGlyph
              emoji={icon}
              size={large ? ICON_LARGE : ICON}
              textStyle={large ? styles.iconLarge : styles.icon}
              testID="folder-head-icon"
            />
          )}
          {/* Beside an icon, the title shrinks and ellipsises rather than pushing the row. */}
          <View style={tileShown ? styles.titleText : undefined}>
          {onOpenTitle === undefined ? (
            heading
          ) : (
            <Pressable
              role="link"
              accessibilityLabel={`Open ${title}`}
              onPress={onOpenTitle}
              onHoverIn={() => setHovered(true)}
              onHoverOut={() => setHovered(false)}
              testID="folder-title-open"
            >
              {heading}
            </Pressable>
          )}
          </View>
        </View>
        {large ? null : switcher}
        {actions}
      </View>
      {/* On a phone the switch gets its own line: beside a large title it broke the name mid-word. */}
      {large && switcher !== null && switcher !== undefined ? <View style={styles.switchRow}>{switcher}</View> : null}
      {line === null ? null : (
        <Text variant="meta" style={plain ? styles.lineMuted : styles.jobLine} testID={jobLine === null ? "folder-head-count" : "folder-head-built-in"}>
          {line}
        </Text>
      )}
      {children}
    </Settle>
  );
}

export function PropertyLine({
  summary,
  compact,
  now,
  choices,
  statusMenu,
  owners,
  onChoose,
  area,
}: {
  summary: FolderSummary;
  compact: boolean;
  now: number;
  choices: (key: string) => readonly string[];
  /** The groups this folder's own status is chosen from: its parent's status list. */
  statusMenu?: readonly StatusMenuSection[];
  /** Where the owner is picked from; see `ItemActions.owners`. */
  owners?: OwnerChoice;
  /** Null for somebody who may not write. */
  onChoose: ((key: string, value: string | null) => void) | null;
  /** A project's area: the areas it can serve, each read by its name (`areas/areaProjects.ts`). Absent off a project. */
  area?: { readonly choices: readonly string[]; readonly named: (folder: string) => string };
}) {
  const styles = useThemedStyles(makeStyles);
  const variant = compact ? "rowValueTouch" : "tree";
  const text = (key: string): string => {
    const raw = summary.properties[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" ? value.trim() : "";
  };
  const status = text("status");
  const owner = text("owner");
  const savesTo = summary.creates ? NEW_FRONT_NOTE : null;
  const parts: ReactNode[] = [];
  const editable = (key: string, value: string) => (
    <PropertyValue
      key={key}
      property={key}
      value={value}
      choices={choices(key)}
      {...(key === "status" && statusMenu !== undefined ? { sections: statusMenu } : {})}
      {...(key === "owner" && owners !== undefined ? { owners } : {})}
      savesTo={savesTo}
      onChoose={onChoose === null ? null : (next) => onChoose(key, next)}
      variant={variant}
      style={styles.value}
      testID={`folder-property-${key}`}
    />
  );
  if (status !== "" || onChoose !== null) parts.push(editable("status", status));
  // Owner is offered once there is a status: a plain folder asks one question.
  if (owner !== "" || (onChoose !== null && status !== "")) parts.push(editable("owner", owner));
  // Which area the project serves, after its owner: "area Finance", or "Set area" to a writer (the owner, 2026-11-25).
  const areaValue = text("area");
  if (area !== undefined && status !== "" && (areaValue !== "" || onChoose !== null)) {
    parts.push(
      <View key="area" style={styles.areaPart}>
        {areaValue === "" ? null : (
          <Text variant={variant} style={styles.value}>
            {"area "}
          </Text>
        )}
        <PropertyValue
          property="area"
          value={areaValue}
          choices={area.choices}
          named={area.named}
          unsetLabel={onChoose === null ? undefined : "Set area"}
          savesTo={savesTo}
          onChoose={onChoose === null ? null : (next) => onChoose("area", next)}
          variant={variant}
          style={styles.value}
          testID="folder-property-area"
        />
      </View>,
    );
  }
  for (const key of QUIET_KEYS) {
    const value = text(key);
    // A priority reads as the cards do (the approved mock): "P0" or "P1" only; P2 to P4 say nothing here.
    if (key === "priority") {
      const rank = /^p?([0-4])$/i.exec(value.trim());
      if (rank !== null) {
        if (Number(rank[1]) > 1) continue;
        parts.push(
          <Text key={key} variant={variant} style={styles.value}>
            {`P${rank[1]}`}
          </Text>,
        );
        continue;
      }
    }
    if (value !== "") {
      parts.push(
        <Text key={key} variant={variant} style={styles.value}>
          {`${key} ${isolateForDisplay(value)}`}
        </Text>,
      );
    }
  }
  if (status !== "" && summary.updatedAt !== null) {
    parts.push(
      <Text key="updated" variant={variant} style={styles.value}>
        {`updated ${shortWhen(summary.updatedAt, now)}`}
      </Text>,
    );
  }
  if (parts.length === 0) return null;
  return (
    <View style={styles.line} testID="folder-property-line">
      {parts.map((part, index) => (
        <View key={index} style={styles.part}>
          {index > 0 ? (
            <Text variant={variant} style={styles.dot} aria-hidden>
              {"·"}
            </Text>
          ) : null}
          {part}
        </View>
      ))}
    </View>
  );
}

/** The title's emoji: a little over the title's own size, as a page icon is. */
const ICON = 18;
const ICON_LARGE = touchType.title;
/** A built-in folder's tile: board 9's 56pt beside a phone's big title, and in the same proportion to the pointer layout's smaller one. */
const TILE = 32;
const TILE_LARGE = 56;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The page column's gap (`FolderView` `column`), between the head's own parts.
    stack: { gap: space.x2 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    /* `PhoneHome`'s head clearance, so the title lands where Home's does. */
    headLarge: { paddingTop: space.x2 },
    switchRow: { flexDirection: "row" },
    titleBox: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    titleText: { flexShrink: 1, minWidth: 0 },
    icon: { fontSize: ICON, lineHeight: leading(ICON, 1.25) },
    iconLarge: { fontSize: ICON_LARGE, lineHeight: leading(ICON_LARGE, 1.15) },
    title: { flexShrink: 1 },
    /* `PhoneHome`'s own title, so Home and a folder page have one heading size. */
    titleLarge: {
      fontSize: touchType.title,
      lineHeight: leading(touchType.title, 1.15),
      fontWeight: "700",
      letterSpacing: tracking(touchType.title, -0.02),
    },
    titlePage: { fontSize: pointerType.h2, lineHeight: leading(pointerType.h2, 1.25), letterSpacing: tracking(pointerType.h2, -0.01) },
    titleHover: { textDecorationLine: "underline" },
    // Plain words in a row, 16 apart: no track, no raised segment (the owner, 2026-12-08: "the words, the current one underlined in pencil").
    switch: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: 16 },
    switchCompact: { gap: 16 },
    // The words are the `tree` text (the `ui` size); the chosen one is ink and the rest `text2` from the variant.
    word: { color: colors.text2 },
    wordHover: { color: colors.text },
    wordOn: { color: colors.text },
    // The underline is drawn 6 in from each side and 3 up from the bottom, so the box carries that room and gives it back, keeping the words where they were.
    wordBox: { paddingHorizontal: 6, marginHorizontal: -6, paddingBottom: 5, marginBottom: -5 },
    dot: { color: colors.chromeMuted, paddingHorizontal: 6 },
    line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", rowGap: 2 },
    part: { flexDirection: "row", alignItems: "center" },
    areaPart: { flexDirection: "row", alignItems: "center" },
    value: { color: colors.text2 },
    jobLine: { color: colors.text2 },
    /*
      A plain folder's title is the note's own head: Libron at the note title's size and weight (`noteEditor/styles.ts`
      `inlineTitlePointer` and `inlineTitle` on a phone), in ink, left on the content's edge. Set over `noteTitle`,
      which is the sans interface face, so the family is named here.
    */
    notePage: { fontFamily: fonts.reading, fontSize: pointerType.title, lineHeight: leading(pointerType.title, 1.3), fontWeight: "600", color: colors.text },
    notePageLarge: { fontSize: touchType.title, lineHeight: leading(touchType.title, 1.25), fontWeight: "700", letterSpacing: -0.5 },
    // One muted line under a plain folder's title: its description, or its count (ui-guide 4).
    lineMuted: { color: colors.muted },
  });
