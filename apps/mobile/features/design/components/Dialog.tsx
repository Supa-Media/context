import { Children, createContext, useContext, type ReactNode } from "react";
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
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { densityFor } from "../../app/frame";
import { fonts, leading, pointerType as t, radii, tracking } from "../tokens";
import { useThemedStyles, type Colors, type Shadows } from "../theme";
import { Button, ButtonGroupContext, DialogButtonSizeContext } from "./Button";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * The one dialog (Standardized UI step 3, Dec 5, 2026): a card in the middle
 * of the window on desktop, and the same dialog as a sheet on a phone's bottom
 * edge. Urkel's component audit found 35 dialogs hand-built on the raw Modal,
 * with corners at 10, 14, 16, 18 and 22; this is the one they move onto.
 *
 * - **Dialog** (pointer widths): centred, 460 wide (`width` for a dialog with a
 *   chart in it), the outer 16 corner, a hairline edge, shadow level 2 (the
 *   `window` shadow), over the `scrim` token. Title at the h3 role (19).
 * - **Sheet** (below `layout.narrowBreakpoint`, or `sheet`): full width on the
 *   bottom edge, top corners 16, paid enough at the foot to clear a home
 *   indicator. No grabber, because it cannot be dragged.
 * - **Popover** (`anchor`): the card opens where the thing that raised it is,
 *   over a clear scrim, at shadow level 1 (`floating`). Ignored on a sheet.
 *
 * Its actions go in `DialogActions`, which sizes every Button in it: 36 and
 * bottom right on a card, 44 and an equal share of the width on a sheet.
 */
export function Dialog({
  title,
  accessibleName,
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
  testID,
}: {
  title: string;
  /** The card's name for a screen reader, when it is not the title itself. */
  accessibleName?: string;
  children: ReactNode;
  onClose: () => void;
  /** Force the sheet or the card. Omitted, an unanchored dialog in a phone-width window is a sheet. */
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
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const frame = useWindowDimensions();
  // Read softly: a dialog raised outside the app's provider (a test, an
  // embedded page) pays the fixed foot rather than throwing.
  const bottomInset = useContext(INSETS)?.bottom ?? 0;
  // An anchored popover was asked for where it was raised; only an unanchored
  // dialog turns into a sheet on its own.
  const asSheet = sheet ?? (anchor === undefined && densityFor(frame.width) === "compact");
  const placed = anchor === undefined || asSheet ? null : placeAnchored(anchor, frame);
  return (
    <Modal
      transparent
      animationType="fade"
      onRequestClose={dismissable ? onClose : () => {}}
      visible
      // An iPad turned sideways keeps the dialog: the consent dialog was built
      // this way for App Review, and every dialog now is.
      supportedOrientations={ORIENTATIONS}
    >
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.avoid}>
      <Pressable
        style={[styles.scrim, asSheet && styles.sheetScrim, placed !== null && styles.anchoredScrim]}
        accessibilityLabel={dismissable ? "Close" : undefined}
        onPress={dismissable ? onClose : undefined}
        {...(Platform.OS === "web" ? { onFocus: intoFirstField } : {})}
        {...scrimProps}
      >
        {/* Swallow presses inside the card so the scrim only closes on the scrim. */}
        <Pressable
          style={[
            styles.card,
            width !== undefined && !asSheet && { maxWidth: width },
            asSheet && [styles.sheet, { paddingBottom: Math.max(SHEET_FOOT, bottomInset + 12) }],
            placed !== null && [styles.anchored, placed],
          ]}
          onPress={() => {}}
          accessibilityLabel={accessibleName ?? title}
          role={alert ? "alertdialog" : "dialog"}
          aria-modal
          testID={testID ?? (asSheet ? "dialog-sheet" : "dialog-card")}
        >
          <View style={styles.head}>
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
          <SheetContext.Provider value={asSheet}>
            <DialogButtonSizeContext.Provider value={asSheet ? "lg" : "md"}>
              <View style={styles.body}>{children}</View>
            </DialogButtonSizeContext.Provider>
          </SheetContext.Provider>
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
      {overlay}
    </Modal>
  );
}

const ORIENTATIONS: ("portrait" | "landscape")[] = ["portrait", "landscape"];

/** The safe-area insets, or none where the library's context is stubbed away. */
const INSETS = SafeAreaInsetsContext ?? createContext<{ bottom: number } | null>(null);

/**
 * Whether the dialog around is drawn as a sheet; `DialogActions` reads it.
 * `null` outside any dialog.
 */
const SheetContext = createContext<boolean | null>(null);

/** Whether this is drawn inside a `Dialog`, for a part shared with screens that are not. */
export function useInDialog(): boolean {
  return useContext(SheetContext) !== null;
}

/**
 * A dialog's action row: Quiet then Primary, the same size, so saying no is as
 * easy as yes. Bottom right at 36 on a card; on a sheet each takes an equal
 * share of the width at 44, where a thumb is.
 */
export function DialogActions({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const sheet = useContext(SheetContext) === true;
  // Three or more on a sheet stack full width: an equal share of 350pt is too
  // narrow for "Use default (Tex)".
  const stacked = sheet && Children.toArray(children).length > 2;
  const fill = !sheet ? false : stacked ? "column" : "row";
  return (
    <ButtonGroupContext.Provider value={{ size: sheet ? "lg" : "md", fill }}>
      <View style={[styles.actions, sheet && styles.sheetActions, stacked && styles.stackedActions]}>{children}</View>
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
/** A sheet's foot with no inset reported: enough to clear a home indicator. */
const SHEET_FOOT = 34;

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
 * field instead.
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
  const field = scrim.querySelector<HTMLElement>("input, textarea");
  // After the trap's own walk, which goes on to the next thing it can focus once this one has let go.
  if (field !== null) setTimeout(() => field.focus(), 0);
}

const makeStyles = (colors: Colors, shadows: Shadows) => StyleSheet.create({
  /** The iPhone keyboard lifts the sheet: padding under it, so a field in the dialog stays in view. */
  avoid: { flex: 1 },
  scrim: {
    flex: 1,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 460,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.floating,
    backgroundColor: colors.surface2,
    maxHeight: "100%",
    paddingTop: 22,
    paddingBottom: 20,
    paddingHorizontal: 24,
    boxShadow: shadows.window,
  },
  /** The scrim under a sheet: the card sits on the bottom edge. */
  sheetScrim: { justifyContent: "flex-end", padding: 0 },
  /** A sheet: full width, flat along the edge it sits on. */
  sheet: {
    maxWidth: "100%",
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderRadius: 0,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingHorizontal: 20,
  },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: {
    flexShrink: 1,
    fontFamily: fonts.display,
    fontSize: t.h3,
    lineHeight: leading(t.h3, 1.35),
    fontWeight: "600",
    letterSpacing: tracking(t.h3, -0.01),
    color: colors.text,
  },
  close: { marginLeft: "auto" },
  /** Shrinks, so a ScrollView inside scrolls rather than pushing the card off the window. */
  body: { marginTop: 12, gap: 12, flexShrink: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, marginTop: 8 },
  sheetActions: { flexWrap: "nowrap", gap: 12 },
  stackedActions: { flexDirection: "column-reverse" },
  /** Under a popover the window stays as it was: the card is the only thing that changed. */
  anchoredScrim: { backgroundColor: "transparent", alignItems: "stretch", justifyContent: "flex-start", padding: 0 },
  anchored: {
    position: "absolute",
    maxWidth: undefined,
    paddingVertical: 16,
    paddingHorizontal: 16,
    boxShadow: shadows.floating,
  },
});
