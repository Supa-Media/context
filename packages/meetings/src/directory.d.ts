export interface PastMeeting {
  /** The workspace the note is in, and its `@slug` for the note's address. */
  readonly workspaceId: string;
  readonly slug: string;
  readonly path: string;
  /** The meeting it is the note of, where the note says. */
  readonly meetingId?: string;
  readonly title: string;
  /** ISO time or `YYYY-MM-DD`; what the list is sorted on. Empty when undated. */
  readonly when: string;
  /** "59m", "1h 10m", or null when the note does not say. */
  readonly duration: string | null;
  readonly durationMs?: string;
  /** The folder it is filed in, named the way the tree names it: last segment, no sort number. */
  readonly folder: string;
  /** Who the note says was there. */
  readonly people: readonly string[];
  /** Its to-dos, where the server counted them. */
  readonly tasks: { readonly open: number; readonly done: number } | null;
}

type Value = string | readonly string[];
type IndexedNote = {
  path: string;
  properties: Readonly<Record<string, Value>>;
  lede?: string | null;
  heading?: string | null;
  tasks?: { open: number; done: number };
};
export function folderLabel(path: string): string;
export function namedAsMeeting(path: string): boolean;
export function isPastMeeting(path: string, noteType: Value | undefined): boolean;
export function meetingsFromNotes<T extends IndexedNote>(notes: readonly T[], workspace: { id: string; slug: string }): PastMeeting[];
export function newestMeetings(meetings: readonly PastMeeting[], now: number, limit: number): PastMeeting[];
export function queryMeetingPage<T>(client: {
  table(folder: string): { query(input: {
    where: {type: string}; sort: {started: "desc"}; select: string[]; limit: number; cursor?: string;
  }): Promise<T> };
}, folder: string, cursor?: string): Promise<T>;
