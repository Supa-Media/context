export const PRIORITIES: readonly ["P0", "P1", "P2", "P3", "P4"];
export const DEFAULT_STATUS: "in progress";
export interface ProjectFields {
  slug: string;
  title: string;
  priority: typeof PRIORITIES[number];
  builder: string;
  owner: string;
  area: string;
  status: string;
  goal: string;
}

export function readOpenProject(args: unknown, frontNotes?: readonly string[]): { fields: ProjectFields } | { error: string };
export function frontMatterValue(value: string): string;
export function projectAboutNote(fields: ProjectFields & { held?: boolean }): string;
export function projectPaths(slug: string, frontNotes?: readonly string[]): {
  folder: string;
  path: string;
  candidates: string[];
};
export function createSchema(): {
  type: "object";
  description: string;
  properties: Record<keyof ProjectFields, { type: "string"; description: string; enum?: string[] }>;
  required: (keyof ProjectFields)[];
  additionalProperties: false;
};
