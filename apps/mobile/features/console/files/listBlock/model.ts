/**
 * A ```` ```list ```` fence, drawn as the notes it lists.
 *
 * The grammar and the row selection are `apps/mcp/src/lists.js`, imported
 * rather than reimplemented, for the reason `../formBlock.ts` gives about
 * forms: two grammars drift, and the drift shows up as a list that draws here
 * and not on a shared page. See `docs/decisions/folder-lists.md`.
 *
 * ## When the list is drawn rather than shown as source
 *
 * Whenever the caret is not in it — the rule `htmlPreviews` follows, and not
 * the one forms follow. A form is drawn only in read mode because filling it
 * in means putting a caret inside it; a list has nothing to type into, so it
 * can give its source back the moment the caret arrives, like a diagram does.
 *
 * And only where a surface configured a host (`listHost`). Without one there is
 * nowhere to read notes from, and an honest code block beats a list that can
 * only ever say "nothing here".
 */

import { syntaxTree } from "@codemirror/language";
import type { NotePage, NoteQueryInput, OfferQueryInput } from "@context/sdk";
import { Facet, type EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import {
  LIST_FENCE_LANG,
  listLoadsSubfolders,
  parseListBody,
  renderListBlock,
  selectListRows,
} from "../../../../../mcp/src/lists.js";
import { revealSelection } from "../livePreview/engagement";
import { selectionTouches } from "../livePreview/reveal";
import type { OwnerResolve, OwnerSearch, OwnerSuggest } from "../owners";
import type { FolderReadOptions, FolderReadQueue } from "../folderReadQueue";

export { LIST_FENCE_LANG };

/* ------------------------ what the grammar hands back ------------------------ */

export interface ListCondition {
  readonly property: string;
  readonly op: "is" | "is not" | "contains" | "is set" | "is not set";
  readonly value?: string;
}

/** One parsed block. The shape `lists.js` produces, named for TypeScript. */
export interface ListConfig {
  readonly from: string;
  readonly where: readonly ListCondition[];
  readonly sort: { readonly key: string; readonly order: "asc" | "desc" };
  readonly show: readonly string[];
  readonly limit: number;
  readonly subfolders: boolean;
  /** Notes, or projects: folders and notes with a `status`. */
  readonly rows: "notes" | "projects";
  /** The property rows are grouped by, or null. */
  readonly group: string | null;
  readonly as: "list" | "board";
}

/** Whether the list needs every note under its folder, not just those directly in it. */
export function loadsSubfolders(config: ListConfig): boolean {
  return listLoadsSubfolders(config) as boolean;
}

export type PropertyValue = string | readonly string[];

/**
 * A project's lifecycle as the gateway's project index holds it (`packages/projects/object/projectSheets.js`): the
 * sheet that governs it and that sheet's words, without the columns a list never draws. `etag` null: no sheet anywhere.
 */
export interface IndexedLifecycle {
  readonly path: string;
  readonly own: boolean;
  readonly etag: string | null;
  readonly sealed?: boolean;
  readonly text: string | null;
}

/** A note the host can already see, with its frontmatter read. */
export interface ListNote {
  /** Storage version that supplied the properties, before any optimistic cell changes. */
  readonly rawEtag?: string;
  readonly noteId?: string;
  readonly path: string;
  readonly updatedAt?: number;
  readonly lifecycle?: IndexedLifecycle;
  readonly properties: Readonly<Record<string, PropertyValue>>;
  /**
   * The `#tags` written in the note's text, kept apart from `properties` so an
   * edit of `tags:` never copies them into front matter (`lists/inlineTags.js`).
   */
  readonly inlineTags?: readonly string[];
  /** The note's first heading, which names a project with no `title`. */
  readonly heading?: string | null;
  /** The note's first paragraph, which a folder page draws under its title. */
  readonly lede?: string | null;
  /** A meeting's to-dos, counted where its note was read; no other note carries them. */
  readonly tasks?: { readonly open: number; readonly done: number };
  /**
   * The note's whole text, where the read that listed it had it anyway: a
   * front note read by name (`serverFrontNotes`). A folder page draws its
   * words from it without reading the note a second time (`pageCache`).
   */
  readonly text?: string;
}

export interface ListRow {
  readonly path: string;
  readonly title: string;
  readonly values: ReadonlyArray<{ key: string; value: PropertyValue | number | null }>;
  /** The value this row is grouped under; `""` when it has none. Only on a grouped list. */
  readonly group?: string;
  /** On a list of projects: a folder with a front note, or one note. */
  readonly kind?: "folder" | "note";
  readonly folder?: string;
  /** Sub-projects closed out of all of them; null when there are none. */
  readonly progress?: { readonly done: number; readonly total: number } | null;
  readonly children?: readonly ListRow[];
}

export interface ListSelection {
  readonly rows: readonly ListRow[];
  readonly total: number;
  readonly truncated: boolean;
}

export function parseList(body: string): { config: ListConfig | null; error: string | null } {
  const parsed = parseListBody(body) as { config?: ListConfig; error?: string };
  return parsed.config === undefined
    ? { config: null, error: parsed.error ?? "the block could not be read" }
    : { config: parsed.config, error: null };
}

export function renderList(config: ListConfig): string {
  return renderListBlock(config) as string;
}

export function selectRows(
  config: ListConfig,
  notes: readonly ListNote[],
  selfPath: string | null,
): ListSelection {
  return selectListRows(config, notes, { selfPath: selfPath ?? undefined }) as ListSelection;
}

/* ------------------------------- the host -------------------------------- */

/**
 * Where a surface's notes come from, handed down to the editor as one prop.
 * The editor adds the note it has open and where a row goes.
 */
export interface FolderListSource {
  /** Check reachability before loading a remote query module. */
  isOffline?(): boolean;
  /** One permission-filtered SDK page. Never substitute a recursive listing for a failed query. */
  queryNotes?(input: NoteQueryInput, signal?: AbortSignal): Promise<NotePage>;
  /** The notes an app's offered index holds, wherever they are (`@context/sdk/together`). */
  queryOffer?(input: OfferQueryInput): Promise<NotePage>;
  /**
   * Names this source's workspace and clearance (`<scope>:<workspaceId>`), so a
   * folder page's reads can be kept for the tab across a reload
   * (`folderPage/pageCacheTab.ts`). Absent where nothing should be kept.
   */
  readonly tabKey?: string;
  /** The shared folder-read queue for this source (`folderReadQueue.ts`), when scheduling is on. */
  readonly readQueue?: FolderReadQueue;
  /**
   * Bumped whenever this source tells its subscribers the notes changed. A fresh read of the same epoch joins an
   * in-flight read; a newer epoch supersedes it.
   */
  changeEpoch?(): number;
  /**
   * The folder's notes: directly in it, or beneath it with `subfolders`. With `depth` (a folder page), only that many
   * levels and the deeper folders' front notes (`withinDepth`); a source that cannot narrow may answer more.
   */
  load(folder: string, subfolders: boolean, depth?: number, options?: FolderReadOptions): Promise<ListSource | null>;
  /**
   * Only the front notes (`about.md`, `overview.md`, …) of each of `folders`,
   * for a folder page's inherited status lists. Absent where `load` is cheap
   * (a device's copy, a demo), and the page loads each folder above instead.
   */
  loadFront?(folders: readonly string[], options?: FolderReadOptions): Promise<readonly ListNote[]>;
  /**
   * Every `about.md` beneath `folder`, however deep, and no other note: the org chart's areas
   * (`packages/organization/screens/page/useAreaNotes.ts`). Absent where `load` is cheap, and the whole folder is listed instead.
   */
  loadAbouts?(folder: string, options?: FolderReadOptions): Promise<ListSource | null>;
  /**
   * Every note the reader may see whose front matter holds a project id, wherever it sits, with its properties: the
   * Projects List's rows from outside its folder (`folderPage/projects/projectIds.ts`). `null` where the server will
   * not say; absent where there is no server, and the List draws its own folder alone.
   */
  loadProjects?(): Promise<readonly ListNote[] | null>;
  subscribe?(listener: () => void): () => void;
  /**
   * Ask for this folder's notes to be brought up to date on this device now,
   * ahead of the background sync (`offline/mirrorFolder.ts`); `subscribe`
   * hears when they land. Absent where the notes are not a device's copy.
   */
  freshen?(folder: string): void;
  /**
   * Change one frontmatter property of one listed note; `null` clears it.
   * Resolves to `null` once written, or to a sentence saying why not. Absent
   * where the reader may not write, and a list then offers no edits.
   *
   * `create` is for a folder page setting a folder's first property: the note
   * may not exist yet, and is then written new (see `writeNoteProperty`).
   * Pass the displayed properties so that a menu open during a concurrent edit cannot replace it.
   */
  setProperty?(path: string, key: string, value: string | null, options?: { create?: boolean; displayedEtag?: string; noteId?: string }, seen?: ListNote["properties"]): Promise<string | null>;
  /**
   * Several properties of one note in one write, the same road as
   * `setProperty`. A folder's status list is three keys (`folderPage/statuses.ts`).
   */
  setProperties?(
    path: string,
    changes: readonly (readonly [string, string | readonly string[] | null])[],
    options?: { create?: boolean; noteId?: string },
  ): Promise<string | null>;
  /**
   * Replace the first paragraph of one note — what a folder page draws under
   * a project's title (`folderPage/lede.ts`); empty removes it. Same road and
   * answers as `setProperty`, and absent where it is.
   */
  setLede?(path: string, text: string, options?: { create?: boolean }): Promise<string | null>;
  /**
   * Who may own a note: the workspace's people and connected agents matching
   * `query`, asked of the server (`owners.searchOwners`). Absent where nobody
   * may write, and where there is no server to ask.
   */
  searchOwners?: OwnerSearch;
  /**
   * Who a note names as its owner, among those the search offers
   * (`owners.suggestOwner`). Asked only when a search said `suggests`.
   */
  suggestOwner?: OwnerSuggest;
  /**
   * What owner words written before handles now name (`owners.resolveOwners`),
   * so a page can show `@seyi` for `seyi@example.com`. Any member may ask.
   */
  resolveOwners?: OwnerResolve;
  /**
   * One note's whole text, for a folder page's side panel to show: this
   * device's copy at exactly the role's clearance, else the bucket through
   * the server, which applies the same clearance. `encrypted` when the text is
   * an envelope rather than words. Null when neither has it. Absent where the
   * surface has nothing to read, and the panel then shows no body.
   */
  readBody?(path: string, options?: FolderReadOptions): Promise<{ text: string; encrypted: boolean } | null>;
  /**
   * A picture a listed note names (a bot's card names its logo in `avatar:`),
   * as an image `src`. The note is the gate, as for any picture in a note
   * (`readNoteImage`): null when this reader can't see a note naming it.
   */
  readPicture?(notePath: string, leaf: string): Promise<string | null>;
  /** This device's copy of such a picture, drawn while the server is asked (the phone and desktop apps); null in a browser. */
  keptPicture?(leaf: string): Promise<string | null>;
  /** Stores a picture in the workspace and answers with its name, or a sentence saying why not. Absent where the reader may not write. */
  storePicture?(picture: { bytes: ArrayBuffer; contentType: string }): Promise<{ leaf: string } | { error: string }>;
}

/** What the notes for one list came back as. */
export interface ListSource {
  readonly notes: readonly ListNote[];
  /**
   * A level listing's lifecycle sheets (`lifecycle.csv`, kept in the files bucket), every one listed: its words, read
   * by the gateway in the same answer so no row reads its own, or `null` where it could not read it (read as before).
   * Absent where the server did not carry them.
   * `indexed`: the project index tells the reader of it (`loadProjects`), so its file was not opened; `etag` is the save it tells of.
   */
  readonly sheets?: readonly { readonly path: string; readonly text: string | null; readonly indexed?: true; readonly etag?: string }[];
  /**
   * The device holds every note this clearance may see. `false` while a first
   * sync is still arriving, so the list can say it may be missing some rather
   * than showing a short list as if it were the whole folder.
   */
  readonly complete: boolean;
  /**
   * When the device's listing is whole, the notes it lists that have no body
   * here yet — so a page can ask whether *its own* notes are all here, rather
   * than being told "incomplete" for a sibling folder it does not draw.
   * Absent when the listing itself is partial.
   */
  readonly missing?: readonly string[];
}

/**
 * Where a list gets its notes and where a row goes when it is pressed.
 * A mutable ref, like `FormHostRef`, because the widget is built once and the
 * surface's callbacks change under it.
 */
export interface ListHostContext {
  /** The notes under `folder`, or `null` when this surface keeps no copy to read. */
  load(folder: string, subfolders: boolean): Promise<ListSource | null>;
  /** Open one listed note; `background` for a ⌘-click. */
  open(path: string, background: boolean): void;
  /** Called whenever the notes may have changed; returns the unsubscribe. */
  subscribe?(listener: () => void): () => void;
  /** See `FolderListSource.setProperty`. */
  setProperty?: FolderListSource["setProperty"];
  /** See `FolderListSource.searchOwners`. */
  searchOwners?: OwnerSearch;
  /** See `FolderListSource.suggestOwner`. */
  suggestOwner?: OwnerSuggest;
  /**
   * One file's whole text, for a CSV the note embeds (`csvEmbed/`). See
   * `FolderListSource.readBody`. Absent where the surface has nothing to
   * read, and an embed is then left as its text.
   */
  readBody?(path: string, options?: FolderReadOptions): Promise<{ text: string; encrypted: boolean } | null>;
  /** The note holding the block, which is never listed. */
  readonly selfPath: string | null;
}

export interface ListHostRef {
  current: ListHostContext | null;
  /** Incremented when the editor replaces one note with another. */
  generation?: number;
}

export const listHost = Facet.define<ListHostRef, ListHostRef | null>({
  combine: (values) => (values.length > 0 ? values[0] : null),
});

/* ---------------------------- finding the fences ---------------------------- */

/** A fence in the buffer that will be drawn, and what it parsed to. */
export interface ListFence {
  readonly from: number;
  readonly to: number;
  /** The whole fence verbatim; what `eq` compares on. */
  readonly source: string;
  /** Where the body starts, so the caption can put the caret there. */
  readonly bodyFrom: number;
  readonly config: ListConfig | null;
  readonly error: string | null;
}

export function fenceTag(doc: EditorState["doc"], fence: SyntaxNode): string | null {
  const info = fence.getChild("CodeInfo");
  if (info === null) return null;
  const first = doc.sliceString(info.from, info.to).trim().split(/\s+/)[0];
  return first === undefined || first === "" ? null : first.toLowerCase();
}

/**
 * Every `list` fence that should be drawn right now: closed, at the margin,
 * outside the frontmatter, not touched by the selection, and only when a host
 * is configured.
 */
export function listFences(state: EditorState, frontEnd = 0): ListFence[] {
  if (state.facet(listHost)?.current == null) return [];
  const fences: ListFence[] = [];
  const selection = revealSelection(state);
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd) return;
      if (node.name !== "FencedCode") return;
      const fence = node.node;
      if (fenceTag(state.doc, fence) !== LIST_FENCE_LANG) return;
      const open = state.doc.lineAt(fence.from);
      const close = state.doc.lineAt(fence.to);
      if (open.from !== fence.from || close.to !== fence.to) return;
      // An unclosed fence is somebody still typing it: leave it as text.
      if (fence.getChildren("CodeMark").length < 2 || close.number === open.number) return;
      if (selectionTouches({ from: fence.from, to: fence.to }, selection)) return;
      const bodyFrom = Math.min(open.to + 1, close.from);
      const body = bodyFrom >= close.from ? "" : state.doc.sliceString(bodyFrom, close.from - 1);
      const parsed = parseList(body);
      fences.push({
        from: fence.from,
        to: fence.to,
        source: state.doc.sliceString(fence.from, fence.to),
        bodyFrom,
        config: parsed.config,
        error: parsed.error,
      });
      return false;
    },
  });
  return fences;
}
