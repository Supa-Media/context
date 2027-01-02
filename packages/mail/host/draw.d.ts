/** Controls for Mail's dialogs, search field and actions. */
import type { ComponentProps, ReactNode, Ref, RefObject } from "react";
import type { GestureResponderEvent, StyleProp, TextInput, View, ViewStyle } from "react-native";
import type { Anchor, Button as ScreenButton, Popover as ScreenPopover, StatusTone } from "@context/sdk/screens";

type ButtonProps = ComponentProps<typeof ScreenButton>;
export function Button(props: Pick<ButtonProps, "label" | "onPress" | "disabled" | "testID"> & {
  variant: "dialog" | "dialogPrimary";
}): ReactNode;
export const ButtonGroupContext: {
  Provider(props: { value: { size: "lg"; fill: "column" } | null; children: ReactNode }): ReactNode;
};
export function CheckBox(props: { on: boolean }): ReactNode;
export function FieldBox(props: {
  label: string;
  ref: Ref<TextInput>;
  boxStyle: ViewStyle;
  after: ReactNode;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  testID: string;
}): ReactNode;
export function OneSolid(props: { children: ReactNode }): ReactNode;
export function StandingButton(props: Pick<ButtonProps, "size" | "label" | "accessibilityLabel" | "onPress" | "testID">): ReactNode;
export function statusIcon(tone: StatusTone): string | null;
export function useDrawsMark(): { draws: boolean; onWidth: (width: number) => void };
export function UndoLine(props: {
  message: string;
  tone?: "warn";
  onUndo?: () => void;
  undoLabel?: string;
  touch: boolean;
  style: StyleProp<ViewStyle>;
  testID: string;
  undoTestID?: string;
}): ReactNode;

/** A menu opens from a press or from the measured bounds of a button. */
export function anchorFromEvent(event: GestureResponderEvent): Anchor | undefined;
export function measureAnchor(view: View | null, done: (anchor: Anchor) => void): void;
export function useMenuAnchor(): { ref: RefObject<View | null>; measure: (done: (anchor: Anchor) => void) => void };
export function Popover(props: Omit<ComponentProps<typeof ScreenPopover>, "anchor"> & {
  anchor: Pick<Anchor, "x" | "y"> & { bottom: number; button: Required<Anchor> };
}): ReactNode;
export function PageModal(props: { name: string; touch: boolean; onRequestClose: () => void; children: ReactNode }): ReactNode;
export function useBrowserBack(onClose: () => void): void;
export function FocusReturn(props: Record<string, never>): ReactNode;
export function focusFromKeyboard(): boolean;
export function useKeepsFocus(root: RefObject<View | null>, moved: string, target: string): void;
export function useKeyboardRoom(root: RefObject<View | null>): number;
export const KeyboardRoomMade: { Provider(props: { value: true; children: ReactNode }): ReactNode };

export function useScheme(): "light" | "dark";
export function typeFor(density: "compact"): { readonly h2: number };
export const motion: { readonly quickMs: number };
export function useSharedReducedMotion(): boolean;
