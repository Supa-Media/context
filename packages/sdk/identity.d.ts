export function sameNote(expected: unknown, actual: unknown): boolean;
export function noteWriteTarget<T>(store: T, path: string, noteId?: string): Promise<T | null>;
