export const BULLET: RegExp;
export const TRAILING: RegExp;
export interface AboutItem {
  bullet: string;
  text: string;
  marker: string;
  source: string;
  at: number | undefined;
}
export function isAboutNotePath(path: unknown): boolean;
export function markerOf(content: string): { source: string; at: number | undefined } | null;
export function bodyStart(lines: string[]): number;
export function itemOf(raw: string): AboutItem | null;
export function stampAboutLines<T>(content: T, storedBody: string | null | undefined, now: number): T;
