export type AppPermission = "notes.read" | "notes.write";

type IndexBase = Readonly<{ id: string; version: number; fields: readonly string[] }>;
export type WorkspaceIndex = IndexBase & Readonly<{
  scope: "workspace";
  where: Readonly<
    | { field: "id"; op: "workspaceId" }
    | { field: string; op: "present" }
    | { field: string; op: "equals"; value: string }
  >;
  orderBy: Readonly<{ field: "path" | "updatedAt"; direction: "asc" | "desc" }>;
  include: readonly "lifecycle"[];
}>;

export type SheetColumn = Readonly<{
  /** Lower case, underscores for spaces: `estimate min` in a file is `estimate_min` here. */
  name: string;
  type: "text" | "number" | "usd" | "date" | "person" | "select" | "multiselect" | "checkbox" | "link";
  required?: true;
  /** The only values it takes, lower case. */
  values?: readonly string[];
  /** Each value may carry its reason: `skipped (not needed)`. */
  reasons?: true;
  /**
   * The part of a cell the row index keeps, for one that holds more than it should: the number after a word, of four
   * digits at most, or the text before the last of some marks, where that opens the `[note]` that ends the cell. The file keeps all of it.
   */
  keeps?: Readonly<{ numberAfter: string }> | Readonly<{ before: readonly string[] }>;
  /** A file may lose it, as it moves between shapes the app reads. Never with `required`. */
  removable?: true;
  /** Found fast. At most four a sheet. */
  lookup?: true;
}>;
/** A CSV file the app uses. `key` names the column that is a row's ID. Read with `sheets.js`. */
export type AppSheet = Readonly<{ id: string; version: number; file: string; key: string; columns: readonly SheetColumn[] }>;

/** `from: null` adds the index. `to: null` retires it. */
export type IndexChange = Readonly<{ id: string; from: number | null; to: number | null }>;
/** One consecutive schema step. It names views to bind, index changes, or both. */
export type AppMigration = Readonly<{ from: number; to: number }> & (
  | Readonly<{ bind: readonly string[]; indexes?: readonly IndexChange[] }>
  | Readonly<{ bind?: never; indexes: readonly IndexChange[] }>
);

/** An action connected assistants call as a tool. */
export type AppTool = Readonly<{
  id: string;
  mcp: Readonly<{ tool: string; family?: "fetch" | "write" | "manage"; carrier?: "write_note"; tier?: "private" }>;
  permission: AppPermission;
  /** Still offered while the app is switched off. Leave it out: only a step other work waits on needs it. */
  whenOff?: true;
  agent?: never;
}>;
/** A read only the app's screens ask for, through `readApp`. `agent` is the tool call that gives an agent the same answer. */
export type AppRead = Readonly<{
  id: string;
  agent: Readonly<{ tool: string; args: Readonly<Record<string, string>> }>;
  permission: "notes.read";
  mcp?: never;
  whenOff?: never;
}>;

/** An action's button that other apps may show. `id` is its public name, starting with the app's own ID. `was` lists the names it had. */
export type OfferedAction = Readonly<{ id: string; permission: AppPermission; was?: readonly string[] }>;
/** The columns other apps may count on in the folder this app draws. `folder` is its job, never its name. `filter` names the text columns a list may find its rows by. */
export type OfferedFolder = Readonly<{ folder: string; columns: Readonly<Record<string, "text" | "list">>; filter?: readonly string[] }>;
/** The columns other apps may count on in the notes a workspace index of this app holds, wherever they are. `title` is any note's: its property, or else its heading. */
export type OfferedIndex = Readonly<{ index: string; columns: Readonly<Record<string, "text" | "list">>; filter: readonly string[] }>;
/** What an app may show from others, when it is there: an action or an index by its public name, a folder by its job. Nothing here makes another app required. */
export type AppUse = Readonly<{ id: string }> | Readonly<{ folder: string }> | Readonly<{ index: string }>;
/** A signal about one note. Its data names refer to other notes by ID. */
export type AppSignal = Readonly<{ id: string; about: "note"; data: Readonly<Record<string, "note">>; was?: readonly string[] }>;

export type AppManifest<View extends string = string> = Readonly<{
  id: string;
  name: string;
  version: string;
  schemaVersion: number;
  ui?: Readonly<{
    description: string;
    offMeans: string;
    /** Off until a workspace's owner turns it on. Left out, the app starts on. */
    startsOff?: true;
    tools?: Readonly<{ description: string; offMeans: string }>;
    surfaces: readonly Readonly<{ id: string; view: View; role?: string }>[];
  }>;
  migrations?: readonly AppMigration[];
  permissions: readonly AppPermission[];
  indexes: readonly (WorkspaceIndex | (IndexBase & { readonly scope?: never }))[];
  sheets?: readonly AppSheet[];
  hooks?: readonly ("checkSave" | "prepareSave" | "sheetSaved" | "appSaved" | "toolSaved" | "noteCopied")[];
  actions: readonly (AppTool | AppRead)[];
  views: readonly Readonly<{ id: View; index?: string }>[];
  /** What other apps may show of this one. A promise: see `offered.json`. */
  offers?: readonly (OfferedAction | OfferedFolder | OfferedIndex)[];
  uses?: readonly AppUse[];
  emits?: readonly AppSignal[];
  /** Signals sent by other apps, by current or former name. */
  listens?: readonly Readonly<{ id: string }>[];
}>;

/** Validate and snapshot an app's declarations. Only the host can grant access. */
export function defineApp<View extends string>(input: AppManifest<View>): AppManifest<View>;

/** Return the cost label and field selection for a declared, indexed view. */
export function noteViewQuery<View extends string>(app: AppManifest<View>, id: NoInfer<View>): Readonly<{
  app: string;
  select: readonly string[];
}>;
