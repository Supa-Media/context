/** Controls, menu placement and marks used by the chart and office. */
import type { ReactNode, RefObject } from "react";
import type { GestureResponderEvent, StyleProp, View, ViewStyle } from "react-native";
import type { Anchor, Button as ScreenButton } from "@context/sdk/screens";

type Action = Pick<Parameters<typeof ScreenButton>[0], "label" | "onPress" | "disabled" | "testID">;
export function Button(props: Action & { variant: "dialog" | "dialogPrimary" }): ReactNode;
export function SolidButton(props: Action & { size: "sm" }): ReactNode;
export function CheckBox(props: { on: boolean }): ReactNode;
type FieldSize = "sm" | "md" | "lg";
export const INPUT_HEIGHT: Readonly<Record<FieldSize, number>>;
export function useFieldSize(size: "md"): FieldSize;

export function FocusReturn(props: Record<never, never>): ReactNode;
export function focusFromKeyboard(): boolean;
export function useKeepsFocus(within: RefObject<View | null>, moved: string): void;
export function anchorFromEvent(event: GestureResponderEvent): Anchor | undefined;
export function measureAnchor(node: View | null, done: (anchor: Anchor) => void): void;
export function useMenuAnchor(): {
  ref: RefObject<View | null>;
  measure(done: (anchor: Anchor) => void): void;
};

export interface ToastSpec {
  id: string;
  message: string;
  tone?: "warn";
  undo?: () => void;
}
export function ToastHost(props: {
  toasts: readonly ToastSpec[];
  onDismiss: (id: string) => void;
  bottomInset: number;
  strip?: boolean;
}): ReactNode;
export function UndoLine(props: {
  message: string;
  tone?: "crit";
  icon?: "bang";
  onUndo?: () => void;
  undoLabel?: string;
  touch?: boolean;
  bare?: boolean;
  whole?: boolean;
  style?: StyleProp<ViewStyle>;
  testID: string;
  undoTestID?: string;
}): ReactNode;

export function leading(fontSize: number, multiple: number): number;
export function tracking(fontSize: number, em: number): number;
export const motion: {
  readonly quickMs: number;
  readonly crossMs: number;
  readonly highlightMs: number;
  readonly ease: string;
  readonly easeBezier: readonly [number, number, number, number];
};
export function useSharedReducedMotion(): boolean;
export function useTurnedOn(on: boolean): boolean;

export function SketchBox(props: {
  look: "pick";
  color: string;
  seed: string;
  arrives: boolean;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}): ReactNode;
export const RING_BOX: number;
export const TICK: string;
export function ringPath(part: number, radius: number, seed: string): string;

type Point = readonly [number, number];
type Random = () => number;
export const SKETCH_MESS: number;
export function seedOf(text: string): number;
export function seededRandom(seed: number): Random;
export function handLine(from: Point, to: Point, random: Random, mess: number): Point[];
export function pathOf(points: readonly Point[]): string;
export function sketchStrokes(look: "tape", width: number, height: number, seed: number): readonly { readonly d: string }[];
