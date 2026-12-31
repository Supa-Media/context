import { useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MenuActionId, MenuItem } from "../../console/files/menu";
import { radii, space } from "../tokens";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../theme";
import { Icon } from "./Icon";
import { ItemRow, MenuHeading, Row, Separator } from "./MenuRow";
import { MARGIN, placeFrom, type Anchor } from "./popoverPlacement";
import {
  BACK_ROW_BLOCK,
  PADDING,
  TOUCH_ROW_MIN_HEIGHT,
  compactWidthFor,
  headingFor,
  fadeFrom,
  hasIcons,
  heightFor,
} from "./menuGeometry";

/**
 * The action menu — **native**, which is always a thumb.
 *
 * `features/console/files/menu.ts` decides *what* to offer; this file and its
 * `.web.tsx` sibling decide what that looks like. The rule (UI guide
 * 3-components, row "Menu") is that a menu opens from the button you pressed:
 * never a sheet from the bottom edge, never a custom dropdown. Native and web
 * follow it the same way, and `Menu.web.tsx`'s compact popover is the same
 * box, with the same rows and the same submenu page.
 *
 * Neither file imports the other: on web `./Menu` resolves to `Menu.web.tsx`,
 * so a `.web` file importing `./Menu` would import itself. `MenuProps` is
 * therefore declared identically in both, and the two are held together by
 * `MenuActionId` and `MenuItem`, which they share and neither owns. Rows are
 * `MenuRow.tsx`, shared by both.
 *
 * ## What is deliberately different from a pointer menu
 *
 *  - **Rows are at least 44pt tall.** A pointer lands where it is aimed; a
 *    thumb lands within about 10mm of it.
 *  - **A submenu pushes a page.** It replaces the rows inside the same box and
 *    opens with a back row. A phone has nowhere to hang a second panel.
 *  - **No shortcut column.** `menu.ts` omits `shortcut` at touch density.
 *  - **No Cancel row and no handle.** A tap outside the menu closes it, as
 *    Escape and the back button do.
 *
 * The box is placed from the rect of the button (`placeFrom` with `anchor`),
 * so it hangs from the thing you pressed and flips above it near the bottom of
 * the window. With no anchor it opens centred under the top bar.
 */
export interface MenuProps<Id extends string = MenuActionId> {
  items: MenuItem<Id>[];
  /**
   * The button the menu opens from (its rect in window coordinates), or a
   * point. See `placeFrom`. Without one the menu opens centred under the top
   * bar.
   */
  anchor?: Anchor;
  /** As wide as the button it opened from: a field's own answers. */
  matchAnchorWidth?: boolean;
  /** The heading — the file name. */
  title?: string;
  /** A second line under `title` — the account menu's email under the signed-in name. */
  titleDetail?: string;
  /**
   * What the menu draws instead of `items`, and above them. A task's menu on a
   * phone lifts its Priority page into a row of chips here
   * (`folderPage/tasks/phoneSheet.ts`); the ids are the same, so both
   * presentations dispatch through the one `onSelect`. Written out identically
   * in `Menu.web.tsx`.
   */
  sheet?: { items: MenuItem<Id>[]; header?: ReactNode };
  /**
   * Drawn above the rows at every width, wide and compact: what the menu is
   * about, when that is more than a title (an area seat's holder and how to
   * reach them). `sheet.header` still wins on compact when both are given.
   */
  header?: ReactNode;
  onSelect: (id: Id) => void;
  onDismiss: () => void;
}

/** Where a menu with no button opens: under the top bar's 56pt. */
const BELOW_TOP_BAR = 56;

export function Menu<Id extends string = MenuActionId>({
  items: pointerItems,
  anchor,
  matchAnchorWidth = false,
  title,
  titleDetail,
  sheet,
  header,
  onSelect,
  onDismiss,
}: MenuProps<Id>) {
  const items = sheet?.items ?? pointerItems;
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const view = useWindowDimensions();
  const insets = useSafeAreaInsets();
  /**
   * Which submenu page is open, by the id of its **parent** item.
   *
   * Held as an id so a re-render with new items (a clipboard filled while the
   * menu is open) cannot leave a stale page on screen: the parent is looked up
   * again every render, and an id that no longer exists collapses to the root.
   */
  const [openId, setOpenId] = useState<Id | null>(null);

  const parent = items.find((item) => item.id === openId && item.items !== undefined) ?? null;
  const page = parent?.items ?? items;
  const gutter = hasIcons(page);

  // Wide enough for the root and the page it may open, so paging does not resize the box.
  const width = matchAnchorWidth && anchor?.width !== undefined ? anchor.width : compactWidthFor([...items, ...(parent?.items ?? [])], view.width);
  const heading = parent === null ? headingFor(title, titleDetail) : 0;
  const height = heightFor(page, true) + heading + (parent === null ? 0 : BACK_ROW_BLOCK);
  const box = placeFrom(
    anchor ?? { x: Math.max(MARGIN, (view.width - width) / 2), y: insets.top + BELOW_TOP_BAR },
    { width, height },
    view,
    { minHeight: TOUCH_ROW_MIN_HEIGHT },
  );

  return (
    <Modal
      aria-label={title ?? "Actions"}
      transparent
      animationType="fade"
      visible
      // Android's back button and, on the web build of this component, Escape.
      // Both mean "I am done with this menu", so both are the same callback.
      onRequestClose={onDismiss}
    >
      {/* The scrim takes the press outside the menu that dismisses it; the fade on it steps the page back. */}
      <Pressable tabIndex={-1} style={styles.scrim} accessible={false} accessibilityLabel="Close menu" onPress={onDismiss}>
        <View style={[styles.fade, fadeFrom(anchor)]} />
        {/* Swallow presses inside the menu, so only the scrim dismisses. */}
        <Pressable
          tabIndex={-1}
          style={[styles.box, { left: box.left, top: box.top, width: box.width, maxHeight: box.height }]}
          // Gesture containers must not group their action rows into one
          // iOS accessibility element.
          accessible={false}
          onAccessibilityEscape={onDismiss}
          onPress={() => {}}
          accessibilityLabel={title ?? "Actions"}
          testID="menu-root"
        >
          {parent === null && title !== undefined ? <MenuHeading title={title} detail={titleDetail} touch /> : null}

          {parent === null ? (sheet?.header ?? header ?? null) : null}

          {parent === null ? null : (
            <>
              {/*
                The back row is the only way out of a submenu page that does not
                also close the menu. Its chevron is drawn, not spelled, so the
                accessible name is "Back to …" and nothing else.
              */}
              <Row
                id="back"
                testID="menu-back"
                label={parent.label}
                accessibilityLabel={`Back to ${parent.label}`}
                leading={<Icon name="chevronLeft" size={20} color={colors.muted} />}
                touch
                onActivate={() => setOpenId(null)}
              />
              <Separator />
            </>
          )}

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent} testID="menu-list">
            {page.map((item, index) => (
              <View key={item.id}>
                {item.separatorBefore === true ? <Separator /> : null}
                <ItemRow
                  item={item}
                  touch
                  first={index === 0 || page[index - 1]?.groupName === true}
                  gutter={gutter}
                  onActivate={() => {
                    // A parent opens its page and dispatches nothing; see `menu.ts`.
                    if (item.items !== undefined) {
                      setOpenId(item.id);
                      return;
                    }
                    onSelect(item.id);
                    onDismiss();
                  }}
                />
              </View>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) => StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: "transparent",
  },
  fade: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.pageFade },
  /* The popover's box, drawn the same here: today's popover look, positioned from the button. */
  box: {
    position: "absolute",
    paddingVertical: PADDING,
    borderRadius: radii.popup,
    backgroundColor: colors.menuSurface,
    overflow: "hidden",
    boxShadow: shadows.popup,
  },
  list: { flexShrink: 1, flexGrow: 0 },
  listContent: { paddingVertical: space.x1 },
});
