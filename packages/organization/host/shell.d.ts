import type { ReactNode } from "react";
import type { View } from "react-native";
export type { MenuItem } from "@context/sdk/screens";

export function densityFor(width: number): "compact" | "medium" | "wide";
export function onReturnToApp(refresh: () => void, events: ["visibilitychange"]): () => void;
export function useEscape(close: () => boolean): void;
export function useRightClick(open: (at: { x: number; y: number }) => boolean): { ref?: (node: View | null) => void };

/** Only the presence of phone navigation affects the space under the chart. */
export function usePhoneShell(): object | null;
export function barGapFor(bottom: number): number;
export function FootFade(props: { over: number }): ReactNode;
export function usePhoneWorkPage(shown: boolean, page: {
  back: (() => void) | null;
  news: { position?: () => void; area?: () => void };
}): void;
export function PhoneWorkTop(): ReactNode;
export function PhoneKey(props: { icon: "chevronLeft"; label: string; onPress: () => void; testID: string }): ReactNode;
export function PushedPage(props: { over: ReactNode; onBack: () => void; children: ReactNode }): ReactNode;
