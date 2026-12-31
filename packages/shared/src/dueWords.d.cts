/** Where a due time that names no zone is read. */
export const WORKSPACE_ZONE: string;
/** The instant a due time as people write it names, or null when it names no date. */
export function parseDue(words: unknown, zone?: string): number | null;
