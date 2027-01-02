/**
 * One row of a folder's Files listing, drawn as the tree draws one — split out
 * of `FolderView` so the page around it can grow its List and Board views
 * (`folderPage/`) without the file crossing its size limit. Nothing about the
 * row changed in the move; the reasons below are the ones it was written with.
 */

import { CrossOut } from "../../design/components/CrossOut";
import { motion } from "../../design/tokens/motion";
import { SketchBox } from "../../design/components/sketch/SketchBox";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { PressRow } from "../../design/components/Button";
import { useNoteIntent } from "./noteIntent";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { EmojiGlyph } from "../emoji/EmojiGlyph";
import { fonts, layout, pointerType, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { useTurnedOn } from "../../design/useEased";
import type { PhoneRowMeta } from "../home/folderRows";
import type { DragModifier } from "./dnd";
import type { FolderDrag, FolderMenu } from "./FolderView";
import { displayName } from "./paths";
import type { SyncMark } from "./pendingMarks";
import { useRowInteractions } from "./rowInteractions";
import { SyncMarkDot, withSyncMark } from "./SyncMarkDot";
import { isGroupVisibility, isListToken } from "./types";
import { RowOpeningBar, useStillOpening } from "./RowOpening";
import { useWaitingRow, useWaitingTarget } from "../../offline/changes/WaitingRow";
import { RowExtraTrail, useRowEdit, useRowExtra, useRowTrailShows } from "./folderPage/rowExtras";
import type { FileEntry } from "./types";
import { chatServiceMarker, chatServiceOfIcon, useChatHomeTitles } from "./chatHomeTitles";
import { ChatServiceMark } from "./ChatServiceMark";

/** How far each level of a folder opened in place sits in from its folder (`NestedRows.tsx`). */
export const NEST_INDENT = 18;

/**
 * One row, drawn as the tree draws one.
 *
 * The chevron gutter is reserved for a file as well as for a folder, so every
 * name in the listing starts on one vertical line — the same reason
 * `FileTree`'s empty box exists. `hitSlop` buys back the 8pt the 36pt row is
 * short of the touch floor: pad the pressable, never the visual.
 */
export function FolderRow({
  row,
  onSelect,
  menu,
  drag,
  card = false,
  sync = null,
  picked,
  onHold,
  phone,
  folderIcon = null,
  depth = 0,
  expanded = false,
  onToggle,
  opening = false,
  crossed = false,
  trail,
  nameWidth,
  nameMinWidth,
  nameLines = 1,
  titleAfter,
  title,
  lead,
  here = false,
  glyph,
  spoken,
}: {
  row: FileEntry;
  /**
   * This note was tapped and is loading: the row goes lighter and a line runs
   * along its foot until the note opens (`RowOpening.tsx`).
   */
  opening?: boolean;
  /** Just archived, on its way out of the list: its name is crossed out first. */
  crossed?: boolean;
  /** How many folders in from the page's own this row sits, opened in place (`NestedRows.tsx`). */
  depth?: number;
  /** Whether this folder is open in place, its rows drawn under it. */
  expanded?: boolean;
  /** The arrow's press: opens or closes the folder in place. Absent where it only marks a folder. */
  onToggle?: () => void;
  onSelect: (path: string) => void;
  menu?: FolderMenu;
  drag?: FolderDrag;
  /** Drawn inside the phone's grouped card — see the listing. */
  card?: boolean;
  /** This note's edit is not in the bucket yet. `null` for one that is. */
  sync?: SyncMark | null;
  /**
   * The phone's select mode (`folderSelect.tsx`): `undefined` outside it,
   * otherwise whether this row is picked. In the mode a press picks rather
   * than opens — the caller's `onSelect` is the toggle then.
   */
  picked?: boolean;
  /**
   * What a long press does instead of the row menu: in a phone's select mode,
   * pick or unpick this row. Absent everywhere else, where the long press (or
   * right-click) is the row's own menu — on a phone, the lifted hold menu
   * (`HoldMenu.tsx`), whose Select enters the mode.
   */
  onHold?: (path: string) => void;
  /**
   * A phone folder page's row, drawn the way Home draws one (board 07 of the
   * Home artboards, approved 2026-09-30): a subfolder says what it holds, a
   * note says when it changed and its first line, a pinned one is marked, and
   * only a folder has a chevron. Only in the card.
   */
  phone?: PhoneRowMeta;
  /** The emoji this folder or note was given (or a built-in folder's default), drawn in place of its plain icon. `null` for the plain one. */
  folderIcon?: string | null;
  /** What ends the row in place of the List's own extras (a ranked project's health, owner and date). */
  trail?: ReactNode;
  /** The widest the name may grow: a ranked list is as wide as its longest name up to this, and every row ends at the same edge. */
  nameWidth?: number;
  /** The narrowest the name may be squeezed by what follows it: a ranked project's name beside a panel keeps this much. */
  nameMinWidth?: number;
  /** Lines the name may take: two where a list is narrow and the row grows to fit. */
  nameLines?: 1 | 2;
  /** What to call the row in place of its file name: a ranked project's short name. Absent, the file name. */
  title?: string;
  /**
   * Words drawn right after the name on the same line, such as a project's open lifecycle step; the name
   * gives up its room first and the words keep theirs.
   */
  titleAfter?: ReactNode;
  /** What leads the row in the chevron's place: a project's priority, "P1" (Dev, 2026-12-08). `null`: nothing, the name starts at the edge. */
  lead?: ReactNode;
  /** The row that is open beside the list: the highlighter behind its name. */
  here?: boolean;
  /** What stands in the icon's slot in place of the List's status mark: a phone's ranked project draws only its attention dot there (Mock Verifier, 2026-12-07). */
  glyph?: ReactNode;
  /** What the row is called to a screen reader in place of its name: a ranked project says its whole line. */
  spoken?: string;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const chatTitles = useChatHomeTitles();
  const label = chatTitles.get(row.path)?.title ?? title ?? displayName(row.name);
  const service = chatTitles.get(row.path)?.service ?? null;
  const icon = service === null ? folderIcon : chatServiceMarker(service);
  const home = card && phone !== undefined ? phone : null;
  // In the List view: the status dot, the count and the faces (`folderPage/rowExtras.tsx`). `undefined` in Notes.
  const extra = useRowExtra(row.path);
  const edit = useRowEdit();
  const target = extra?.item?.target ?? (row.kind === "file" ? row.path : undefined);
  const waiting = useWaitingRow(target, label, {
    ...(extra?.faceOf && { faceOf: extra.faceOf }),
    ...(extra?.toneOf && { toneOf: extra.toneOf }),
    ...(edit && { owners: edit.owners }),
  }, "list");
  const done = extra?.tone === "done";
  // A projects List on a pointer is drawn at the Areas list's measure: 40 high, its 13 semibold name (the owner, 2026-11-24).
  const roomy = extra !== undefined && !card;
  const extraShown = useRowTrailShows(extra);
  // Mirror the name's leading slots. The sign is a sibling of the link so
  // that missing its action can't open a note or toggle a selection.
  const gap = home !== null ? space.x3 : roomy ? 8 : 6;
  const inset = depth > 0 ? depth * NEST_INDENT : card ? space.x4 : 0;
  const chevron = lead === null ? 0 : (lead === undefined ? 18 : 28) + gap;
  const beforeName = card || picked !== undefined || glyph === null ? 0 : 16 + gap;
  /*
    THE SAME HOOK THE TREE'S ROWS USE, AND FOR THE SAME REASON.

    This used to be `useRightClick`, which is web-only by construction — so on
    the native build, where this pane is the *only* browse surface, a row had
    no menu at all and every verb the tree offers by long press was
    unreachable. `useRowInteractions` is the pair whose native half is
    `onLongPress` and whose web half binds `contextmenu` *and* the HTML5 drag
    events, so one call gets this listing the phone's menu and the pointer's
    pick-up at once, from the file the tree already trusts for both.

    A wrapper `View` rather than a ref on the `PressRow`: react-native-web
    forwards neither `onContextMenu` nor `draggable`, and reaching the real
    node through a plain view is the contained way to get at one. The wrapper
    sets no style, so it adds no box — the row inside keeps its own 36pt pitch.
  */
  const interactions = useRowInteractions({
    path: row.path,
    // Absent rather than a no-op, which is the fact that stops a right-click
    // being swallowed by a row with nothing to put in the browser menu's
    // place. See `rowInteractions.web.ts`.
    onMenu:
      onHold !== undefined
        ? () => {
            onHold(row.path);
            return true;
          }
        : menu === undefined
          ? undefined
          : (anchor) => menu.onRow(row, anchor),
    canDrag: drag !== undefined && drag.canDrag(row),
    canDrop: drag !== undefined && drag.canDrop(row),
    onDragStart: drag?.onDragStart ?? noopPath,
    onDragOver: drag?.onDragOver ?? noopDrop,
    onDragLeave: drag?.onDragLeave ?? noopPath,
    onDrop: drag?.onDrop ?? noopDrop,
    onDragEnd: drag?.onDragEnd ?? noopVoid,
  });
  const rowRef = useWaitingTarget(target, "list", interactions.ref);
  const isDropTarget = drag !== undefined && drag.target === row.path;
  const intent = useNoteIntent();
  const stillOpening = useStillOpening(opening);
  return (
    <View
      ref={rowRef}
      collapsable={false}
      style={isDropTarget ? [styles.rowDrop, card && styles.rowDropCard] : undefined}
    >
    <PressRow
      // It opens a page, and it holds buttons (the arrow, the status, the owner), which a button may not.
      role={picked === undefined ? "link" : "button"}
      onPress={() => onSelect(row.path)}
      onIntent={intent !== undefined && row.kind === "file" && picked === undefined ? () => intent(row.path) : undefined}
      style={[styles.row, roomy && styles.rowRoomy, roomy && lead !== undefined && styles.rowDense, nameLines === 2 && styles.rowTwoLines, card && styles.rowCard, home !== null && styles.rowHome, waiting !== null && styles.rowWaiting, depth > 0 && { paddingLeft: depth * NEST_INDENT }, opening && styles.rowHover]}
      hoverStyle={styles.rowHover}
      radius={card ? 0 : radii.md}
      hitSlop={{ top: ROW_SLOP, bottom: waiting === null ? ROW_SLOP : 0 }}
      accessibilityLabel={
        withSyncMark(spoken !== undefined ? spoken : row.kind === "folder" ? `${label}, folder` : label, waiting?.sync ?? sync) +
        (home === null ? "" : homeDetail(home)) +
        (picked === true ? ", selected" : "") +
        (opening ? ", opening" : "")
      }
      testID="folder-row"
      // Unconditional: `useRowInteractions` returns nothing to spread when
      // there is no menu, and one copy of that rule is the point — a second
      // one here is the copy that would drift. Same call as `FileTree`'s.
      {...interactions.pressableProps}
    >
      {/*
        A GLYPH IN THE CARD, A CHEVRON OUTSIDE IT.

        `Phone-Browse.dc.html` puts an 18pt folder mark at the head of every
        row, and the reason is not decoration: inside the card the chevron is
        already **trailing**, where it says "this row goes somewhere". A
        leading chevron there meant a folder row drew a chevron at each end —
        two marks with two meanings and one shape — while a file row drew an
        empty gutter, so a mixed listing said nothing at all about which of its
        rows were folders. The glyph says it, once, in the slot the board puts
        it in.

        Outside the card there is no trailing chevron, so the leading one is
        still the only thing carrying "this is a folder" and it stays.
      */}
      {lead === null ? null : (
      <View style={[styles.chevron, lead !== undefined && styles.lead]}>
        {lead !== undefined ? (
          lead
        ) : picked !== undefined ? (
          /*
            In select mode the glyph slot is the pick mark: a ring, filled with
            a tick when picked. The slot and not a new column, so the names
            do not move when the mode is entered.
          */
          <View
            style={[styles.pick, picked && styles.picked]}
            testID={picked ? "folder-row-picked" : "folder-row-unpicked"}
          >
            {picked ? <Icon name="check" size={12} color={colors.surface} /> : null}
          </View>
        ) : card ? (
          <RowGlyph row={row} icon={icon} size={ROW_ICON} color={colors.accent} emojiStyle={home === null ? styles.cardEmojiPointer : styles.cardEmojiPhone} plainFile />
        ) : row.kind === "folder" && onToggle !== undefined ? (
          /*
            The arrow opens the folder in place, as the tree's does (the owner,
            2026-10-14: "the arrow isn't even clickable, which is stupid"); the
            rest of the row still opens its page. A button of its own, which it
            can be because the row is a link: a <button> cannot hold another.
          */
          <Pressable
            onPress={onToggle}
            role="button"
            accessibilityLabel={expanded ? `Close ${label}` : `Open ${label} here`}
            aria-expanded={expanded}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 2 }}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.toggle, hovered && styles.toggleHover]}
            testID="folder-row-chevron"
          >
            <Icon name={expanded ? "chevronDown" : "chevronRight"} size={15} />
          </Pressable>
        ) : row.kind === "folder" ? (
          <View testID="folder-row-chevron">
            <Icon name="chevronRight" size={15} />
          </View>
        ) : null}
      </View>
      )}
      {/*
        THE ICON, BESIDE THE CHEVRON AND NEVER IN ITS PLACE.

        A folder somebody gave an emoji used to draw it where its chevron was
        (2026-10-08), so in a listing of folders some had an arrow and some
        did not, and the arrow is the one thing saying "this opens" (the
        owner, 2026-10-14: "when there's an emoji, the arrow is gone in the
        middle section, which is just funky"). Now the desktop listing is the
        tree's row: the chevron's gutter, then the icon (the emoji, or the
        plain folder or note icon), then the name. In a projects List a task's
        status dot stands in the icon's place; the emoji beside the dot "does
        not look great at all" (the owner, 2026-10-14).
      */}
      {card || picked !== undefined || glyph === null ? null : (
        <View style={styles.glyph}>
          {glyph !== undefined ? (
            glyph
          ) : row.kind === "folder" || isNote(row) ? (
            <RowGlyph row={row} icon={icon} size={ROW_ICON} color={colors.accent} emojiStyle={styles.cardEmojiPointer} />
          ) : null}
        </View>
      )}
      {home === null ? (
        titleAfter === undefined && !crossed ? (
          <Text variant={roomy ? "tree" : "treeTouch"} style={[styles.rowName, roomy && styles.rowNameRoomy, roomy && lead !== undefined && styles.rowNameDense, nameWidth !== undefined && { maxWidth: nameWidth }, nameMinWidth !== undefined && [styles.rowNameYields, { minWidth: nameMinWidth }], done && styles.rowNameDone]} numberOfLines={nameLines}>
            {label}
          </Text>
        ) : (
          // The name keeps its words first; the words after it take what is left of the column (Mock Verifier, #529).
          <View style={[styles.rowNameWith, titleAfter === undefined && styles.rowNameAlone, nameWidth !== undefined && { maxWidth: nameWidth }, nameMinWidth !== undefined && [styles.rowNameYields, { minWidth: nameMinWidth }]]}>
            <Named here={here} seed={row.path} crossed={crossed}>
              <Text variant={roomy ? "tree" : "treeTouch"} style={[styles.rowName, styles.rowNameBeside, roomy && styles.rowNameRoomy, roomy && lead !== undefined && styles.rowNameDense, done && styles.rowNameDone, here && styles.rowNameHere]} numberOfLines={nameLines}>
                {label}
              </Text>
            </Named>
            {titleAfter}
          </View>
        )
      ) : (
        <View style={styles.homeText}>
          <View style={styles.homeTop}>
            {home.pinned ? (
              <Icon name="pin" size={13} />
            ) : null}
            <Crossed on={crossed}>
              <Text style={[styles.homeName, done && styles.rowNameDone]} numberOfLines={1}>
                {label}
              </Text>
            </Crossed>
          </View>
          {home.sub === null ? null : (
            <Text variant="meta" numberOfLines={1} testID="folder-row-sub">
              {home.sub}
            </Text>
          )}
        </View>
      )}
      {/*
        The tree marks **only exceptions**, and so does this. A trailing "team"
        on every row of a context whose root is private is the folder's default
        drawn once per file, which buries the one note that differs from it. See
        `FileEntry.exception`.

        **It is a pip here and a word in the tree, and this comment used to say
        the two were the same mark.** They were, briefly: `FileTree` drew a 7pt
        pip under `touch`, because a 372pt panel lying over a note had no width
        for `team` beside every row. There is no such panel — the tree is a
        pointer-layout column now (`features/app/frame.ts`) — so `FileTree` has
        one presentation and it is the word, in a column with room for it, and
        its own comment says so. This is the surface that still has no width: a
        folder listing on a phone is the note's own measure, and a word at the
        end of every row would be competing with the file name. One rule, two
        marks, and the two are never on screen together.
      */}
      {/*
        The sync mark leads the trailing marks, before the exception pip.

        **It is not an exception mark, and it does not dilute that slot's one
        claim** (see `pip` below): it is a different shape — a ring, or the
        guide's red ring with an "i" — saying a different thing, and it is
        transient where the pip is a standing fact. It leads because it is the
        one of the two a person may have to act on.
      */}
      {trail !== undefined ? trail : extra === undefined ? null : <RowExtraTrail extra={extra} />}
      {waiting !== null || sync === null ? null : <SyncMarkDot mark={sync} />}
      {row.exception ? (
        <View
          style={[
            styles.pip,
            row.visibility === "team"
              ? styles.pipTeam
              : isGroupVisibility(row.visibility)
                ? styles.pipGroup
                : styles.pipPrivate,
          ]}
          // The label is a claim, and "private" is a false one about a note a
          // group can read. It names the group instead.
          accessibilityLabel={
            row.visibility === "team"
              ? "shared"
              : isListToken(row.visibility)
                ? "shared with the people on its list"
                : isGroupVisibility(row.visibility)
                ? `shared with ${row.visibility}`
                : "private"
          }
          testID="folder-row-exception"
        />
      ) : null}
      {/*
        The trailing chevron the canvas draws, and only inside the card.

        In a grouped list it is the thing that says a row goes somewhere — the
        leading gutter's chevron says "this is a folder", which is a different
        claim and is why both exist. Outside the card there is no list edge for
        it to sit against and the leading one already carries the listing.
      */}
      {stillOpening ? (
        <Text variant="meta" numberOfLines={1} style={styles.homeMeta} testID="folder-row-still-opening">
          Still opening…
        </Text>
      ) : home?.meta == null || extraShown ? null : (
        <Text variant="meta" numberOfLines={1} style={styles.homeMeta} testID="folder-row-meta">
          {home.meta}
        </Text>
      )}
      {/*
        On a phone's folder page only a folder has one: Home's rule, where a
        note row opens in place and a folder row goes somewhere.
      */}
      {card && (home === null || row.kind === "folder") ? (
        <Icon name="chevronRight" size={home === null ? 14 : 16} />
      ) : null}
    </PressRow>
    {waiting === null ? null : (
      <View style={[styles.waitingSign, {
        paddingLeft: inset + chevron + beforeName,
        paddingRight: card ? space.x4 : roomy && lead !== undefined ? 0 : space.x3,
      }]}>
        {waiting.sign}
      </View>
    )}
    {opening ? <RowOpeningBar /> : null}
    </View>
  );
}

/** A name being archived, crossed out as its row goes; any other as it is. */
function Crossed({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return children;
  return (
    <CrossOut on arrives ms={motion.quickMs} testID="folder-row-crossed">
      {children}
    </CrossOut>
  );
}

/** The open row's name, on the highlighter. */
function Named({ here, seed, crossed, children: name }: { here: boolean; seed: string; crossed: boolean; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const justOpened = useTurnedOn(here);
  const children = <Crossed on={crossed}>{name}</Crossed>;
  if (!here) return children;
  return (
    <SketchBox look="pick" color={colors.pickWash} seed={`row:${seed}`} arrives={justOpened} style={styles.rowPick}>
      {children}
    </SketchBox>
  );
}

/**
 * A row's icon: the emoji somebody gave it, or a built-in folder's default,
 * else the plain folder or note icon, as the tree draws one. In a phone's
 * card every row has one (`plainFile`); in the desktop listing only a folder
 * or a note, as in the tree.
 */
function RowGlyph({
  row,
  icon,
  size,
  color,
  emojiStyle,
  plainFile = false,
}: {
  row: FileEntry;
  icon: string | null;
  size: number;
  color: string;
  emojiStyle: object;
  plainFile?: boolean;
}) {
  const plain = (
    <View testID="folder-row-icon">
      <Icon name={row.kind === "folder" ? "folder" : "file"} size={size} color={color} />
    </View>
  );
  if (icon === null) return plainFile || row.kind === "folder" || isNote(row) ? plain : null;
  const chat = chatServiceOfIcon(icon);
  if (chat !== null) return <ChatServiceMark service={chat} size={size} />;
  // Sized to the glyph it replaces, so the name beside it does not move.
  return <EmojiGlyph emoji={icon} size={size} textStyle={emojiStyle} fallback={plain} testID="folder-row-emoji" />;
}

function isNote(row: FileEntry): boolean {
  return row.kind === "file" && /\.md$/i.test(row.path);
}

/** What a phone row's name alone does not say, for a screen reader. */
function homeDetail({ meta, sub, pinned }: PhoneRowMeta): string {
  return [pinned ? "pinned" : null, sub, meta].filter(Boolean).map((part) => `, ${part}`).join("");
}

/** See `FileTree`: the 8pt a 36pt row is short of the touch floor, halved. */
const ROW_SLOP = layout.explorerRowSlop;
/** A row's icon: one muted single-stroke size, 18 (ui-guide 4 and 2). */
const ROW_ICON = 18;

const makeStyles = (colors: Colors) => StyleSheet.create({
  /**
   * The row, at `layout.explorerRow`'s pitch.
   *
   * `height` rather than `minHeight`: the pitch **is** the measurement, and a
   * row free to grow is a listing whose rhythm depends on how long a name is.
   * The touch floor is paid by the pressable's `hitSlop` rather than by the
   * visual — see that token, and `PressRow`.
   *
   * It used to attribute that reason to `FileTree.nodeTouch`. **There is no
   * such symbol**, and there is no longer an argument there to defer to either:
   * `FileTree`'s whole `touch` fork went when a phone lost its left panel, and
   * this file is the surface that inherited its measurements. So the reason is
   * stated here, where the last reader of it lives.
   */
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: layout.explorerRow,
    paddingRight: space.x3,
    borderRadius: radii.md,
  },
  rowHover: { backgroundColor: colors.surface3 },
  /** A projects List row on a pointer: the Areas list's 40-high row (`packages/areas/screens/AreasList.tsx`), 8 between its marks. */
  rowRoomy: { height: 40, gap: 8 },
  // A ranked project row: a table's row (`Table`), one line, its hairline under it.
  rowDense: { height: 36, paddingRight: 0 },
  /** A ranked row whose name may take two lines: as tall as it needs, with the room a 40-high row has. */
  rowTwoLines: { height: undefined, paddingVertical: space.x2 },
  // React Native Web keeps the earlier fixed height when the override is undefined.
  rowWaiting: { height: "auto", minHeight: 0, paddingTop: space.x2, paddingBottom: 0 },
  /**
   * Under a drag that would land here. `FileTree`'s own wash, to the pixel.
   *
   * On the wrapper the gestures are attached to rather than on the `PressRow`,
   * so it cannot be overwritten by a hover fill — a pointer holding a drag is
   * over the row by definition, and the two painting the same box would mean
   * the drop target is invisible exactly when it matters. It carries the row's
   * own corner radius because the wrapper has none of its own, and a square
   * block behind a rounded row is the artefact that gives away a wash drawn in
   * the wrong place.
   */
  rowDrop: { backgroundColor: colors.accentDim, borderRadius: radii.md },
  /** Square inside the phone's grouped card, whose rows are flush. */
  rowDropCard: { borderRadius: 0 },
  /*
    Taller inside the card: `layout.explorerRow` is the tree's 36pt pitch,
    drawn for a 260pt column beside a document. A grouped list on a phone is
    the screen, and the canvas draws 48 — which is also comfortably over the
    touch floor, so `hitSlop` stops doing work here.
  */
  rowCard: { height: 48, paddingLeft: space.x4, paddingRight: space.x4 },
  /*
    Home's row, so a folder page and Home are one list (`PhoneHome.row`):
    52 tall at least, free to grow for a note's first line.

    A count here is not the pip slot's exception claim that the owner turned
    down for `0-inbox` on 2026-09-18: it is words at the row's end, as Home
    draws them, from the Home artboards the owner approved on 2026-09-30.
  */
  rowHome: { height: undefined, minHeight: 52, gap: space.x3, paddingVertical: space.x2 },
  waitingSign: { paddingBottom: space.x3 },
  homeText: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
  homeTop: { flexDirection: "row", alignItems: "center", gap: space.x1 },
  homeName: { flexShrink: 1, fontFamily: fonts.body, fontSize: touchType.ui, color: colors.text },
  homeMeta: { flexShrink: 0 },
  /** The select mode's pick ring, in the glyph slot. */
  pick: {
    width: 18,
    height: 18,
    borderRadius: radii.card,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: "center",
    justifyContent: "center",
  },
  picked: { backgroundColor: colors.accent, borderColor: colors.accent },
  /** The chevron gutter, so a file's name lines up with a folder's. */
  chevron: { width: 18, alignItems: "center", justifyContent: "center" },
  lead: { width: 28, alignItems: "flex-start" },
  /** The arrow as a button: the gutter's own box, so pressing it moves nothing. */
  toggle: { width: 18, height: 22, alignItems: "center", justifyContent: "center", borderRadius: radii.sm, cursor: "pointer" as never },
  toggleHover: { backgroundColor: colors.lineStrong },
  /** The icon's room after it, the same for a row with none, so every name starts on one line. */
  glyph: { width: 16, alignItems: "center", justifyContent: "center" },
  /** A folder's own emoji, sized to the glyph it stands in for (16pt on the desktop, 20pt on the phone). */
  cardEmojiPointer: { fontSize: pointerType.lede, lineHeight: 18 },
  cardEmojiPhone: { fontSize: touchType.h3, lineHeight: 22 },
  rowName: { flexGrow: 1, flexShrink: 1, minWidth: 0, color: colors.text },
  /** The Areas list's name: 13 semibold. */
  rowNameRoomy: { fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600" },
  /** A ranked project's name: a table's first column. */
  rowNameDense: { fontWeight: "400", lineHeight: 18 },
  rowNameHere: { fontWeight: "600", color: colors.pickInk },
  rowPick: { flexShrink: 1, minWidth: 0, marginLeft: -5, paddingHorizontal: 5 },
  /** A finished task, in the List: still there, quieter. */
  rowNameDone: { color: colors.chromeMuted },
  // A name with words after it: the pair takes the row's room, the name shrinks first.
  // Its right padding keeps the step words clear of the next column (Mock Verifier, #674).
  rowNameWith: { flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x2, paddingRight: space.x4 },
  rowNameAlone: { paddingRight: 0 },
  // With a least width, the name (and any words after it) asks for no more than that and takes what the trail leaves:
  // asking for a long name's whole width made the trail shrink too, and cut "Not started" to "Not …" (A-H28).
  rowNameYields: { flexBasis: 0 },
  rowNameBeside: { flexGrow: 0, flexShrink: 1, minWidth: 0, maxWidth: "100%" },

  /**
   * The exception mark: a 7pt disc, not a word.
   *
   * `team` printed on every row was the loudest thing in the listing and said
   * the least — on a bucket laid out the standard way it is the same word eight
   * times over. A pip reads as "this one differs" at a glance, and carries its
   * meaning in the accessible name for anybody who needs it spelled out.
   *
   * **This slot is for exceptions, and that is why there is no count here.**
   * `Phone-Browse.dc.html` draws a `3` beside `0-inbox` in this position; the
   * owner declined it on 2026-09-18 — "that is not what the inbox there means"
   * — and the reason it belongs in this comment rather than only in the design
   * record is that the slot is the argument. A count is not an exception about
   * anything, so it would be the first mark here not making the listing's one
   * claim, and the pip beside it would lose the meaning it has by being the
   * only thing in the slot. See `docs/decisions/app-and-console.md`, "A folder
   * row says what differs, so `0-inbox` gets no count".
   */
  pip: { width: 7, height: 7, borderRadius: 4 },
  pipTeam: { backgroundColor: colors.accent },
  pipPrivate: { backgroundColor: colors.muted },
  /* The violet this palette already defines as "somebody else's access". */
  pipGroup: { backgroundColor: colors.sharedText },
});

/*
  The shapes `useRowInteractions` needs when there is no drag to wire. Spelled
  out here rather than imported from `FileTree`, whose copies are private to
  it — three empty functions are cheaper than a shared module, and neither file
  has an opinion the other could drift from.
*/
function noopPath(_path: string): void {}
function noopDrop(_path: string, _modifiers: readonly DragModifier[]): void {}
function noopVoid(): void {}
