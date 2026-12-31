export function sameNote(expected: unknown, actual: unknown): boolean;
export function noteWriteTarget<T>(store: T, path: string, noteId?: string): Promise<T | null>;
export function replaceSelectedNote(
  store: unknown, path: string, input: { expectedEtag: string; text: string; memberEdit?: { userId: string } }
): Promise<{ documentId: string; update: string; text: string; etag: string }>;
