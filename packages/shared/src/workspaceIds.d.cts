/** Whether a front-matter value is a workspace's own id, `SUPA-12`. */
export function isProjectId(value: unknown): boolean;
/** An id's label in capitals, or null when the value is no id. */
export function projectIdLabel(value: unknown): string | null;
/** The workspace's name as an id's label: `context-lc` is `CONTEXT-LC`. */
export function workspaceIdPrefix(slug: unknown): string;
