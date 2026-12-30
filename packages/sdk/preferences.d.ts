export type PreferenceStorage = () => {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} | null | undefined;

export interface Preference<T> {
  read(workspace: string, folder: string): T;
  write(workspace: string, folder: string, value: T): void;
  clearMemory(): void;
}

export function definePreference<T>(options: {
  key: string;
  version: number;
  storage: PreferenceStorage;
  fallback: T;
  /** Unversioned records use zero. Return a canonical JSON value. */
  decode(value: unknown, version: number): T;
}): Preference<T>;
