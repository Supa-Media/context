import type { Dispatch, SetStateAction } from "react";
import { Palette } from "../../design/components/Palette";
import { noteHref, searchHref } from "../nav";
import { PaletteSearchHost } from "./EverywhereBar";
import { loadedInScope } from "./everywhereSearch";
import { scopeLabel, SearchScopeChips } from "./SearchScope";
import type { ConsoleData } from "../types";
import type { ConsoleRouter } from "./types";
import type { PaletteSearch } from "./usePaletteSearch";
import { lookInFor, type PhoneScopes } from "./SearchLookIn";
import type { EverywhereSearch } from "./useEverywhereSearch";
import { showTagOnHome } from "../home/homeTag";
import { NotePreview } from "./NotePreview";
import { narrowTree, treeListening } from "../files/treeFilter";

/** One list's rows with their folders written as the phone's note line writes them, kept so a list is made once. */
const spacedLists = new WeakMap<object, unknown>();

/** "projects/harbor-refit" as "projects / harbor-refit": on a phone the folder is a line of its own under the name. */
function spaced<T extends { detail?: string }>(rows: T[]): T[] {
  const had = spacedLists.get(rows);
  if (had !== undefined) return had as T[];
  const made = rows.map((row) => (row.detail === undefined || !row.detail.includes("/") ? row : { ...row, detail: row.detail.split("/").join(" / ") }));
  spacedLists.set(rows, made);
  return made;
}

/**
 * ⌘K, while it is open, with its handoff to the search page.
 *
 * A function returning the element rather than a component, so the tree the
 * console layout renders is exactly the one it rendered when this was inline:
 * no extra fibre in `AppFrame`'s slots, nothing a render test can find twice.
 */
export function consolePalette({
  paletteOpen,
  paletteItems,
  recent = [],
  search,
  setPaletteOpen,
  router,
  data,
  scope = null,
  setScope,
  places,
  findOrCreate,
}: {
  paletteOpen: boolean;
  paletteItems: PaletteSearch["paletteItems"];
  recent?: PaletteSearch["recent"];
  search: PaletteSearch["search"];
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  router: ConsoleRouter;
  data: ConsoleData;
  /** The folder search is narrowed to, from a folder page's bottom bar; `null` for the whole workspace. */
  scope?: string | null;
  setScope?: (scope: string | null) => void;
  /** A phone's folders and tags, for Look in and the places search finds (boards 03, 04). */
  places?: { notes: readonly { path: string; tags: readonly string[] }[]; folders: readonly string[]; rootLabel: string };
  /** The phone's three tabs: the field at the top, and what was typed can be a new note. */
  findOrCreate?: { onCreate?: (name: string) => void };
}) {
  /*
    ⌘K searches every workspace unless something says it should not (Dev2,
    2026-10-09): a folder's "Search in <folder>" is one workspace's subtree,
    which `search` serves; a visitor and the demo have no workspaces to fan
    out over.
  */
  const everywhereOn = scope === null && data.visitor === undefined && !data.demo;
  const current = data.contexts.find((context) => context.id === data.selectedContextId);
  return (
    paletteOpen ? (
      <PaletteSearchHost
        enabled={everywhereOn}
        fallback={search}
        currentSlug={current?.slug ?? null}
        contexts={data.contexts}
        reachability={data.files.sync?.reachability ?? "unknown"}
        render={({ search: asked, accessory, bar, everywhere, read }) => (
      <Palette
        items={loadedInScope(findOrCreate === undefined ? paletteItems : spaced(paletteItems), everywhere?.narrowed ?? null, current?.slug ?? null)}
        recent={findOrCreate === undefined ? recent : spaced(recent)}
        /* No heading over the guesses: the bar lists them and says nothing about them (owner, 2026-11-04). */
        findOrCreate={findOrCreate}
        emptyHeading={findOrCreate === undefined ? undefined : "Recent"}
        placeholder={scope === null ? (findOrCreate?.onCreate === undefined ? "Search" : "Find or create a note") : `Search in ${scopeLabel(scope)}`}
        scopeBar={
          // A phone's are in its one row of filters, with what to look for (`lookInFor`).
          places !== undefined ? undefined : scope === null || setScope === undefined ? bar : (
            <SearchScopeChips folder={scope} onWiden={() => setScope(null)} />
          )
        }
        // How long a search took is for a wide window: on a phone it is noise over the results.
        fieldAccessory={places === undefined ? accessory : undefined}
        filters={everywhere?.filters}
        /*
          Reached only when the whole-context search is idle too — under
          `MIN_QUERY`, or with no context selected. Once it has run, the
          palette's own states say what happened, and none of them is this.
        */
        noMatchMessage={
          "Nothing loaded matches that. Keep typing to search the rest of this workspace."
        }
        search={asked}
        /*
          The handoff to the dedicated search page.

          The overlay stays what it is — ten rows, no scrolling, gone on
          the first press — and stops pretending to be the whole answer.
          Somebody who is looking *up* a note is already done; somebody who
          is reading *around* a subject presses this and gets a page with
          scrolling, a scope they can change, and a URL that survives
          opening a result and coming back.

          The scope is deliberately not carried over. The palette searched
          the context you are standing in; the page defaults to every
          context you can reach, which is the question the page exists for.
          Narrowing it back to one is a chip away and is in the URL when you
          do it.
        */
        onSeeAll={
          // The search page is a console route, and a visitor has no console.
          data.visitor !== undefined
            ? undefined
            : (query) => {
                setPaletteOpen(false);
                // "in: @supa" then "pricing" opens the page on @supa, searching "pricing".
                const slug = everywhere?.narrowed ?? null;
                router.push(searchHref(query.trim(), slug === null ? [] : [slug]));
              }
        }
        onChoose={(item) => {
          setPaletteOpen(false);
          // A note in another workspace opens there; one here opens in place.
          if (item.workspace !== undefined && !item.workspace.current) {
            router.push(noteHref(item.workspace.slug, item.id));
          } else {
            data.files.select(item.id);
          }
        }}
        // Only this workspace's rows: the position is this workspace's search's to report.
        onSearchOpen={(item, position) => {
          if (item.workspace === undefined || item.workspace.current) data.files.openSearchResult(position);
        }}
        onDismiss={() => setPaletteOpen(false)}
        // The highlighted answer, read beside the list on a wide window (board B1).
        preview={read === null ? undefined : (item, query) => <NotePreview item={item} query={query} read={read} />}
        // Tab narrows the tree to the names typed: the tree's old filter, now that search is one bar (board A3).
        onNarrowTree={
          treeListening()
            ? (query) => {
                setPaletteOpen(false);
                narrowTree(query);
              }
            : undefined
        }
        lookIn={
          places === undefined
            ? undefined
            : lookInFor({ ...places, scope, scopes: phoneScopes(scope, setScope, everywhere), ...placeOpeners(data, () => setPaletteOpen(false)) })
        }
      />
        )}
      />
    ) : null
  );
}

/** Where a phone's search is looking, for its one row of filters; `null` with nothing to choose between. */
function phoneScopes(scope: string | null, setScope: ((scope: string | null) => void) | undefined, everywhere: EverywhereSearch | null): PhoneScopes | null {
  if (scope !== null && setScope !== undefined) {
    return {
      first: true,
      testID: "search-scope",
      choices: [
        { key: "folder", label: `In ${scopeLabel(scope)}`, on: true, testID: "search-scope-folder" },
        { key: "everywhere", label: "Everywhere", on: false, onPress: () => setScope(null), accessibilityLabel: "Search everywhere", testID: "search-scope-everywhere" },
      ],
    };
  }
  if (everywhere === null || everywhere.contexts.length < 2) return null;
  const choice = (slug: string | null, label: string) => ({
    key: slug ?? "all",
    label,
    on: everywhere.narrowed === slug,
    onPress: () => everywhere.narrow(slug),
    testID: `palette-scope-${slug ?? "all"}`,
  });
  return {
    first: false,
    testID: "search-workspaces",
    choices: [choice(null, "All workspaces"), ...everywhere.contexts.map((context) => choice(context.slug, `@${context.slug}`))],
  };
}

/**
 * Where a folder or a tag found by a phone's search goes: the folder's page,
 * or Home narrowed to that tag (`homeTag.ts`). Search closes first either way.
 */
export function placeOpeners(data: ConsoleData, close: () => void) {
  return {
    onOpenFolder: (path: string) => {
      close();
      data.files.select(path);
    },
    onOpenTag: (tag: string) => {
      close();
      showTagOnHome(tag);
      data.files.deselect();
    },
  };
}
