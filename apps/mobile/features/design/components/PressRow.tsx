import { useState, type ReactNode } from "react";
import {
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { radii } from "../tokens";
import { FocusRing } from "./FocusRing";
import { useHoverIntent } from "../useHoverIntent";
import { useQuickEase } from "../useEased";

/** `FocusRing` is the ring. Without this the browser draws its own outline under it, and the ring looks doubled. */
const NO_OUTLINE = { outlineStyle: "none" } as unknown as ViewStyle;

/**
 * A pressable that is not a button shape — the rail entries, tree nodes, and
 * the workspace switcher. Handles hover/focus the same way so every
 * interactive surface in the console behaves alike.
 */
export function PressRow({
  children,
  onPress,
  selected = false,
  accessibilityLabel,
  role = "button",
  style,
  hoverStyle,
  selectedStyle,
  radius = radii.md,
  hitSlop,
  testID,
  ariaExpanded,
  ariaHasPopup,
  ariaChecked,
  ariaCurrent,
  disabled,
  onLongPress,
  delayLongPress,
  onIntent,
}: {
  children: ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  /**
   * The row is probably about to be pressed: a pointer rested on it, or a
   * finger went down on it (`useHoverIntent`). Fired before `onPress`, so
   * whatever the press will need can start on its way — a note's read, from
   * the file tree.
   */
  onIntent?: () => void;
  /**
   * A press held. Passed straight to `Pressable`.
   *
   * It used to be absent, and that was a silent bug rather than a missing
   * feature: `FolderRow` and the tree spread `useRowInteractions`' native
   * `onLongPress` into this component, which dropped it — so a long press on
   * a folder row did nothing on the native build.
   */
  onLongPress?: () => void;
  delayLongPress?: number;
  selected?: boolean;
  accessibilityLabel: string;
  role?: "button" | "tab" | "link" | "checkbox" | "menuitem";
  /**
   * `StyleProp`, not a bare `ViewStyle`, so a caller can layer an accent over
   * the sizing style a mode picked. The three below stay bare objects: they are
   * *states*, and each is applied whole or not at all.
   */
  style?: StyleProp<ViewStyle>;
  hoverStyle?: ViewStyle;
  selectedStyle?: ViewStyle;
  radius?: number;
  /**
   * Touch area beyond the drawn box.
   *
   * The only honest way to draw a row shorter than `layout.minTouchTarget`
   * without shipping a target shorter than it. The file tree's phone row is
   * `layout.explorerRow` — 36pt, the pitch Obsidian sets — because a 48pt row
   * is a tree that shows five folders where the reference shows eight. The
   * missing 8pt is bought back here, where nothing can see it. **Pad the
   * pressable, never the visual**, and never the other way round.
   */
  hitSlop?: PressableProps["hitSlop"];
  testID?: string;
  /**
   * For a disclosure control — the compact account trigger, so far. Both are
   * plain pass-throughs rather than derived from `role`, because most rows
   * that pass a `role` are not menus: adding them unconditionally would put
   * `aria-haspopup="false"`-shaped noise on every tab and link this component
   * draws.
   */
  ariaExpanded?: boolean;
  /**
   * Not one of `View`'s typed accessibility props (`aria-expanded` is, and is
   * declared directly below) — RN-Web still renders it
   * (`createDOMProps`'s own `ariaHasPopup`), so this is passed through the
   * same escape hatch `TabStrip.tsx`'s `mouseButtonProps` uses for a DOM
   * attribute the platform supports ahead of its own types.
   */
  ariaHasPopup?: "menu";
  /**
   * `menuitemradio` (or `checkbox`, where `role` says so), spelled the way this component spells everything else.
   *
   * The action menu's visibility items are three mutually exclusive states, and
   * the sheet is the *only* presentation of them on a phone — so leaving the
   * state out of the accessible tree would make "which visibility is this note
   * actually on" a question the pointer layout answers and the phone does not.
   *
   * A pass-through like the two above rather than derived from `selected`:
   * `selected` already means `aria-selected` on a tab here, and the two are
   * different claims — one is "this is the tab you are looking at", the other
   * is "this is the setting in force".
   *
   * The role travels with it because the pair is only valid together: ARIA has
   * no `aria-checked` on a plain button, and `role` here is deliberately a
   * four-value union rather than the whole ARIA vocabulary.
   */
  ariaChecked?: boolean;
  /** The row for what is on screen now, in a list that opens things: "current" to a screen reader. */
  ariaCurrent?: boolean;
  /**
   * A control that is drawn and has nothing behind it.
   *
   * The breadcrumb's `‹ ›` are the case: they are dimmed in place at the ends
   * of a history rather than removed, because two controls that come and go
   * move every segment beside them — and a row whose `onPress` is simply
   * absent is inert without *saying* so, which had a screen reader announcing
   * "Go back, button" on a console with nowhere to go back to. Dimmed and
   * announced-as-available is a worse lie than absent.
   *
   * Passed to `Pressable`'s own `disabled` rather than spelled as an
   * `aria-disabled` prop beside the two above, because react-native-web's
   * `Pressable` writes that attribute *itself* from `disabled` — so a hand-set
   * one is overwritten with `undefined` and the row goes back to lying,
   * silently. It also takes the row out of the tab order, which is the other
   * half of what "there is nothing here" means.
   */
  disabled?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const intent = useHoverIntent(onIntent);
  const eased = useQuickEase();

  return (
    <Pressable
      role={role}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      // `aria-selected` is set directly rather than through
      // `accessibilityState`. react-native-web 0.21 no longer maps
      // `accessibilityState.selected` to an ARIA attribute, so the previous
      // spelling emitted **nothing** — every `role="tab"` in this app was
      // unlabelled for assistive tech, silently, and a render test asserting
      // the prop was passed would still have gone green.
      aria-selected={role === "tab" ? selected : undefined}
      aria-expanded={ariaExpanded}
      {...(ariaCurrent === true ? { "aria-current": "page" as const } : {})}
      {...(ariaChecked === undefined
        ? {}
        : ({ role: role === "checkbox" ? role : "menuitemradio", "aria-checked": ariaChecked } as unknown as {
            role: undefined;
          }))}
      {...(ariaHasPopup === undefined
        ? {}
        : ({ "aria-haspopup": ariaHasPopup } as unknown as { "aria-haspopup": string }))}
      // A box to tick takes Space; react-native-web presses only a button with it.
      {...(role !== "checkbox"
        ? {}
        : ({
            onKeyDownCapture: (event: { key: string; repeat?: boolean; preventDefault: () => void; currentTarget: { click(): void } }) => {
              if (event.key !== " " || disabled) return;
              event.preventDefault();
              if (event.repeat !== true) event.currentTarget.click();
            },
          } as object))}
      hitSlop={hitSlop}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      onHoverIn={() => {
        setHovered(true);
        intent.hoverIn();
      }}
      onHoverOut={() => {
        setHovered(false);
        intent.hoverOut();
      }}
      onPressIn={onIntent === undefined ? undefined : intent.pressIn}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      style={[NO_OUTLINE, eased, style, hovered && !selected && hoverStyle, selected && selectedStyle]}
    >
      {children}
      {/*
        Not on a disabled row: a control disabled while it holds focus (`‹` at
        the start of history) never fires blur, and the ring would stay.
      */}
      <FocusRing visible={focused && !disabled} radius={radius} />
    </Pressable>
  );
}
