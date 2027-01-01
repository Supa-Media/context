/**
 * The host's half of comments and folder lists in the iOS editor; the guest's
 * is `../guestExtras.ts`, which carries the argument for both.
 *
 * Two pieces of desired state — who is commenting, and whether lists can be
 * read here — resent on every `ready` like the rest, and one request/reply
 * pair per list. Every request is answered on every branch, the absent
 * capability included, for the reason `onSubmitForm` gives in `bridge.ts`: a
 * request nobody answers is a list that says "Loading…" forever.
 */

import { errorWords } from "../../browser/errorWords";
import { isSheetPath } from "../../../../../../mcp/src/sheets/csv.js";
import type { PresenceMember } from "../../../presence/protocol";
import type { BotFaceMap } from "../../../faces/botIdentity";
import { PROTOCOL_VERSION, type ToGuest, type ToHost, type WireListSource } from "../protocol";

export interface ExtrasSink {
  /** The notes under `folder` (and its subfolders), as the web editor's lists read them. */
  onLoadList?: (folder: string, subfolders: boolean) => Promise<WireListSource | null>;
  /** Change one property of one listed note: `null` once written, or why not. */
  onSetListProperty?: (path: string, key: string, value: string | null, seen: string | null, projectId: string | undefined, displayedEtag: string, noteId: string) => Promise<string | null>;
  /** One embedded CSV's text, as a folder page reads a note's body; `null` when this viewer has no such file. */
  onReadSheet?: (path: string) => Promise<{ text: string; encrypted: boolean } | null>;
  /** A thread asked for with `setThread` is open, its line `top` pixels below the editor's top edge. */
  onThreadAt?: (top: number) => void;
  /** This person's own selection moved, for the note's room. */
  onSelection?: (anchor: number, head: number, carried: boolean) => void;
}

export interface HostExtras {
  /** Who signs comments, and whether they may delete anybody's (a workspace owner) rather than only their own. */
  setCommenter: (author: string | null, moderator?: boolean) => void;
  /** The workspace's bots, with their logos, for the comment cards (`bots` message). */
  setBots: (faces: BotFaceMap) => void;
  /** The editor's new controls (`../../noteUx.ts`), on or off. */
  setNoteUx: (on: boolean) => void;
  /** Open this comment thread once the note holds it; `null` drops one still waiting (`useWantedThread.ts`). */
  setThread: (thread: string | null) => void;
  /** Everybody else's carets, drawn in the note. */
  setCarets: (members: PresenceMember[]) => void;
  /** What a screen reader calls the text box. */
  setNoteName: (name: string) => void;
  /** How long the open meeting ran, or `null` where the note is not one (`meeting` message). */
  setMeetingLength: (length: string | null) => void;
  /** `readable`: an embedded CSV can be read here (`sheet-load`). */
  setLists: (available: boolean, editable: boolean, readable?: boolean) => void;
  listsChanged: () => void;
  /** Everything the guest should hold, for a `ready`. */
  resend: (send: (message: ToGuest) => void) => void;
  /** Take a message about lists. False when it was not one. */
  receive: (message: ToHost, reply: (message: ToGuest) => void) => boolean;
}

/**
 * A `ListSource` as JSON: plain arrays and only the fields a row draws. The
 * source's notes can carry more than that, and nothing crosses the bridge
 * that the guest has no use for.
 */
export function wireListSource(source: {
  readonly notes: ReadonlyArray<{
    readonly path: string;
    readonly rawEtag?: string;
    readonly noteId?: string;
    readonly updatedAt?: number;
    readonly properties: Readonly<Record<string, string | readonly string[]>>;
    readonly heading?: string | null;
    readonly lede?: string | null;
  }>;
  readonly complete: boolean;
}): WireListSource {
  return {
    complete: source.complete,
    notes: source.notes.map((note) => ({
      path: note.path,
      ...(note.noteId && { noteId: note.noteId }),
      ...(note.rawEtag && { rawEtag: note.rawEtag }),
      properties: Object.fromEntries(
        Object.entries(note.properties).map(([key, value]) => [key, typeof value === "string" ? value : [...value]]),
      ),
      ...(note.updatedAt === undefined ? {} : { updatedAt: note.updatedAt }),
      ...(note.heading === undefined ? {} : { heading: note.heading }),
      ...(note.lede === undefined ? {} : { lede: note.lede }),
    })),
  };
}

export function hostExtras(post: (message: ToGuest) => void, sink: ExtrasSink): HostExtras {
  let author: string | null = null;
  let moderator = false;
  let lists = { available: false, editable: false, readable: false };
  /*
    The notes a list has been handed. A `list-set` may only name one of these:
    the web view is the least trusted thing in the app, and a write whose path
    it could choose freely would let it pick which file a write touches — the
    rule `form-submit` follows by carrying no path at all. This is a bound,
    not a wall: `list-load` names its own folder, so the set is at most what
    the person could open and edit by hand. It is emptied when the web view
    starts over (`ready`) and when lists stop being available, so a path
    handed to one page of the editor is not still writable from the next.
  */
  const listed = new Map<string, { noteId?: string; rawEtag?: string }>();
  let bots: BotFaceMap = {};
  let noteUx = false;
  let noteName = "";
  let meeting: string | null = null;
  let thread: string | null = null;
  let carets: PresenceMember[] = [];
  const botsMessage = (): ToGuest => ({ v: PROTOCOL_VERSION, type: "bots", faces: bots });
  const commenter = (): ToGuest => ({ v: PROTOCOL_VERSION, type: "commenter", author, moderator });
  const listing = (): ToGuest => ({ v: PROTOCOL_VERSION, type: "lists", ...lists });

  return {
    setCommenter: (next, owner = false) => {
      if (next === author && owner === moderator) return;
      author = next;
      moderator = owner;
      post(commenter());
    },
    setBots: (faces) => {
      bots = faces;
      post(botsMessage());
    },
    setNoteUx: (on) => {
      if (on === noteUx) return;
      noteUx = on;
      post({ v: PROTOCOL_VERSION, type: "note-ux", on });
    },
    setThread: (next) => {
      thread = next;
      post({ v: PROTOCOL_VERSION, type: "thread", thread });
    },
    setCarets: (members) => {
      // What Tex is writing for somebody comes with their row, a piece at a time, and is not a caret.
      const next = members.map(({ tex: _tex, ...caret }) => caret);
      if (JSON.stringify(next) === JSON.stringify(carets)) return;
      carets = next;
      post({ v: PROTOCOL_VERSION, type: "carets", members: next });
    },
    setNoteName: (name) => {
      if (name === noteName) return;
      noteName = name;
      post({ v: PROTOCOL_VERSION, type: "note-name", name });
    },
    setMeetingLength: (length) => {
      if (length === meeting) return;
      meeting = length;
      post({ v: PROTOCOL_VERSION, type: "meeting", length });
    },
    setLists: (available, editable, readable = false) => {
      const next = { available, editable: available && editable, readable: available && readable };
      if (next.available === lists.available && next.editable === lists.editable && next.readable === lists.readable) return;
      if (!next.editable) listed.clear();
      lists = next;
      post(listing());
    },
    listsChanged: () => {
      if (lists.available) post({ v: PROTOCOL_VERSION, type: "lists-changed" });
    },
    resend: (send) => {
      // A `ready` is a fresh page: whatever lists it draws, it loads again.
      listed.clear();
      send(commenter());
      send(botsMessage());
      send(listing());
      if (noteUx) send({ v: PROTOCOL_VERSION, type: "note-ux", on: true });
      if (noteName !== "") send({ v: PROTOCOL_VERSION, type: "note-name", name: noteName });
      if (meeting !== null) send({ v: PROTOCOL_VERSION, type: "meeting", length: meeting });
      if (thread !== null) send({ v: PROTOCOL_VERSION, type: "thread", thread });
      if (carets.length > 0) send({ v: PROTOCOL_VERSION, type: "carets", members: carets });
    },
    receive: (message, reply) => {
      switch (message.type) {
        case "thread-at":
          // Open now, so a page that starts over doesn't open it again.
          thread = null;
          if (typeof message.top === "number" && Number.isFinite(message.top)) sink.onThreadAt?.(message.top);
          return true;
        case "selection":
          if (Number.isSafeInteger(message.anchor) && Number.isSafeInteger(message.head)) sink.onSelection?.(message.anchor, message.head, message.carried === true);
          return true;
        case "list-load": {
          const { token } = message;
          const answer = (source: WireListSource | null) => {
            for (const { path, noteId, rawEtag } of source?.notes ?? []) listed.set(path, { noteId, rawEtag });
            reply({ v: PROTOCOL_VERSION, type: "list-loaded", token, source });
          };
          const load = lists.available ? sink.onLoadList : undefined;
          if (load === undefined || typeof message.folder !== "string") {
            answer(null);
            return true;
          }
          load(message.folder, message.subfolders === true).then(answer, () => answer(null));
          return true;
        }
        case "sheet-load": {
          /*
            Only a `.csv` path, read through the list source, which holds only
            what this viewer's clearance may see: the web view can ask for no
            more than the person could open in the sheet view by hand.
          */
          const { token } = message;
          const answer = (file: { text: string; encrypted: boolean } | null) =>
            reply({ v: PROTOCOL_VERSION, type: "sheet-loaded", token, text: file?.text ?? null, encrypted: file?.encrypted === true });
          const read = lists.readable ? sink.onReadSheet : undefined;
          if (read === undefined || typeof message.path !== "string" || !isSheetPath(message.path)) {
            answer(null);
            return true;
          }
          read(message.path).then(answer, () => answer(null));
          return true;
        }
        case "list-set": {
          const { token } = message;
          const answer = (error: string | null) => reply({ v: PROTOCOL_VERSION, type: "list-set-result", token, error });
          const set = lists.editable ? sink.onSetListProperty : undefined;
          const valid =
            typeof message.path === "string" &&
            listed.has(message.path) &&
            typeof message.key === "string" &&
            (message.noteId === undefined || typeof message.noteId === "string") &&
            (message.displayedEtag === undefined || typeof message.displayedEtag === "string") &&
            (message.projectId === undefined || typeof message.projectId === "string") &&
            (message.seen === undefined || message.seen === null || typeof message.seen === "string") &&
            (message.value === null || typeof message.value === "string");
          if (set === undefined || !valid) {
            answer("This list can’t be changed here.");
            return true;
          }
          const { path, key, value, seen, noteId, displayedEtag } = message;
          const row = listed.get(path);
          // An older guest may only know a path. Never let an incomplete
          // menu edit reach the legacy folder writer.
          if (seen === undefined || !noteId || !displayedEtag || row?.noteId !== noteId || row.rawEtag !== displayedEtag) {
            answer("The note changed. Refresh the list and try again.");
            return true;
          }
          const result = set(path, key, value, seen, message.projectId, displayedEtag, noteId);
          result.then(answer, (error: unknown) =>
            answer(errorWords(error, "That change wasn’t saved.")),
          );
          return true;
        }
        default:
          return false;
      }
    },
  };
}
