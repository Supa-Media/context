export type { MenuItem } from "@context/sdk/screens";

type Density = "compact" | "medium" | "wide";
export function densityFor(width: number): Density;

/** The Tex row is selected only while its panel is visible. */
export function useFrame(): {
  readonly density: Density;
  readonly state: { readonly asideOpen: boolean; readonly asideFolded: boolean };
};
export function useAsideChoice(): readonly [string, ...unknown[]];
export function useOpenPanelApp(): (tab: "tex" | "computers") => void;
export function useFillSide(): void;
export function useFocusBack(open: string | null, openers: Readonly<Record<string, readonly string[]>>): void;

export function useOptionalGlobalSearchParams(): Record<string, string | string[] | undefined>;
