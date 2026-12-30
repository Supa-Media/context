export function lifecycleGraph(rows: readonly {
  id: string;
  state: string;
  depends_on?: string | null;
  blocked_by?: string | null;
}[]): { eligible: Set<string>; problem: string };
export const marker: RegExp;
export function reviewEvidence(value: string): string;
export const RUN_COLUMN: string;
export function isLifecyclePath(path: unknown): boolean;
