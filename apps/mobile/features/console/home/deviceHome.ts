import { FRONT_NOTES } from "../../../../mcp/src/lists/grammar.js";
import { isPastMeeting, namedAsMeeting } from "../../meetings/pastMeetings";
import type { CacheScope } from "../../offline/keys";
import { notesAsked, readFacts, type KeptNote } from "../../offline/mirrorNotes";
import type { MirrorStore } from "../../offline/mirrorStoreCore";
import { during } from "../../observability/timing/stalls";
import { allTagsOf } from "../files/folderPage/taskProps";
import { archiveFolderNow } from "../files/jobIcons/jobFoldersNow";
import { FOLDER_PREVIEW_NOTES } from "../files/holdLayout";
import { isMarkdown } from "../files/paths";
import { noteTitle, type HomeNote } from "./homeModel";

/**
 * The notes a phone's pages draw, asked of its database by what is on them:
 * the ones a pin, a recent open or the feed names, the newest, and those in the
 * folders on screen. Home read every note in the workspace to draw twenty.
 */
export interface HomeAsk {
  paths: readonly string[];
  folders: readonly string[];
  /** Every note with a tag too, for search and the tag sheets while one is open. */
  tagged?: boolean;
  /** A folder held for its preview: its newest notes. */
  held?: string;
}

/** More than the page draws (`NEWEST_COUNT`): plumbing is left out after. */
const NEWEST = 400;

export interface DeviceHome {
  notes: HomeNote[];
  /** Notes that say `type: meeting`, whatever they are called. */
  meetings: readonly string[];
  /** How many of `paths`, every note there is, are meetings. */
  count: (paths: readonly string[]) => number;
}

/** `undefined` is a copy that cannot be asked this way. `before` hands back the rows that are still right. */
export async function readDeviceHome(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  ask: HomeAsk,
  before: ReadonlyMap<string, Drawn>,
): Promise<(DeviceHome & { drawn: Map<string, Drawn> }) | undefined> {
  const asked = (what: Parameters<typeof notesAsked>[3]) => notesAsked(store, scope, workspaceId, what);
  const answers = await Promise.all([
    asked({ at: ask.paths }),
    asked({ within: ask.folders.map((folder) => ({ folder, deep: 0, fronts: FRONT_NOTES })) }),
    asked({ newest: NEWEST, without: archiveFolderNow() }),
    asked({ typed: "meeting" }),
    ...(ask.tagged === true ? [asked({ tagged: true })] : []),
    ...(ask.held === undefined ? [] : [asked({ newest: FOLDER_PREVIEW_NOTES, folder: ask.held })]),
  ]);
  if (answers.some((answer) => answer === undefined)) return undefined;
  const rows = new Map<string, KeptNote>();
  for (const answer of answers) for (const row of answer!.rows) if (isMarkdown(row.entry.path)) rows.set(row.entry.path, row);
  const { rows: read } = await readFacts(store, scope, workspaceId, [...rows.values()]);
  return during("home", () => {
    const drawn = new Map(read.map((row) => [row.entry.path, homeNoteOf(row, before.get(row.entry.path))]));
    const notes = [...drawn.values()].map((each) => each.row);
    // One read just now was not in the answer yet.
    const typed = new Set(answers[3]!.rows.map((row) => row.entry.path));
    for (const note of notes) if (isPastMeeting(note.path, note.noteType)) typed.add(note.path);
    const meetings = [...typed];
    return { notes, meetings, count: (paths: readonly string[]) => countMeetings(paths, meetings), drawn };
  });
}

/** A row, and what it was made from: the same one is handed out until one of those is different. */
export interface Drawn {
  etag: string;
  updatedAt: number | undefined;
  known: boolean;
  row: HomeNote;
}

function homeNoteOf({ entry, note }: KeptNote, before: Drawn | undefined): Drawn {
  const known = note !== null;
  if (before !== undefined && before.etag === entry.etag && before.updatedAt === entry.updatedAt && before.known === known) return before;
  const row: HomeNote = {
    path: entry.path,
    ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
    title: noteTitle(entry.path, note?.properties.title, note?.heading),
    noteType: note?.properties.type,
    lede: note?.lede ?? null,
    ...(known ? {} : { unread: true as const }),
    tags: note === null ? [] : allTagsOf(note),
  };
  return { etag: entry.etag, updatedAt: entry.updatedAt, known, row };
}

const UNREAD = 64;
/** Between two batches, so a phone that has just downloaded a workspace still answers taps. */
export const UNREAD_REST_MS = 250;

/** Read what notes say of themselves, a few at a time, where nothing has asked about them yet: tags and meetings are found by it. Whether there was any. */
export async function readUnread(store: MirrorStore, scope: CacheScope, workspaceId: string, stopped: () => boolean): Promise<boolean> {
  // By path and never back: one that cannot be read or kept is passed over, not asked for again.
  let after = "";
  for (let any = false; ; ) {
    const found = await notesAsked(store, scope, workspaceId, { unread: UNREAD, after });
    if (stopped() || found === undefined || found.rows.length === 0) return any;
    const { rows: read, kept } = await readFacts(store, scope, workspaceId, found.rows);
    // No room to keep what is read: it would be read again for nothing.
    if (!kept) return false;
    any ||= read.some((row) => row.note !== null);
    after = found.rows[found.rows.length - 1]!.entry.path;
    await new Promise((resolve) => setTimeout(resolve, UNREAD_REST_MS));
    if (stopped()) return any;
  }
}

const MAYBE_MEETINGS = /meeting|^(\d+-)?inbox(\/|$)/i;

/** How many notes are meetings: by what they say, and by where they are kept and what they are called. */
export function countMeetings(paths: readonly string[], typed: readonly string[]): number {
  // By the names the paths have now: a meeting just moved is not counted at both.
  const says = new Set(typed);
  let held = 0;
  let folder = "";
  let maybe = false;
  for (const path of paths) {
    if (says.has(path)) {
      held += 1;
      continue;
    }
    const end = path.lastIndexOf("/");
    if (end === -1) continue;
    // The paths come folder by folder: most are passed over with the folder before them.
    if (end !== folder.length || !path.startsWith(folder)) {
      folder = path.slice(0, end);
      maybe = MAYBE_MEETINGS.test(folder);
    }
    if (maybe && isMarkdown(path) && namedAsMeeting(path)) held += 1;
  }
  return held;
}
