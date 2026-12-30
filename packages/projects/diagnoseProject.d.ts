export interface ProjectDiagnosis {
  state: string; reason: string; next: string; owner: string; step: string; stepId: string; due: string;
  percent: number | null; total: number | null; remaining: number | null;
}
export function diagnoseProject(properties: Readonly<Record<string, unknown>>, text: string | null): ProjectDiagnosis;
