export const MAX_PREVIEW_TITLE: number;
export const MAX_PREVIEW_CHILDREN: number;
export const MAX_PREVIEW_CHILD_NAME: number;
export function titleFromPath(path: string): string | null;
export function normalizePreviewTitle(raw: string): string | null;
export function normalizePreviewChild(raw: string): string | null;
export function boundPreviewChildren(raw: readonly string[]): string[];
/** A folder says its visibility, or a fixture that leaves it out is silently dropped. */
export function previewChildrenFrom(
  entries: ReadonlyArray<{ kind: "file"; name: string; visibility?: string } | { kind: "folder"; name: string; visibility: string }>,
): string[];
