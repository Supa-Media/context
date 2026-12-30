import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import type { MenuActionId, MenuItem } from "../../console/files/menu";
import { motion, radii } from "../tokens";
import { MARGIN, place, placeFrom, type Anchor, type Box } from "./popoverPlacement";
import {
  ROW_HEIGHT,
  TOUCH_ROW_MIN_HEIGHT,
  PADDING,
  BACK_ROW_BLOCK,
  widthFor,
  fadeFrom,
  hasIcons,
  pointerRowHeight,
  heightFor,
  headingFor,
  compactWidthFor,
  offsetOfRow,
  fixedAt,
  scrollDismisses,
} from "./menuGeometry";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../theme";
import { ItemRow, MenuHeading, Row, Separator } from "./MenuRow";
import { focusedControl, giveFocusBack, isOnAnchor, mayTake, tabWithin, takePress } from "./menuPress";
import { Icon } from "./Icon";
import { useSharedReducedMotion } from "./Reveal";
import { arriveAlone, leaveBehind } from "../leaving";
import { densityFor } from "../../app/frame";

/**
 * The action menu — **the browser**, on a desktop and on a phone alike.
 *
 * `features/console/files/menu.ts` decides *what* to offer; this file decides
 * what that looks like. The rule (UI guide 3-components, row "Menu"): a menu
 * opens from the button you pressed, and it is never a sheet from the bottom
 * edge and never a custom dropdown. Native is `Menu.tsx` and follows the same
 * rule with 44pt rows; the two are written out side by side because neither can
 * import the other (on web `./Menu` resolves to this file).
 *
 * Two presentations of one popover, chosen by the window and not the device:
 *
 *  - **wide** (`Popover`): 28px pointer rows and chords, a submenu as a second
 *    panel beside its parent, opened by hover or the arrow keys.
 *  - **compact** (`Compact`, below `layout.narrowBreakpoint`, the same break
 *    point `densityFor` uses): 44pt touch rows, a muted title heading, no
 *    chords, and a submenu that pushes a page inside the same box with a back
 *    row. No scrim, no Cancel row, no handle: an outside press closes it.
 *
 * The box is placed from the rect of the button that opened it (`placeFrom`
 * with `anchor`), or from the pointer's point when the menu came from a
 * right-click or long-press. A menu opened near an edge flips rather than
 * clipping: a menu that renders down and right unconditionally puts its last
 * row under the bottom of a `fixed` box no scroll can reach. Its heights and
 * widths are modelled here, so the size used to place it is the size drawn.
 */
export interface MenuProps<Id extends string = MenuActionId> {
  items: MenuItem<Id>[];
  /**
   * The button the menu opens from (its rect), or the pointer's point for a
   * right-click or long-press. See `placeFrom`.
   */
  anchor?: Anchor;
  /** As wide as the button it opened from: a field's own answers. */
  matchAnchorWidth?: boolean;
  /** The heading — the file name. Drawn on the compact menu, not the wide one. */
  title?: string;
  /**
   * A second line under `title` — the account menu's email under the
   * signed-in name. Compact only, same as `title`: the wide popover shows neither.
   */
  titleDetail?: string;
  /**
   * What the compact menu draws instead of `items`, and above them — compact
   * only, the wide popover keeps `items`. A task's menu on a phone lifts its
   * Priority page into a row of chips here (`folderPage/tasks/phoneSheet.ts`);
   * the ids are the same, so both presentations dispatch through the one
   * `onSelect`. Written out identically in `Menu.tsx`.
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

/**
 * A `header` is not in the geometry model (its height is the caller's), so a
 * box that has one may grow down to the window's edge instead of being clamped
 * to the rows' height; the rows then never scroll under a head that ate their room.
 */
function roomFor(box: Box, hasHeader: boolean, view: { height: number }): Box {
  if (!hasHeader) return box;
  return { ...box, height: Math.max(box.height, view.height - box.top - MARGIN) };
}

/**
 * A menu grows out of the corner it was opened from (Dev, 2026-12-24: "depth,
 * spacing, and subtle motion rather than heavy borders"), at the middle speed
 * on the app's one curve: nothing overshoots. With reduced motion it simply
 * appears.
 *
 * The keyframes are made by `StyleSheet.create` because that is the only place
 * react-native-web turns `animationKeyframes` into a rule: in a style object
 * built per render it is dropped, the duration lands on an animation with no
 * name, and the menu just appears (measured in a browser: `animation-name:
 * none`). Only the corner is worked out per menu.
 *
 * Reduced motion is the answer the whole app shares (`useSharedReducedMotion`),
 * because a menu has to know on its first frame: the hook that asks again per
 * component starts at "reduced", and a menu told to move a moment after it
 * was drawn would show whole, vanish and then grow.
 */
const GROW = { animationDuration: `${motion.layoutMs}ms`, animationTimingFunction: motion.ease };
const arriving = StyleSheet.create({
  fromAbove: { animationKeyframes: { from: { opacity: 0, transform: "scale(.94) translateY(-6px)" }, to: { opacity: 1, transform: "none" } }, ...GROW },
  fromBelow: { animationKeyframes: { from: { opacity: 0, transform: "scale(.94) translateY(6px)" }, to: { opacity: 1, transform: "none" } }, ...GROW },
  fade: { animationKeyframes: { from: { opacity: 0 }, to: { opacity: 1 } }, ...GROW },
} as unknown as Record<"fromAbove" | "fromBelow" | "fade", ViewStyle>);

function arrival(box: Box, anchor: Anchor | undefined, reduced: boolean): StyleProp<ViewStyle> {
  if (reduced) return null;
  const x = anchor !== undefined && anchor.x + (anchor.width ?? 0) / 2 > box.left + box.width / 2 ? "right" : "left";
  const y = anchor !== undefined && box.top < anchor.y ? "bottom" : "top";
  return [y === "top" ? arriving.fromAbove : arriving.fromBelow, { transformOrigin: `${x} ${y}` } as ViewStyle];
}

function fadeIn(reduced: boolean): StyleProp<ViewStyle> {
  return reduced ? null : arriving.fade;
}

/**
 * How a menu comes and goes around the others (UI guide, section 6).
 *
 * Dismissed, it leaves at the quick speed, shrinking back toward where it grew
 * from (`leaveBehind`). One whose item was chosen leaves at once, so what the
 * choice opens arrives alone: `chose()` says so before the menu is taken away.
 * Either way a phone's page steps forward again at the quick speed rather
 * than snapping bright. And a menu arrives alone: one still fading from a
 * moment ago goes at once, so two menus are never drawn over each other.
 *
 * The control the menu was opened from has the focus again once it is gone: a
 * press on a row takes the focus into the menu, and it would go with the row.
 */
function useLeaving(parts: () => { menus: readonly (HTMLElement | null)[]; veil?: HTMLElement | null }): () => void {
  const chosen = useRef(false);
  const latest = useRef(parts);
  latest.current = parts;
  useLayoutEffect(() => {
    // A menu does not dim the page: a question still leaving loses its card and keeps fading its dimming.
    arriveAlone("popup", true);
    const control = focusedControl();
    return () => {
      const { menus, veil } = latest.current();
      giveFocusBack(control, menus);
      leaveBehind(veil ?? null, { layer: "veil" });
      if (chosen.current) return;
      for (const menu of menus) {
        if (menu !== null) leaveBehind(menu, { to: `scale(.94) translateY(${menu.style.transformOrigin.includes("bottom") ? 6 : -6}px)` });
      }
    };
  }, []);
  return () => {
    chosen.current = true;
  };
}

/* -------------------------------------------------------------------------- */
/*                                 the popover                                */
/* -------------------------------------------------------------------------- */

function Panel({
  items,
  box,
  focus,
  nodeRef,
  onActivate,
  onHover,
  testID,
  header,
  title,
  titleDetail,
  arrive,
}: {
  header?: ReactNode;
  title?: string;
  titleDetail?: string;
  arrive: StyleProp<ViewStyle>;
  items: readonly MenuItem<string>[];
  box: Box;
  focus: number;
  nodeRef: (node: unknown) => void;
  onActivate: (item: MenuItem<string>, index: number) => void;
  onHover: (item: MenuItem<string>, index: number) => void;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const gutter = hasIcons(items);
  const height = pointerRowHeight(items);
  return (
    <View ref={nodeRef} role="menu" testID={testID} style={[styles.panel, fixedAt(box), arrive]}>
      {title === undefined ? null : <MenuHeading title={title} detail={titleDetail} touch={false} />}
      {header ?? null}
      {items.map((item, index) => (
        <View key={item.id}>
          {item.separatorBefore === true ? <Separator /> : null}
          <ItemRow
            item={item}
            touch={false}
            first={index === 0 || items[index - 1]?.groupName === true}
            gutter={gutter}
            height={height}
            focused={focus === index}
            onActivate={() => onActivate(item, index)}
            onHover={() => onHover(item, index)}
          />
        </View>
      ))}
    </View>
  );
}

function Popover<Id extends string = MenuActionId>({
  items,
  anchor,
  matchAnchorWidth = false,
  title,
  titleDetail,
  header,
  onSelect,
  onDismiss,
}: MenuProps<Id>) {
  const reduced = useSharedReducedMotion();
  const view = useWindowDimensions();
  const rootNode = useRef<HTMLElement | null>(null);
  const subNode = useRef<HTMLElement | null>(null);
  const chose = useLeaving(() => ({ menus: [rootNode.current, subNode.current] }));
  const latestAnchor = useRef(anchor);
  latestAnchor.current = anchor;

  /** The submenu's parent, by id, and whether the keyboard is inside it. */
  const [openId, setOpenId] = useState<Id | null>(null);
  const [inSub, setInSub] = useState(false);
  const [focus, setFocus] = useState(-1);
  const [subFocus, setSubFocus] = useState(-1);

  const openIndex = items.findIndex((item) => item.id === openId && item.items !== undefined);
  const parent = openIndex === -1 ? null : items[openIndex];
  const children = parent?.items ?? [];

  const rootPlaced = placeFrom(
    anchor ?? { x: MARGIN, y: MARGIN },
    { width: matchAnchorWidth ? (anchor?.width ?? widthFor(items)) : widthFor(items), height: heightFor(items) + headingFor(title, titleDetail) },
    view,
    { minHeight: ROW_HEIGHT },
  );
  const root = roomFor(rootPlaced, header !== undefined, view);

  const sub =
    parent === null
      ? null
      : place(
          root.left + root.width,
          root.top + headingFor(title, titleDetail) + offsetOfRow(items, openIndex) - PADDING,
          { width: widthFor(children), height: heightFor(children) },
          view,
          { across: root.width, minHeight: ROW_HEIGHT },
        );

  const close = (id: Id) => {
    chose();
    onSelect(id);
    onDismiss();
  };

  /**
   * Everything that means "you are no longer pointing at this menu".
   *
   * A context menu is anchored to a point in a document that can move under it.
   * Scroll is therefore a dismissal, not something to re-anchor against: a
   * `fixed` popover left hanging over a scrolled page points at whatever
   * happens to be under it now, which is how a menu ends up acting on the wrong
   * file. Listening in the capture phase catches scrolling inside the tree,
   * which never reaches `window`. A scroll of the menu's own list is the one
   * exception (`scrollDismisses`): a menu taller than the window scrolls inside itself.
   */
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target !== null && rootNode.current?.contains(target) === true) return;
      if (target !== null && subNode.current?.contains(target) === true) return;
      // The control that opened the menu closes it; any other press outside does its own work too.
      if (mayTake(event) && isOnAnchor(event, latestAnchor.current)) takePress(event, false);
      onDismiss();
    };
    const onScroll = (event: Event) => {
      if (scrollDismisses(event.target, [rootNode.current, subNode.current])) onDismiss();
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onDismiss);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onDismiss);
    };
  }, [onDismiss]);

  /**
   * The menu owns the keyboard while it is open.
   *
   * `keymap.ts` says an overlay does, and says so for a reason worth repeating
   * here: ⌘N while this is open must not create a note behind it. These
   * keys are handled locally rather than through `resolve` because two of them
   * — ← and → — are bound to the *tree's* collapse and expand, and inside this
   * overlay they mean "leave this submenu" and "enter it". Every one of them is
   * consumed with `preventDefault`, so nothing behind the menu sees it.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A chord with Tab in it is the browser's or the system's.
      if (event.key === "Tab" && (event.ctrlKey || event.altKey || event.metaKey)) return;
      const list = inSub ? children : items;
      const at = inSub ? subFocus : focus;
      const move = (next: number) => {
        if (list.length === 0) return;
        const wrapped = (next + list.length) % list.length;
        if (inSub) setSubFocus(wrapped);
        else setFocus(wrapped);
      };

      switch (event.key) {
        case "Escape":
          event.preventDefault();
          onDismiss();
          return;
        // Tab walks this menu's rows as the arrows do. Left to the browser it walks the page behind.
        case "Tab":
          event.preventDefault();
          if (event.shiftKey) move(at === -1 ? list.length - 1 : at - 1);
          else move(at + 1);
          return;
        case "ArrowDown":
          event.preventDefault();
          move(at + 1);
          return;
        case "ArrowUp":
          event.preventDefault();
          move(at === -1 ? list.length - 1 : at - 1);
          return;
        case "ArrowRight": {
          event.preventDefault();
          const item = list[at];
          if (inSub || item?.items === undefined) return;
          setOpenId(item.id);
          setInSub(true);
          setSubFocus(0);
          return;
        }
        case "ArrowLeft":
          event.preventDefault();
          if (!inSub) return;
          setInSub(false);
          setSubFocus(-1);
          setOpenId(null);
          return;
        case "Enter": {
          event.preventDefault();
          const item = list[at];
          if (item === undefined) return;
          /*
            A disabled row refuses the keyboard exactly as it refuses a click.

            The pointer path drops `onPress`, which is invisible from here — so
            without this check a row that was dimmed, inert to a click and
            marked `aria-disabled` fired anyway for anybody driving the menu
            from the keyboard. That is the one group most likely to be reading
            the `aria-disabled` that promised it would not.

            Arrows still land on it, deliberately: `aria-disabled` means "here
            and unavailable", and skipping it would hide from a screen-reader
            user a row everybody else can see.
          */
          if (item.disabled === true) return;
          // A parent is never dispatched — `menu.ts` gives it an id with no
          // handler precisely so a slip here is a no-op rather than a privacy
          // change, and this is the check that keeps it from being either.
          if (item.items !== undefined) {
            setOpenId(item.id);
            setInSub(true);
            setSubFocus(0);
            return;
          }
          close(item.id);
          return;
        }
        default:
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  });

  /*
    `document.body`, not the DOM this component would otherwise mount into —
    `docs/decisions/app-and-console.md`'s "every react-native-web `View` is a
    stacking context" applies to this box exactly as it does to the rail's own
    context menu: `position: fixed` and `zIndex: 1000` only order this popover
    among the *descendants* of whichever `View` it happens to render inside,
    because that `View` carries RNW's base `position: relative; z-index: 0`
    like every other one. `AccountMenuTrigger` is the case that found it —
    the trigger sits at the foot of the rail, an *earlier* sibling of the
    editor region in `AppFrame.tsx`'s tree, so a later sibling with its own
    content at that point on screen painted over the box and ate its clicks,
    silently, measured live as a Chromium e2e timeout rather than anything a
    jsdom suite could see. `Modal` (the sheet's own presentation, just below)
    never had this problem — `react-native-web`'s implementation already
    portals to `document.body` for exactly this reason — so this is the
    popover catching up to what the sheet already had for free, not a new
    idea. `Sheet` above stays where it renders; only this presentation needed
    it, because only this one skips `Modal`.
  */
  return createPortal(
    <>
      <Panel
        items={items}
        title={title}
        titleDetail={titleDetail}
        header={header}
        arrive={arrival(root, anchor, reduced)}
        box={root}
        focus={inSub ? -1 : focus}
        nodeRef={(node) => {
          rootNode.current = node as HTMLElement | null;
        }}
        testID="menu-root"
        onActivate={(item, index) => {
          /*
            `item` is `MenuItem<string>` here — `Panel` is a dumb renderer
            with no reason to know this menu's own id union — but it is the
            same object `items` (this closure's `MenuItem<Id>[]`) handed it,
            so the id genuinely is an `Id`. The cast says only that; it adds
            no behaviour `Panel`'s own typing does not already guarantee.
          */
          const id = item.id as Id;
          if (item.items !== undefined) {
            // Pointing at the row has opened its submenu already, so a press keeps it rather than shutting it.
            setOpenId(id);
            setInSub(false);
            setFocus(index);
            return;
          }
          close(id);
        }}
        onHover={(item, index) => {
          setFocus(index);
          setInSub(false);
          setSubFocus(-1);
          // Hovering a row with no submenu closes whatever was open, so the
          // pointer never leaves a stray panel beside a different row.
          setOpenId(item.items === undefined ? null : (item.id as Id));
        }}
      />
      {parent === null || sub === null ? null : (
        <Panel
          items={children}
          arrive={arrival(sub, { x: root.left + root.width, y: sub.top }, reduced)}
          box={sub}
          focus={subFocus}
          nodeRef={(node) => {
            subNode.current = node as HTMLElement | null;
          }}
          testID="menu-sub"
          onActivate={(item) => close(item.id as Id)}
          onHover={(_item, index) => {
            setInSub(true);
            setSubFocus(index);
          }}
        />
      )}
    </>,
    document.body,
  );
}

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/*                                  compact                                   */
/* -------------------------------------------------------------------------- */

/**
 * The same popover, drawn for a thumb: 44pt rows, a heading, and a submenu as a
 * second page inside the box. A page replaces the rows and opens with a back
 * row, so the way out of it is a row of its own, in the same place every time.
 *
 * It arrives as every menu does (`arrival`), with the page behind it stepped
 * back. Dismissal is the wide popover's: an outside press (which here closes
 * the menu and nothing more), Escape, a scroll of the page under it, or the
 * window losing focus. A scroll of its own list
 * does not dismiss it, so a long menu scrolls inside itself.
 */
function Compact<Id extends string = MenuActionId>({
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
  const view = useWindowDimensions();
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const reduced = useSharedReducedMotion();
  const rootNode = useRef<HTMLElement | null>(null);
  const fadeNode = useRef<HTMLElement | null>(null);
  const chose = useLeaving(() => ({ menus: [rootNode.current], veil: fadeNode.current }));
  const items = sheet?.items ?? pointerItems;
  /** The submenu's parent, by id, so a re-render with new items cannot leave a stale page on screen. */
  const [openId, setOpenId] = useState<Id | null>(null);
  const parent = items.find((item) => item.id === openId && item.items !== undefined) ?? null;
  const page = parent?.items ?? items;
  const gutter = hasIcons(page);

  // Wide enough for the root and the page it may open, so paging does not resize the box.
  const width = matchAnchorWidth && anchor?.width !== undefined ? anchor.width : compactWidthFor([...items, ...(parent?.items ?? [])], view.width);
  const heading = parent === null ? headingFor(title, titleDetail) : 0;
  const box: Box = placeFrom(
    anchor ?? { x: MARGIN, y: MARGIN },
    {
      width,
      height: heightFor(page, true) + heading + (parent === null ? 0 : BACK_ROW_BLOCK),
    },
    view,
    { minHeight: TOUCH_ROW_MIN_HEIGHT },
  );

  useEffect(() => {
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null;
      if (target !== null && rootNode.current?.contains(target) === true) return;
      // Under a thumb the page is stepped back and the press only closes the menu, as on iOS and Android.
      if (mayTake(event)) takePress(event, true);
      onDismiss();
    };
    const onScroll = (event: Event) => {
      if (scrollDismisses(event.target, [rootNode.current])) onDismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        return tabWithin(rootNode.current, event.shiftKey);
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      onDismiss();
    };
    // `pointerdown` as well as `mousedown`: a tap on a phone page that has no
    // click handler fires pointer events but, on iOS, no compatibility mouse events.
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onDismiss);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onDismiss);
    };
  }, [onDismiss]);

  // Portalled to `document.body` for the reason the popover is: a `View`'s own
  // stacking context would otherwise bound this box's z-order.
  return createPortal(
    <>
    <View
      ref={(node) => {
        fadeNode.current = node as HTMLElement | null;
      }}
      aria-hidden
      style={[styles.fade, fadeFrom(anchor), fadeIn(reduced)]}
      testID="menu-fade"
    />
    <View
      ref={(node) => {
        rootNode.current = node as HTMLElement | null;
      }}
      role="menu"
      testID="menu-root"
      style={[styles.panel, fixedAt(roomFor(box, parent === null && (sheet?.header ?? header) !== undefined, view)), arrival(box, anchor, reduced)]}
    >
      {parent === null && title !== undefined ? <MenuHeading title={title} detail={titleDetail} touch /> : null}
      {parent === null ? (sheet?.header ?? header ?? null) : null}
      {parent === null ? null : (
        <>
          {/* The chevron is drawn, not spelled, so the accessible name is "Back to …" and nothing else. */}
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
              chose();
              onSelect(item.id);
              onDismiss();
            }}
          />
        </View>
      ))}
    </View>
    </>,
    document.body,
  );
}

export function Menu<Id extends string = MenuActionId>(props: MenuProps<Id>) {
  const { width } = useWindowDimensions();

  /**
   * The room decides, not the device — see the header. Two components rather
   * than one with branches inside it, so switching presentations remounts
   * instead of carrying a popover's keyboard state into a menu that has none.
   */
  return densityFor(width) === "compact" ? <Compact {...props} /> : <Popover {...props} />;
}

const makeStyles = (colors: Colors, shadows: Shadows) => StyleSheet.create({
  /* ------------------------------- compact ------------------------------- */


  /* ------------------------------- popover ------------------------------- */

  /** The page behind a phone's menu, stepped back. It takes no press: the page's own does the dismissing. */
  fade: { position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 9999, pointerEvents: "none", backgroundColor: colors.pageFade } as unknown as ViewStyle,

  panel: {
    paddingVertical: PADDING,
    borderRadius: radii.popup,
    backgroundColor: colors.menuSurface,
    boxShadow: shadows.popup,
    overflow: "hidden",
    /*
      Above react-native-web's `Modal` (its ModalAnimation layer is 9999), so
      a popover opened from inside one — the settings overlay is a Modal —
      paints over it instead of under it. Found on Mail and calendar's "…"
      menu, which opened invisibly behind the page that opened it.
    */
    zIndex: 10000,
  },
});
