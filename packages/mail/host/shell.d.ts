/** How Mail fills the page and responds to a press, a key or a step back. */
import type { ReactNode } from "react";
import type { IconName } from "@context/sdk/screens";

export type { MenuItem } from "@context/sdk/screens";
export function ShellTitleBand(props: { color: string }): ReactNode;
export function holdDocumentStill(): () => void;
export function pageOnComputer(): boolean;
export function isComposing(event: { key: string }): boolean;
export function liftTap(): void;
export const LONG_PRESS_MS: number;
export function agoLabel(at: string, now?: number): string;
export function AccessoryGlyph(props: { name: "mail"; size: number; color: string }): ReactNode;

export function HeadFade(props: { padded: boolean }): ReactNode;
export function CapsuleKey(props: {
  icon: Extract<IconName, "more" | "info" | "check">;
  label: string;
  expanded?: boolean;
  onPress: () => void;
  testID: string;
}): ReactNode;
export function PhoneCapsule(props: { children: ReactNode }): ReactNode;
export function PhoneSection(props: { children: string }): ReactNode;
export function PhoneRow(props: {
  mark: ReactNode;
  title: string;
  aside?: string;
  sub?: string;
  waits?: boolean;
  strong?: boolean;
  end?: ReactNode;
  endMark?: ReactNode;
  said?: string;
  busy?: boolean;
  label?: string;
  onPress: () => void;
  onIntent?: () => void;
  onLongPress?: () => void;
  delayLongPress?: number;
  testID: string;
}): ReactNode;
export function PushedPage(props: { over: ReactNode; onBack: () => void; children: ReactNode }): ReactNode;
export function barGapFor(bottom: number): number;
export function barRoomFor(bottom: number): number;
export function useHardwareBack(open: boolean, close: () => void): void;
