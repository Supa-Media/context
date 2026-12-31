import { Children, createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type TargetedEvent,
  type ViewStyle,
} from "react-native";
import { densityFor } from "../../app/frame";
import { arriveAlone, leaveBehind } from "../leaving";
import { fonts, leading, motion, pointerType as t, radii } from "../tokens";
import { useThemedStyles, type Colors, type Shadows } from "../theme";
import { Button, ButtonGroupContext, DialogButtonSizeContext } from "./Button";
import { FocusReturn } from "./FocusReturn";
import { HOLDS } from "./holds";
import { Icon } from "./Icon";
import { useSharedReducedMotion } from "./Reveal";
import { Text } from "./Text";

/**
 * The one dialog (Standardized UI step 3, Dec 5, 2026): a card in the middle
 * of the window, on a computer and on a phone (Dev, 2026-12-24, in place of the
 * sheet from the bottom). Urkel's component audit found 35 dialogs hand-built on the raw Modal,
 * with corners at 10, 14, 16, 18 and 22; this is the one they move onto.
 *
 * - **Dialog**: 460 wide (`width` for a dialog with a chart in it), on the menus'
 *   paper with their shadow and corner and no border, over the `scrim` token.
 *   The title is Libron 19.
 * - **On a phone** (below `layout.narrowBreakpoint`, or `sheet`): the same card,
 *   closer to the window's sides.
 * - **Popover** (`anchor`): the card opens where the thing that raised it is,
 *   over a clear scrim. Ignored on a phone.
 *
 * Its actions go in `DialogActions`, which sizes every Button in it: 36 and
 * bottom right on a computer, 44 and an equal share of the width on a phone.
 *
 * **How it moves** (UI guide, section 6), in a browser: the page dims and the
 * card rises 8 at the middle speed; when it is answered or dismissed both go
 * at the quick one (`leaveBehind`), while the app carries on. On iOS and
 * Android it keeps the platform's fade.
 */
export function Dialog({
  title,
  accessibleName,
  describedBy,
  children,
  onClose,
  sheet,
  anchor,
  width,
  closable = false,
  dismissable = true,
  alert = false,
  badge,
  headAction,
  overlay,
  titleTestID,
  scrimProps,
  tellRoom = false,
  testID,
}: {
  title: string;
  /** The card's name for a screen reader, when it is not the title itself. */
  accessibleName?: string;
  /** The id of the words a screen reader hears after the name, for a dialog that is a question. */
  describedBy?: string;
  children: ReactNode;
  onClose: () => void;
  /** Force the phone's card or the computer's. Omitted, an unanchored dialog follows the window. */
  sheet?: boolean;
  /** Where the thing that raised it is, in window coordinates: open there as a popover. */
  anchor?: DialogAnchor;
  /** A wider card than the usual 460, for a dialog with a chart in it. */
  width?: number;
  /** An × beside the title, for a dialog whose only button is its own action. */
  closable?: boolean;
  /**
   * Off for a notice that must be answered with one of its own buttons: the
   * scrim and the platform's back do nothing.
   */
  dismissable?: boolean;
  /** A question about something that cannot be undone: read out as an alert dialog. */
  alert?: boolean;
  /** A short mark beside the title: how many invitations are left. */
  badge?: ReactNode;
  /** A control beside the title that is not a mark, such as a More menu's button. */
  headAction?: ReactNode;
  /**
   * Drawn over the whole window, beside the card rather than inside it: a menu
   * that opens from a control in the dialog, positioned in window coordinates.
   */
  overlay?: ReactNode;
  titleTestID?: string;
  /** Extra props for the scrim: the feedback dialog marks itself out of its own screenshot. */
  scrimProps?: Record<string, unknown>;
  /** Measure the title, so what is inside can ask `useDialogRoom` how tall it may be. */
  tellRoom?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const frame = useWindowDimensions();
  // An anchored popover was asked for where it was raised; only an unanchored
  // dialog follows the window on its own.
  const onPhone = sheet ?? (anchor === undefined && densityFor(frame.width) === "compact");
  const placed = anchor === undefined || onPhone ? null : placeAnchored(anchor, frame);
  const [headHeight, setHeadHeight] = useState<number | null>(null);
  const around = onPhone ? PHONE_AROUND : CARD_AROUND;
  const room = headHeight === null ? null : frame.height - headHeight - 2 * around.scrim - around.top - around.bottom - BODY_TOP;
  const reduced = useSharedReducedMotion();
  const moving = arriving !== null && !reduced ? arriving : null;
  const scrim = useRef<View>(null);
  // A question that takes over from another finds the page still dimmed by it, and goes on from however much of
  // that was left, rather than dimming the page again from nothing.
  const [dimmed, setDimmed] = useState(false);
  const canMove = useRef(moving !== null);
  canMove.current = moving !== null;
  useLayoutEffect(() => {
    const left = arriveAlone("popup");
    if (left !== null && canMove.current) {
      setDimmed(true);
      (scrim.current as unknown as HTMLElement | null)?.animate?.([{ opacity: left }, { opacity: 1 }], { duration: motion.layoutMs, easing: motion.ease });
    }
    return () =>
      leaveBehind(scrim.current, {
        part: { find: (within) => within.querySelector('[role="dialog"], [role="alertdialog"]'), to: SETTLED_BACK },
      });
  }, []);
  return (
    <Modal
      aria-label={accessibleName ?? title}
      transparent
      // In a browser the dimming and the card's rise are the app's own (`arriving`), not the platform's fade.
      animationType={arriving === null ? "fade" : "none"}
      onRequestClose={dismissable ? onClose : () => {}}
      visible
      // An iPad turned sideways keeps the dialog: the consent dialog was built
      // this way for App Review, and every dialog now is.
      supportedOrientations={ORIENTATIONS}
    >
      <FocusReturn />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.avoid}>
      <Pressable
        tabIndex={-1}
        ref={scrim}
        accessible={HOLDS}
        style={[styles.scrim, onPhone && styles.phoneScrim, placed !== null && styles.anchoredScrim, !dimmed && moving?.scrim]}
        accessibilityLabel={dismissable ? "Close" : undefined}
        onPress={dismissable ? onClose : undefined}
        {...(Platform.OS === "web" ? { onFocus: intoFirstField } : {})}
        {...scrimProps}
      >
        {/* Swallow presses inside the card so the scrim only closes on the scrim. */}
        <Pressable
          style={[
            styles.card,
            width !== undefined && !onPhone && { maxWidth: width },
            onPhone && styles.phoneCard,
            placed !== null && [styles.anchored, placed],
            moving?.card,
            describedBy !== undefined && styles.heard,
          ]}
          onPress={() => {}}
          accessible={HOLDS}
          onAccessibilityEscape={dismissable ? onClose : undefined}
          accessibilityLabel={accessibleName ?? title}
          role={alert ? "alertdialog" : "dialog"}
          aria-modal
          {...(describedBy === undefined ? {} : { "aria-describedby": describedBy, tabIndex: -1 as const })}
          testID={testID ?? (onPhone ? "dialog-sheet" : "dialog-card")}
        >
          <View style={styles.head} onLayout={tellRoom ? (event) => setHeadHeight(event.nativeEvent.layout.height) : undefined}>
            <Text role="heading" aria-level={2} style={styles.title} testID={titleTestID}>
              {title}
            </Text>
            {badge}
            {headAction}
            {closable ? (
              <Button
                kind="icon"
                size="sm"
                label="Close"
                onPress={onClose}
                testID="dialog-close"
                style={styles.close}
                icon={({ size, color }) => <Icon name="close" size={size} color={color} />}
              />
            ) : null}
          </View>
          <PhoneContext.Provider value={onPhone}>
            <DialogButtonSizeContext.Provider value={onPhone ? "lg" : "md"}>
              <RoomContext.Provider value={room}>
                <View style={styles.body}>{children}</View>
              </RoomContext.Provider>
            </DialogButtonSizeContext.Provider>
          </PhoneContext.Provider>
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
      {overlay}
    </Modal>
  );
}

const ORIENTATIONS: ("portrait" | "landscape")[] = ["portrait", "landscape"];

/** Where a card starts from and goes back to: 8 lower and a touch smaller. */
const SETTLED_BACK = "translateY(8px) scale(.98)";
const ARRIVE = { animationDuration: `${motion.layoutMs}ms`, animationTimingFunction: motion.ease };
/**
 * The dimming and the card's rise, in a browser. Made by `StyleSheet.create`,
 * the only place react-native-web turns keyframes into a rule (see `Menu.web`).
 */
const arriving =
  Platform.OS === "web"
    ? StyleSheet.create({
        scrim: { animationKeyframes: { from: { opacity: 0 }, to: { opacity: 1 } }, ...ARRIVE },
        card: { animationKeyframes: { from: { transform: SETTLED_BACK }, to: { transform: "none" } }, ...ARRIVE },
      } as unknown as Record<"scrim" | "card", ViewStyle>)
    : null;

/**
 * Whether the dialog around is the phone's; `DialogActions` reads it.
 * `null` outside any dialog.
 */
const PhoneContext = createContext<boolean | null>(null);

/** The space outside the card and inside its top and bottom edges, and between the title and the body. */
const CARD_AROUND = { scrim: 24, top: 22, bottom: 20 };
const PHONE_AROUND = { scrim: 20, top: 20, bottom: 20 };
const BODY_TOP = 10;

const RoomContext = createContext<number | null>(null);

/** How tall a `tellRoom` dialog's body can be in this window. `null` until the title is measured. */
export function useDialogRoom(): number | null {
  return useContext(RoomContext);
}

/** Whether this is drawn inside a `Dialog`, for a part shared with screens that are not. */
export function useInDialog(): boolean {
  return useContext(PhoneContext) !== null;
}

/**
 * A dialog's action row: Quiet then Primary, the same size, so saying no is as
 * easy as yes. Bottom right at 36 on a computer; on a phone each takes an equal
 * share of the width at 44, where a thumb is.
 */
export function DialogActions({
  children,
  stacked: asked = false,
}: {
  children: ReactNode;
  /** On a phone, one above the other with the main button on top: for labels too long to share a row. */
  stacked?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const phone = useContext(PhoneContext) === true;
  // Three or more on a phone stack full width: an equal share of 350pt is too
  // narrow for "Use default (Tex)".
  const stacked = phone && (asked || Children.toArray(children).length > 2);
  const fill = !phone ? false : stacked ? "column" : "row";
  return (
    <ButtonGroupContext.Provider value={{ size: phone ? "lg" : "md", fill }}>
      <View style={[styles.actions, phone && styles.phoneActions, stacked && styles.stackedActions]}>{children}</View>
    </ButtonGroupContext.Provider>
  );
}

/** A point in window coordinates: the top-left corner the card should open at. */
export interface DialogAnchor {
  x: number;
  y: number;
}

/** The anchored card's width, and the height it is assumed to need when deciding whether it fits below. */
export const ANCHORED_WIDTH = 360;
export const ANCHORED_HEIGHT = 520;
const EDGE = 8;

/**
 * Where an anchored card goes: at the anchor, pulled back inside the window
 * by the 8pt edge when it would spill past the right or the bottom, and never
 * taller than the window. Exported for its tests.
 */
export function placeAnchored(
  anchor: DialogAnchor,
  frame: { width: number; height: number },
): { left: number; top: number; width: number; maxHeight: number } {
  const width = Math.min(ANCHORED_WIDTH, frame.width - EDGE * 2);
  const maxHeight = frame.height - EDGE * 2;
  const left = Math.max(EDGE, Math.min(anchor.x, frame.width - width - EDGE));
  const top = Math.max(EDGE, Math.min(anchor.y, frame.height - Math.min(ANCHORED_HEIGHT, maxHeight) - EDGE));
  return { left, top, width, maxHeight };
}

/**
 * Focus arriving on the scrim from outside the dialog goes to its first
 * field instead, or, in a dialog with words to hear and no field, to the card,
 * so a screen reader starts with its name and those words.
 *
 * A dialog opened from a menu sheet opened while that sheet was closing: the
 * sheet gave focus back to the button that raised it, which took it from the
 * dialog's own `autoFocus` field, and react-native-web's modal then pulled it
 * back in to the first thing it could focus, the scrim. So Rename, Tags and
 * the rest opened with no caret and no keyboard. Web only: it is the web
 * modal's focus trap that lands here.
 */
function intoFirstField(event: NativeSyntheticEvent<TargetedEvent>) {
  // On the web this is React DOM's focus event, with the DOM's own nodes on it.
  const dom = event as unknown as { target: unknown; currentTarget: HTMLElement; relatedTarget: unknown };
  const scrim = dom.currentTarget;
  if (dom.target !== scrim) return;
  const from = dom.relatedTarget;
  if (from instanceof Node && scrim.contains(from)) return;
  const field = scrim.querySelector<HTMLElement>("input, textarea") ?? scrim.querySelector<HTMLElement>("[aria-describedby][aria-modal]");
  // After the trap's own walk, which goes on to the next thing it can focus once this one has let go.
  if (field !== null) setTimeout(() => field.focus(), 0);
}

const makeStyles = (colors: Colors, shadows: Shadows) => StyleSheet.create({
  /** The iPhone keyboard lifts the card: padding under it, so a field in the dialog stays in view. */
  avoid: { flex: 1 },
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
    padding: CARD_AROUND.scrim,
  },
  card: {
    width: "100%",
    maxWidth: 460,
    borderRadius: radii.popup,
    backgroundColor: colors.menuSurface,
    maxHeight: "100%",
    paddingTop: CARD_AROUND.top,
    paddingBottom: CARD_AROUND.bottom,
    paddingHorizontal: 24,
    boxShadow: shadows.popup,
  },
  /** Holds focus so it is read out; the ring belongs to the buttons in it. */
  heard: { outlineWidth: 0, outlineStyle: "none" as never },
  /** On a phone the card is the same card, in the middle, close to the window's sides. */
  phoneScrim: { padding: PHONE_AROUND.scrim },
  phoneCard: { maxWidth: 460, paddingTop: PHONE_AROUND.top, paddingBottom: PHONE_AROUND.bottom, paddingHorizontal: 20 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: {
    flexShrink: 1,
    fontFamily: fonts.reading,
    fontSize: t.h3,
    lineHeight: leading(t.h3, 1.35),
    fontWeight: "600",
    color: colors.text,
  },
  close: { marginLeft: "auto" },
  /** Shrinks, so a ScrollView inside scrolls rather than pushing the card off the window. */
  body: { marginTop: BODY_TOP, gap: 14, flexShrink: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, marginTop: 8 },
  phoneActions: { flexWrap: "nowrap", gap: 12 },
  stackedActions: { flexDirection: "column-reverse" },
  /** Under a popover the window stays as it was: the card is the only thing that changed. */
  anchoredScrim: { backgroundColor: "transparent", alignItems: "stretch", justifyContent: "flex-start", padding: 0 },
  anchored: {
    position: "absolute",
    maxWidth: undefined,
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
});
