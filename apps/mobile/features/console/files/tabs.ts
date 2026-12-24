/**
 * Open tabs, as data.
 *
 * The console keeps several notes open at once, behind a tab strip. **On a
 * pointer only** — a phone used to draw a count button and a switcher sheet
 * over this same state, and could not open a second tab to put in them: the
 * only verb that does is web-gated in `menu.ts`, on a row menu inside an
 * Explorer that `frame.ts` hides at compact. The count read `1` for the life of
 * the app. That half is now `files/RecentSheet.tsx`, over `history.ts`, and
 * nothing here changed to make it so.
 *
 * No shape of the UI is in this file. There is no React, no React Native and no
 * DOM in it, because the transitions worth being sure about are not visual
 * ones:
 *
 *  - **Closing the active tab.** Which tab you land on afterwards is the
 *    difference between "that was fine" and "where did my place go" — the
 *    neighbour to the right, or the left if there was nothing to the right.
 *  - **A rename landing while a draft is open.** The note the person is typing
 *    into changes path underneath them. Losing the tab, or the draft, at that
 *    moment is the single worst thing this module could do.
 *  - **Reopen ordering.** ⌘⇧T is only useful if what comes back is what you
 *    just lost, in the order you lost it.
 *
 * Every one of those is a sequence of events, not a screenshot, and all three
 * are effectively untestable inside a component. The console's Jest suite runs
 * in plain node with no renderer (see `jest.config.js`), so the rules live out
 * here where a test can drive them one action at a time.
 *
 * **Tabs retire `guardLeaving` in `editor.ts`.** That refusal exists because
 * today the pane holds exactly one note: clicking another one with an unsaved
 * draft would throw the draft away, so it is blocked with a prompt instead.
 * Once a second note opens in a second tab, nothing is thrown away by clicking
 * — the draft stays put in the tab it belongs to — and there is nothing left to
 * guard. That removal belongs to the integration step; `editor.ts` is
 * deliberately untouched here.
 */

import { drawingName } from "@context/drawings";

import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { baseName, parentPath, withoutSortPrefix } from "./paths";
import type { FolderListing } from "./types";

export interface Tab {
  path: string;
  /**
   * A single click opens a *preview* tab, shown in italics, which the next
   * single click REPLACES. Editing it, or double-clicking, pins it.
   */
  preview: boolean;
  dirty: boolean;
}

export interface TabsState {
  tabs: readonly Tab[];
  activePath: string | null;
  /** Most-recently-closed first, capped. Powers ⌘⇧T. */
  closed: readonly string[];
}

export const emptyTabs: TabsState = { tabs: [], activePath: null, closed: [] };

/**
 * How far back ⌘⇧T reaches.
 *
 * A bounded list rather than a full history: this is "undo the close I just
 * did", not a session log, and an unbounded array of paths in state that never
 * shrinks is a leak nobody would ever notice.
 */
export const MAX_REOPENABLE = 10;

export type TabsAction =
  | {
      type: "opened";
      path: string;
      mode: "preview" | "pinned";
      /**
       * Where a *new* tab goes in the strip.
       *
       * `"end"`, the default, appends — which is what walking a folder or
       * reopening with ⌘⇧T wants, because a tab that appears in the middle of
       * a strip you were reading left to right is a tab you have to find.
       *
       * `"afterActive"` puts it immediately right of the tab it came from, and
       * is what **following a link** asks for: the note you are reading and
       * the note it sent you to are one thing, and they belong next to each
       * other however many tabs are open beyond them. Browsers have done this
       * with a followed link for fifteen years.
       *
       * A number is a place in the strip: an Undo puts a deleted note's tab
       * back where it was.
       */
      at?: "end" | "afterActive" | number;
      /**
       * Whether the strip moves to it. Default `true`.
       *
       * `false` is ⌘-click: the tab opens and the person stays where they
       * were. It is the whole of what "open behind" means in a data structure
       * — and it has to be expressible here rather than by re-activating the
       * old tab afterwards, because that second dispatch is a second render in
       * which the strip has already moved.
       */
      activate?: boolean;
    }
  | { type: "pinned"; path: string }
  /** Marks the tab dirty and pins it. */
  | { type: "edited"; path: string }
  | { type: "saved"; path: string }
  | { type: "closed"; path: string }
  | { type: "closedOthers"; path: string }
  /**
   * Close everything to the right of a tab, keeping it and everything left.
   *
   * The close "Close others" cannot express: it takes the tabs on the left too,
   * and those are usually the ones still being worked through. Six tabs opened
   * from a search and one of them worth keeping is the case.
   */
  | { type: "closedToRight"; path: string }
  | { type: "reopened" }
  | { type: "activated"; path: string }
  /** A rename must follow the tab, draft and all. */
  | { type: "renamed"; from: string; to: string }
  /** Deleted, archived, or moved away — the path no longer resolves. */
  | { type: "removed"; path: string; /** `false` when the person goes back to a folder rather than on to the next tab. */ next?: boolean }
  /**
   * A different context is open. Every tab goes, and so does the reopen stack.
   *
   * The stack is the point, and neither of the two obvious loops gets there.
   * `closed` **adds** each path to it. `removed` **scrubs** the one path it is
   * given — see its case below, and the test that pins it — but leaves
   * everything the person had already closed with ⌘W *before* the switch, so
   * ⌘⇧T afterwards puts a note name from the previous context back on screen.
   * Only clearing the whole thing works, which is what this action is for: the
   * strip is about *this* context or it is about nothing.
   *
   * Not drafts — a `Tab` is `{ path, preview, dirty }` and holds no text.
   * `TabsState` never sees a draft; that lives in `useFileBrowser`'s editor,
   * which its own reset effect clears on the same key. Worth saying because
   * this file's header promises per-tab drafts eventually, and on the day they
   * arrive this action silently becomes an unsaved-work discard on every
   * context switch.
   */
  | { type: "reset" };

/** Newest first, deduplicated, capped. */
function remember(closed: readonly string[], paths: readonly string[]): string[] {
  const merged = [...paths, ...closed.filter((path) => !paths.includes(path))];
  return merged.slice(0, MAX_REOPENABLE);
}

/**
 * Drop a tab and decide what is active afterwards.
 *
 * The neighbour to the right — which is whatever slid into the closed tab's
 * index — or the last tab if it was the rightmost. Anything else (jumping to
 * the first tab, or to the most recently used) moves the person somewhere they
 * were not looking.
 */
function without(state: TabsState, path: string): { tabs: Tab[]; activePath: string | null } {
  const index = state.tabs.findIndex((tab) => tab.path === path);
  if (index < 0) return { tabs: [...state.tabs], activePath: state.activePath };
  const tabs = state.tabs.filter((tab) => tab.path !== path);
  if (state.activePath !== path) return { tabs, activePath: state.activePath };
  const neighbour = tabs[index] ?? tabs[tabs.length - 1];
  return { tabs, activePath: neighbour?.path ?? null };
}

/** Insert a tab at the end, or immediately right of the active one. */
function placed(tabs: readonly Tab[], tab: Tab, at: "end" | "afterActive" | number, active: string | null): Tab[] {
  if (typeof at === "number") return [...tabs.slice(0, at), tab, ...tabs.slice(at)];
  if (at === "end") return [...tabs, tab];
  const source = tabs.findIndex((existing) => existing.path === active);
  // No active tab is the first tab in an empty strip, and "right of nothing"
  // is the end. Falling through rather than refusing keeps the link-following
  // path working on a strip somebody has just emptied.
  if (source < 0) return [...tabs, tab];
  return [...tabs.slice(0, source + 1), tab, ...tabs.slice(source + 1)];
}

/** Open a path, or activate it if it is already open. */
function open(
  state: TabsState,
  path: string,
  mode: "preview" | "pinned",
  at: "end" | "afterActive" | number = "end",
  activate = true,
): TabsState {
  const existing = state.tabs.find((tab) => tab.path === path);
  if (existing) {
    // Never a duplicate, and never a demotion: a tab you pinned stays pinned
    // however you arrive at it next.
    const tabs = existing.preview && mode === "pinned"
      ? state.tabs.map((tab) => (tab.path === path ? { ...tab, preview: false } : tab))
      : state.tabs;
    /*
      A background open of a note that is *already* open moves nothing at all,
      which is the only reading of ⌘-click that does not surprise: the tab is
      there, you asked not to go to it, and the answer is that you are still
      where you were.
    */
    return { ...state, tabs, activePath: activate ? path : state.activePath };
  }

  const tab: Tab = { path, preview: mode === "preview", dirty: false };
  if (mode === "pinned") {
    return {
      ...state,
      tabs: placed(state.tabs, tab, at, state.activePath),
      activePath: activate ? path : state.activePath,
    };
  }

  // There is only ever one preview tab, and a new preview takes its slot rather
  // than its own — that is the whole point of arrow-keying down a folder
  // without ending up with forty tabs. The replaced tab is *not* remembered as
  // closed: nobody chose to close it, and it cannot have held anything, because
  // typing into a preview tab pins it (see `edited`).
  const slot = state.tabs.findIndex((existingTab) => existingTab.preview);
  const tabs = slot < 0
    ? placed(state.tabs, tab, at, state.activePath)
    : state.tabs.map((existingTab, index) => (index === slot ? tab : existingTab));
  return { ...state, tabs, activePath: activate ? path : state.activePath };
}

/** A change to one open tab. Unknown paths are a no-op, not a crash. */
function amend(state: TabsState, path: string, change: Partial<Tab>): TabsState {
  if (!state.tabs.some((tab) => tab.path === path)) return state;
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.path === path ? { ...tab, ...change } : tab)),
  };
}

export function tabsReducer(state: TabsState, action: TabsAction): TabsState {
  switch (action.type) {
    case "reset":
      return emptyTabs;
    case "opened":
      return open(state, action.path, action.mode, action.at ?? "end", action.activate ?? true);

    case "pinned":
      return amend(state, action.path, { preview: false });

    case "edited":
      // Pinning here is not a convenience. Typing into a preview tab is the
      // clearest statement available that you meant to keep it, and a tab the
      // next single click would replace is no place for an unsaved draft.
      return amend(state, action.path, { dirty: true, preview: false });

    case "saved":
      return amend(state, action.path, { dirty: false });

    case "closed": {
      if (!state.tabs.some((tab) => tab.path === action.path)) return state;
      // A dirty tab closes. Whether to ask first is a question about a modal,
      // and a modal decision has no business living inside a data structure —
      // the reducer publishes `dirty`, `dirtyCount` and `isTabDirty`, and the
      // UI confirms before dispatching. For a long time nothing did: the × and
      // ⌘W both reached this case directly, and this
      // paragraph described a guard that was never written. See
      // `app/(app)/(workspace)/_layout.tsx`, which now asks. A reducer that refused would also be undoable only
      // by a second, differently-named action, which is how "close anyway"
      // buttons end up bypassing the check entirely.
      const { tabs, activePath } = without(state, action.path);
      return { tabs, activePath, closed: remember(state.closed, [action.path]) };
    }

    case "closedOthers": {
      const kept = state.tabs.find((tab) => tab.path === action.path);
      if (!kept) return state;
      const others = state.tabs.filter((tab) => tab.path !== action.path);
      // In strip order, so the newest tab — tabs are appended, so the rightmost
      // — ends up last in `closed`. ⌘⇧T then walks left to right and rebuilds
      // the strip in the order it had.
      return {
        tabs: [{ ...kept, preview: false }],
        activePath: kept.path,
        closed: remember(state.closed, others.map((tab) => tab.path)),
      };
    }

    case "closedToRight": {
      const at = state.tabs.findIndex((tab) => tab.path === action.path);
      if (at === -1) return state;
      const dropped = state.tabs.slice(at + 1);
      // The rightmost tab has nothing to its right. Returning `state` itself
      // rather than an equal copy keeps the strip from re-rendering and keeps
      // the reopen stack from growing an empty entry.
      if (dropped.length === 0) return state;
      const kept = state.tabs.slice(0, at + 1);
      return {
        tabs: kept,
        /*
          The active tab may be one of the ones that went, and it must not be
          left pointing outside the strip — that is a pane drawing a note with
          nothing selected above it. It falls back to the tab you kept, which is
          the one under the pointer and the only defensible choice.

          A tab to the *left* of the cut is still in `kept`, so it stays where
          it was: this close is about the right-hand side and must not move
          somebody off what they were reading.
        */
        activePath: kept.some((tab) => tab.path === state.activePath)
          ? state.activePath
          : action.path,
        // In strip order, like `closedOthers`, so ⌘⇧T walks left to right and
        // rebuilds the strip in the order it had.
        closed: remember(state.closed, dropped.map((tab) => tab.path)),
      };
    }

    case "reopened": {
      const [path, ...rest] = state.closed;
      if (path === undefined) return state;
      // Pinned, not preview. You did not go to the trouble of reopening it to
      // have the next single click replace it.
      return open({ ...state, closed: rest }, path, "pinned");
    }

    case "activated":
      if (!state.tabs.some((tab) => tab.path === action.path)) return state;
      return { ...state, activePath: action.path };

    case "renamed": {
      if (!state.tabs.some((tab) => tab.path === action.from)) {
        // Not open, but it may be sitting in the reopen list, where a stale
        // path would come back as a 404.
        if (!state.closed.includes(action.from)) return state;
        return {
          ...state,
          closed: state.closed.map((path) => (path === action.from ? action.to : path)),
        };
      }
      // Everything except the path survives: `preview`, `dirty`, the tab's
      // position, and whether it is the active one. This is the case people
      // forget, and forgetting it means renaming the note you are typing into
      // closes it and takes the draft with it.
      return {
        tabs: state.tabs.map((tab) => (tab.path === action.from ? { ...tab, path: action.to } : tab)),
        activePath: state.activePath === action.from ? action.to : state.activePath,
        closed: state.closed.map((path) => (path === action.from ? action.to : path)),
      };
    }

    case "removed": {
      const { tabs, activePath } = without(state, action.path);
      // Deliberately not remembered as closed, and scrubbed from the list if it
      // was already there: a deleted, archived or moved-away note has no path
      // left to reopen, and ⌘⇧T handing somebody a 404 is worse than ⌘⇧T doing
      // nothing.
      return { tabs, activePath: action.next === false && state.activePath === action.path ? null : activePath, closed: state.closed.filter((path) => path !== action.path) };
    }
  }
}

/**
 * ⌘1–⌘9. Index 8 means "the ninth tab"; out of range is a no-op.
 *
 * Zero-based on purpose, so the caller does the "⌘1 is the first" arithmetic
 * once, at the keyboard layer where the digit actually is.
 */
export function tabAt(state: TabsState, index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= state.tabs.length) return null;
  return state.tabs[index].path;
}

/**
 * Whether closing this tab would throw a draft away.
 *
 * Exported so the confirm the reducer's `closed` case asks for is a question
 * about *this* tab rather than a caller reaching into `state.tabs` three
 * times. The reducer still closes whatever it is handed — see `closed` — and
 * this is how the UI keeps the half of that bargain it had not been keeping.
 */
export function isTabDirty(state: TabsState, path: string): boolean {
  return state.tabs.some((tab) => tab.path === path && tab.dirty);
}

/**
 * What closing a tab should actually do.
 *
 * Three answers, because a dirty tab is no longer one situation:
 *
 *  - `close` — nothing is owed. Nearly every tab, and one press.
 *  - `flush` — there is a draft, and autosave will write it: hand it over on
 *    the way out (`FileBrowser.flushAutosave`, by path) and close. This is the
 *    case that used to raise a confirm, and the confirm's honest answer was
 *    always "yes, obviously save it" — which is how a person learns to dismiss
 *    the dialog without reading it, including the time it mattered.
 *  - `confirm` — the draft is one nothing will write: a conflict, or a save
 *    that failed. Ask.
 *
 * Three booleans rather than an `EditorState`, so this file stays what its
 * header says it is — tabs as data, with no idea an editor exists — and so the
 * decision is testable one row at a time. `undecided` is `needsDecision` in
 * `editor.ts`, and `open` matters because the console holds a draft for the
 * note in the editor and no other: a conflict cannot be waiting inside a tab
 * that is not the one on screen.
 */
export function closeIntent(input: {
  /** This tab carries unsaved changes. */
  dirty: boolean;
  /** The editor is holding this tab's note. */
  open: boolean;
  /** That note is in a state autosave refuses to write. */
  undecided: boolean;
}): "close" | "flush" | "confirm" {
  if (!input.dirty) return "close";
  if (input.open && input.undecided) return "confirm";
  return "flush";
}

export function dirtyCount(state: TabsState): number {
  return state.tabs.reduce((count, tab) => count + (tab.dirty ? 1 : 0), 0);
}

/**
 * What a tab is labelled.
 *
 * The base name without its extension, because a strip of `.md`s reads as
 * noise — except when two open tabs share one, which in a PARA context is
 * routine (`1-projects/notes.md` and `2-areas/notes.md`). Then both get their
 * folder, and neither is a coin toss.
 *
 * `drawingName` rather than a `.md` trim, because a drawing carries two
 * extensions: `plan.excalidraw.md` is a file called `plan`, and it is the same
 * trim `noteHeading` and `crumbsFor` make. Using it for the collision test too
 * is what keeps `plan.md` and `plan.excalidraw.md` from opening as two tabs
 * that look identical.
 *
 * `withoutSortPrefix` for the same reason and in the same two places. A sort
 * number is filing rather than a name, so a tab drawn `1-plan` names the folder
 * it sits in twice over — and the collision test has to make the same trim, or
 * `1-plan.md` and `plan.md` open as two tabs both labelled `plan`. The folder
 * that disambiguates them is trimmed too: the qualifier exists to say *which*
 * `plan`, and `1-projects/plan` beside `2-areas/plan` answers that with
 * `projects/plan` and `areas/plan`.
 */
export function tabLabel(state: TabsState, path: string): string {
  const name = withoutSortPrefix(drawingName(path));
  /*
    The collision test compares the UNCONTAINED names, and the container goes
    on the way out. Two reasons, and the second is the one that would bite:
    a container is only added to a name that has something in it to hold, so
    comparing contained names would make `plan.md` and a `plan.md` carrying an
    override read as two different names — which is true, and is not what this
    test is asking. It asks whether a reader can tell the two tabs apart, and
    a reader cannot see either character.
  */
  const ambiguous = state.tabs.some(
    (tab) => tab.path !== path && withoutSortPrefix(drawingName(tab.path)) === name,
  );
  if (!ambiguous) return isolateForDisplay(name);
  const folder = parentPath(path);
  return isolateForDisplay(
    folder === "" ? name : `${withoutSortPrefix(baseName(folder))}/${name}`,
  );
}

/**
 * Which open tabs a changed set of listings says are gone.
 *
 * Pure, and here rather than inside `useTabs`' effect, because
 * this console has shown that every guard expressed as a pure module is
 * held by a test and every guard inside a hook is not — 13-for-13 against
 * 0-for-14. Both rules below were in the second group.
 *
 * **Two different things mean "we have not looked".** A folder with no listing
 * at all is the obvious one: closing on it would shut every tab whenever a
 * folder collapsed. A folder whose listing is `truncated` is the one that was
 * missed — `fileOps.ts` sets that flag whenever the walk stopped short, which
 * includes a store reporting another page and offering no cursor, a
 * *first-page* condition on B2, Wasabi, MinIO or any proxy. Such a listing is
 * loaded and incomplete, so the old rule read "absent from the page" as
 * "deleted" and closed the tab of a note that still exists — after which the
 * tree, drawing the same short listing, could not reach it either.
 *
 * The flag has been measured by the server and carried to the client all along
 * with no consumer anywhere in `apps/mobile`. **This is now its only one**, and
 * that is a statement about this function rather than about the flag: several
 * readers of the same short listing are still blind to it, including
 * `buildTreeRows` (draws a truncated folder as complete, and can draw "Empty"
 * for one whose whole first page was filtered by `canSee`), `namesIn`, whose callers all read one page as
 * the whole folder — `collision` on create and rename, `describeMoveProblem` on
 * move, `planPaste` on paste, `copyTo`, and both drop paths in `dnd.ts`, `findEntry`, `countLoaded`,
 * `itemsFromListings`, and `loadedFolders` (the move dialog's destination list,
 * and `IngestionCard`'s one-tap capture targets — the latter already
 * deliberately partial, `.slice(0, 6)` beside a free-text field).
 *
 * An earlier version of this sentence called `loadedFolders` "the one worth
 * naming individually" because it "feeds `SettingsPane`'s folder visibility
 * list". There is no such list: folder visibility is set from the row's menu,
 * behind `canSetVisibility`, and `SettingsPane` has no
 * visibility control at all. That claim came from a review note and was written
 * in as fact without being checked — **a fabricated access-control consequence,
 * in a public repository, inside a commit about comments the code contradicts.**
 * None of these is a regression and none is disclosure;
 * every one of them is "a short list printed as a complete one", the rule
 * CLAUDE.md states for `noteCountTruncated` and `truncated`.
 */
export function tabsToClose(
  tabs: readonly Tab[],
  listings: Readonly<Record<string, FolderListing | undefined>>,
): string[] {
  const gone: string[] = [];
  for (const tab of tabs) {
    const folder = parentPath(tab.path);
    const listing = listings[folder];
    if (listing === undefined || listing.truncated) continue;
    if (!listing.entries.some((entry) => entry.path === tab.path)) gone.push(tab.path);
  }
  return gone;
}
