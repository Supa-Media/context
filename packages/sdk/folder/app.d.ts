/**
 * What an app adds to a folder it has a job in. The host draws the page and calls these; it never imports the app. The
 * host makes the page's writes, except that a row's panel is lent the reader's own way to save a sheet (`SheetHost`).
 * Three parts, because a host loads them at different times: what a read needs (`FolderAppReads`), what other pages say
 * of the app's items (`FolderAppItems`), and the folder page's views (`FolderAppViews`).
 *
 * With the app removed or switched off, the folder is its ordinary files.
 */
import type { ReactNode } from "react";
import type { NotePage, NoteQueryInput, NoteRow } from "../data.js";
import type {
  Face, FileEntry, FolderGroup, FolderItem, FolderListSource, ListNote, OwnerWords, Properties, StatusBand,
} from "./index.js";
import type { StatusTone } from "../screens/index.js";

/* ------------------------------ what the host may lend ------------------------------ */

/** A position on the workspace's org chart. */
export interface ChartPosition {
  readonly id: string;
  readonly title?: string;
  readonly parent?: string | null;
  readonly actor: string | null;
  readonly kind: string;
  readonly areas: readonly string[];
}
/** The org chart, and the folder its positions' areas are under. */
export interface LeadChart {
  readonly positions: readonly ChartPosition[];
  readonly root: string;
}

export interface Holder {
  readonly id: string;
  readonly name: string;
  readonly kind: "human" | "bot";
}
/** Who holds a position, and their face. Without it, positions are told by their titles alone. */
export interface PeopleCapability {
  holderOf(position: ChartPosition): Holder | null;
  /** Whether a word is somebody's name, so it keeps its capital. */
  isName(word: string): boolean;
  Face(props: { holder: Holder | null; size: number }): ReactNode;
}

/** What somebody is working on now, by the name a note gives them. */
export type ReadWork = (who: string) => Promise<
  { readonly items: readonly { readonly task: string | null; readonly state: string; readonly lastProgressAt: number; readonly endedAt: number | null }[] } | { readonly error: string } | null
>;

/** A name in a sheet that reaches no inbox, and the step it is on. */
export interface NoInbox {
  readonly step: string;
  readonly name: string;
}
/** Reads and writes a row's sheet as the reader, who can already open and change it. The path is the app's to name: nothing here holds it to the row. */
export interface SheetHost {
  readonly io: {
    read(path: string): Promise<{ text: string; etag: string }>;
    /** With no `expectedEtag`, a new file; else a change to the one read. */
    write(path: string, text: string, expectedEtag?: string): Promise<unknown>;
  };
  /** The reader's names and handles; empty for one who may change nothing. */
  readonly me: readonly string[];
  readonly noInbox?: (path: string) => Promise<readonly NoInbox[] | null>;
}

/** The page's one write of a field, said with an Undo; null for a reader who may not write. */
export type WriteField = ((item: FolderItem, key: string, value: string | null) => void) | null;

/* ------------------------------ what the app answers ------------------------------ */

/** What the app reads for a page, kept by the app and handed back to its views. */
export interface AppPage {
  /** The app's notes from outside the folder, and whether they have been read. */
  readonly listed: readonly ListNote[];
  readonly listedKnown: boolean;
  /** Whether the page is drawn by places (`Places`) in place of the List; true while they are still being asked for, and false once `placesKnown` says there are none. */
  readonly byPlace: boolean;
  readonly placesKnown: boolean;
  /** Where the org chart says the Areas folder is; absent without one. */
  readonly areasRoot?: string;
}

/** Where a page drawn by places is. */
export interface AppPlaces {
  /** The place looked at; absent on the page of all of them. */
  readonly here?: { readonly id: string; readonly label: string; readonly held: string | null };
  /** The front notes of every row in it. */
  readonly targets?: ReadonlySet<string>;
}

/** What the app read of a card's sheet, for its own `CardSteps` and `keeps`. */
export type AppCard = object;

/** Another person's open work, as the org chart lists it. */
export interface OpenWork {
  readonly path: string;
  readonly name: string;
  readonly priority: 0 | 1 | 2 | 3 | 4 | null;
  readonly started: boolean;
  readonly state: { readonly tone: StatusTone; readonly words: string };
  /** Whose it is, as its note names them, the first the chart knows. */
  readonly whose: readonly string[];
}

/** Loaded with the host's own reads, so it holds no screen. */
export interface FolderAppReads {
  /** The folder's rows in one query. */
  readDirectory(query: (input: NoteQueryInput) => Promise<NotePage>, folder: string): Promise<readonly NoteRow[]>;
  readonly index: {
    /** The save a folder's listing named for each sheet the workspace's index holds. */
    named(source: FolderListSource, etags: ReadonlyMap<string, string>): void;
    /** Forget every answer: the reader signed out or left the workspace. */
    forget(): void;
  };
}

/** What a page outside the folder says of the app's items. */
export interface FolderAppItems {
  isItem(properties: Properties): boolean;
  nameOf(item: Pick<FolderItem, "path" | "properties">): string;
  /** The app's open work in `note`, or null where it is none, or nobody's now. */
  openWork(note: ListNote): OpenWork | null;
  /** The next action on one item, one holder's, or a whole folder's. */
  Checks(props: {
    source: FolderListSource;
    folder: string;
    project?: string;
    holder?: string;
    /** Items that are the holder's by their position, where none is named. */
    inherited?: ReadonlySet<string>;
    targets?: ReadonlySet<string>;
  }): ReactNode;
}

/** The folder's page: its rows, the views beside the host's Board, and the app's part of a row's side panel. */
export interface FolderAppViews<Page extends AppPage = AppPage, Places extends AppPlaces = AppPlaces> {
  readonly page: {
    /** Reads what the page needs beyond its folder: the app's notes elsewhere, its data sheets and the org chart. `on` for the app's own folder; nothing is read here without it. */
    usePage(input: {
      readonly on: boolean;
      readonly source: FolderListSource | undefined;
      readonly workspaceId: string | null;
      readonly folder: string;
      readonly dataFolder: string;
      readonly chart: (() => Promise<LeadChart>) | undefined;
    }): Page;
    /** The folder's notes with those the directory query leaves out. */
    notes(folder: string, notes: readonly ListNote[], page: Page): readonly ListNote[];
    /** The rows of the app's own folder. */
    rows(input: { readonly folder: string; readonly items: readonly FolderItem[]; readonly backlog: string | null; readonly page: Page }): readonly FolderItem[];
    /** Each row with its status as its sheet says it. `held` are the rows on hold; `known` false while a sheet is still on its way. */
    useRows(items: readonly FolderItem[], source: FolderListSource | undefined): { readonly items: readonly FolderItem[]; readonly known: boolean; readonly held: ReadonlySet<string> };
    usePlaces(input: {
      readonly page: Page;
      /** The picked view's id; the app draws its own first one for any it doesn't know. */
      readonly view: string;
      readonly items: readonly FolderItem[];
      readonly held: ReadonlySet<string>;
      readonly areaTitled: ((path: string) => string | null) | undefined;
      readonly isDone: (status: string) => boolean;
      readonly workspaceId: string | null;
      readonly folder: string;
      /** Lent by the host; the places are named by their titles without it. */
      readonly people?: PeopleCapability;
      readonly onMove: () => void;
    }): Places;
  };

  readonly board: {
    /** The page's words over the Board; the first is where it opens. */
    readonly loops: readonly { readonly loop: string; readonly label: string }[];
    inLoop(loop: string, item: Pick<FolderItem, "properties">, me: readonly string[], done: boolean): boolean;
    /** Which cards a loop leaves out by their own sheet; absent, none. */
    keeps(loop: string, me: readonly string[]): ((card: AppCard | null) => boolean) | undefined;
    /** One lane per owner. */
    lanes(items: readonly FolderItem[], labelOf: (owner: string) => string, isDone: (status: string) => boolean): readonly StatusBand[];
    /** What letting go of a card on a column does. */
    dropFor(by: "status" | "owner", items: readonly FolderItem[], run: { readonly write: WriteField; readonly say: ((message: string) => void) | null }): (
      path: string, column: string, spot: { readonly before: string | null; readonly onHeader: boolean; readonly groupEmpty: boolean },
    ) => void;
    /** What a new item is called before it is named. */
    readonly newName: string;
    useCard(source: FolderListSource | undefined, path: string, kind: "folder" | "note"): AppCard | null;
    CardSteps(props: { card: AppCard | null }): ReactNode;
  };

  /** Widths the page lays its panel out beside: the List's, the panel's, and the page's under which a row opens in place of the List. */
  readonly widths: { readonly list: number; readonly panel: number; readonly narrow: number };

  List(props: {
    page: Page;
    workspaceId: string | null;
    folder: string;
    items: readonly FolderItem[];
    /** The listing's own rows, by path. */
    rows: readonly FileEntry[];
    source: FolderListSource | undefined;
    now: number;
    owners: OwnerWords;
    faceOf: (owner: string) => Face;
    write: WriteField;
    onOpen: (item: FolderItem) => void;
    pageWidth: number;
    statusWords: readonly string[];
    doneWords: readonly string[];
    openPath: string | null;
    say: (message: string) => void;
    /** The folder's own front matter. */
    settings: Properties | undefined;
  }): ReactNode;

  Places(props: {
    places: Places;
    compact: boolean;
    openPath: string | null;
    onOpen: (item: FolderItem) => void;
    faceOf: (name: string | undefined) => Face;
    work?: ReadWork;
  }): ReactNode;
  PlacesHead(props: { places: Places; title: string; compact: boolean }): ReactNode;

  readonly panel: {
    Health(props: { item: FolderItem; now: number; done: boolean; source: FolderListSource | undefined }): ReactNode;
    Steps(props: {
      host: SheetHost | undefined;
      source: FolderListSource | undefined;
      item: Pick<FolderItem, "path" | "kind" | "status">;
      onOpen: (path: string) => void;
      onEdit: (path: string) => void;
      phone: boolean;
    }): ReactNode;
    Links(props: {
      item: FolderItem;
      notes: readonly FolderItem[];
      onOpen: (path: string) => void;
      dataFolder: string;
      settings: Properties | undefined;
      source: FolderListSource | undefined;
    }): ReactNode;
  };
}
