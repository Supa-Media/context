/** The controls and drawing helpers used by Bots' panels and chat. */
import type { ComponentProps, ReactNode, Ref } from "react";
import type { GestureResponderEvent, StyleProp, TextInput, TextInputProps, ViewStyle } from "react-native";
import type { Anchor, Button } from "@context/sdk/screens";

type Action = Required<Pick<ComponentProps<typeof Button>, "label" | "size" | "testID">>;
export function SolidButton(props: Action & { onPress?: () => void; disabled?: boolean; tone?: "danger" }): ReactNode;
export function StandingButton(props: Action & { onPress: () => void }): ReactNode;
export function FieldButton(props: Action & { kind: "primary" | "quiet"; disabled: boolean; onPress: () => void }): ReactNode;
export function CheckBox(props: { on: boolean }): ReactNode;
export function LoadingGroup(props: { children: ReactNode }): ReactNode;
export function UndoLine(props: { message: string; onUndo: () => void; testID: string; undoTestID: string }): ReactNode;

/** Model search keeps the input focused when clearing the query. */
type SearchInput = Pick<TextInputProps,
  "submitBehavior" | "blurOnSubmit" | "value" | "onChangeText" | "placeholder" | "autoCapitalize" | "autoCorrect" | "testID"
>;
export function FieldBox(props: SearchInput & {
  ref: Ref<TextInput>;
  label: string;
  boxStyle: StyleProp<ViewStyle>;
  after: ReactNode;
}): ReactNode;
export function TouchSlop(props: { x: number; y: number }): ReactNode;
export function maskImage(css: string): ViewStyle;

export function usePushedOver(pushed: boolean, phone: boolean): boolean;
export function PushedPage(props: {
  name: string;
  children: ReactNode;
  onBack: () => void;
  arrives?: boolean;
  level?: number;
  paper?: boolean;
  testID: string;
}): ReactNode;

export function anchorFromEvent(event: GestureResponderEvent): Anchor | undefined;
export function giveFocusBack(control: HTMLElement | null, menus: readonly (HTMLElement | null)[]): void;
export function writeClipboard(text: string): Promise<boolean>;

export const motion: { readonly liveMs: number };
export const texChatType: { readonly status: number };
export function useReducedMotion(): boolean;
