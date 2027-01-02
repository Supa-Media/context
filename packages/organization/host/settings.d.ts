/** Organization settings load separately from the chart. */
import type { ReactNode } from "react";

export const ButtonGroupContext: {
  Provider(props: { value: { size: "lg"; fill: false } | null; children: ReactNode }): ReactNode;
};
export function ChoiceGroup<Value extends string>(props: {
  label: string;
  options: readonly { value: Value; label: string; detail?: string }[];
  value: Value | null;
  onChange: (value: Value) => void;
  disabled?: boolean;
}): ReactNode;
export function toFileError(issue: unknown): { code: string; message: string };
export function noteLinkPath(slug: string, path: string): string;
