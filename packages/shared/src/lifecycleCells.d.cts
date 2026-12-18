export type LifecycleCellState = "waiting" | "active" | "done" | "skipped" | "blocked" | "parked" | "failed" | "historical";

export function normalizeLifecycleState(cell: string | null | undefined): LifecycleCellState;
export function skippedLifecycleReason(cell: string | null | undefined): string;
export function splitLifecycleApprovers(cell: string | null | undefined, fyiCell?: string | null): {
  approvers: string[];
  fyi: string[];
  selfReview: string[];
};

interface HistoricalStep {
  readonly id: string;
  readonly state: string;
  readonly link?: string;
}

export function isHistoricalBrief(step: HistoricalStep, steps: readonly HistoricalStep[]): boolean;
