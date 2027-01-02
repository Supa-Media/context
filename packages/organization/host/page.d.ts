import type { ReactNode } from "react";
import type { TextStyle } from "react-native";
import type { FolderAppItems } from "@context/sdk/folder";
import type { Colors } from "@context/sdk/screens";

export { comparePriority, priorityWord, stopsRead } from "@context/sdk/folder";
export { ChartColumn, ChartRow, ChartSub } from "@context/sdk/folder/parts";

export const appItems: Pick<FolderAppItems, "openWork">;
export function AppChecks(props: Pick<Parameters<FolderAppItems["Checks"]>[0], "source" | "folder" | "inherited" | "holder">): ReactNode;

export function areaTitle(name: string): string;
export function useFolds(place: { workspaceId: string; folder: string; view: "org" } | undefined): readonly [ReadonlySet<string>, (id: string) => void];

export const KEY_WIDTH: number;
export function Row(props: { label: string; children: ReactNode }): ReactNode;
export function makeInlineStyles(colors: Colors): { input: TextStyle; inputFocused: TextStyle };
export function InlineField(props: {
  value: string;
  label: string;
  placeholder: string;
  editable: boolean;
  onCommit: (value: string) => void;
  style: TextStyle;
  keyboard?: "phone-pad" | "email-address";
  multiline?: boolean;
  testID: string;
}): ReactNode;
