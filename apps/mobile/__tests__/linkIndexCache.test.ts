/** @jest-environment jsdom */
import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { indexByName, resolveLink } from "@context/shared/src/links";
import { markdownLanguage } from "../features/console/files/livePreview";
import { noteLinks } from "../features/console/files/noteLinks";
import { MAX_CHOICES, nameBand, nameQuery, noteChoices } from "../features/console/files/noteChoices";

/**
 * Typing in a note rebuilds its link marks on every keystroke. In a workspace
 * with tens of thousands of notes, rebuilding the name index there (twice) and
 * scanning every name once per loose `[[link]]` made each key take tens to
 * hundreds of milliseconds. These pin the cache that keeps that work out of
 * the keystroke path.
 */

function countingIterable<T>(items: T[]): { list: T[]; reads: () => number } {
  let reads = 0;
  const list = new Proxy(items, {
    get(target, property, receiver) {
      if (property === Symbol.iterator) {
        return function* () {
          reads += 1;
          yield* target;
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  return { list, reads: () => reads };
}

describe("indexByName cache", () => {
  test("the same path list is indexed once, and a changed list or archive set is a new index", () => {
    const { list, reads } = countingIterable(["a/one.md", "b/one.md"]);
    const first = indexByName(list, ["old"]);
    const second = indexByName(list, ["old"]);
    expect(second).toBe(first);
    expect(reads()).toBe(1);

    const other = indexByName(list, []);
    expect(other).not.toBe(first);
    expect(reads()).toBe(2);

    const replaced = indexByName(["c/one.md"], ["old"]);
    expect(replaced.get("one")).toEqual(["c/one.md"]);
  });

  test("archives still decide how a page copy is indexed and cached", () => {
    const paths = ["old/pages/sub/x.page.md", "old/sub/x.page.md"];
    const archived = indexByName(paths, ["old"]);
    const plain = indexByName(paths, []);
    expect(archived.get("x.page")).toEqual(["sub/x.page.md", "old/sub/x.page.md"]);
    expect(plain.get("x.page")).toEqual(["old/pages/sub/x.page.md", "old/sub/x.page.md"]);
  });
});

describe("looselyNamed cache", () => {
  test("a loose bare name scans the name index once across repeated resolutions", () => {
    const byName = indexByName(["people/eve.md", "projects/a/plan.md", "projects/b/plan.md"]);
    let scans = 0;
    const original = byName[Symbol.iterator].bind(byName);
    byName[Symbol.iterator] = (function* () {
      scans += 1;
      yield* original();
    }) as unknown as typeof byName[typeof Symbol.iterator];
    const link = { kind: "wiki" as const, target: "Eve" };
    expect(resolveLink(link, "start.md", byName)).toBe("people/eve.md");
    expect(resolveLink(link, "start.md", byName)).toBe("people/eve.md");
    expect(resolveLink({ kind: "wiki", target: "Love Thy Neighbour" }, "start.md", byName)).toBeNull();
    expect(scans).toBe(1);
  });

  test("loose matching through resolveLink still matches case, spaces and underscores", () => {
    const byName = indexByName(["people/eve.md", "notes/love-thy-neighbor.md"]);
    expect(resolveLink({ kind: "wiki", target: "Eve" }, "start.md", byName)).toBe("people/eve.md");
    expect(resolveLink({ kind: "wiki", target: "Love Thy Neighbor" }, "start.md", byName)).toBe("notes/love-thy-neighbor.md");
  });
});

describe("noteLinks keystroke path", () => {
  test("typing redraws the link marks without re-reading the whole path list", () => {
    const { list, reads } = countingIterable(["folder/note.md", "folder/other.md"]);
    const ref = {
      current: {
        path: "folder/note.md",
        paths: list,
        whole: true,
        onOpen: () => {},
        onMissing: () => {},
      },
    };
    const view = new EditorView({
      state: EditorState.create({
        doc: "Ordinary words.",
        selection: { anchor: 3 },
        extensions: [markdownLanguage(), noteLinks(ref)],
      }),
      parent: document.body,
    });
    try {
      const afterMount = reads();
      let state = view.state;
      for (let k = 0; k < 8; k += 1) {
        const transaction = state.update({
          changes: { from: 3 + k, insert: "x" },
          selection: { anchor: 4 + k },
          userEvent: "input.type",
        });
        state = transaction.state;
        view.update([transaction]);
      }
      expect(reads()).toBe(afterMount);
    } finally {
      view.destroy();
    }
  });
});


describe("noteChoices preparation", () => {
  test("the same path list is ranked without re-reading the paths on every query", () => {
    const { list, reads } = countingIterable([
      "a/note-1.md",
      "a/note-2.md",
      "b/other.md",
      "c/note 10.md",
    ]);
    noteChoices("note", list, null);
    const afterFirst = reads();
    noteChoices("note 1", list, null);
    noteChoices("", list, null);
    expect(reads()).toBe(afterFirst);
  });

  test("offers and their order match ranking every path from scratch", () => {
    const paths = [
      "1-projects/context-lc/overview.md",
      "2-areas/weekly-review.md",
      "2-areas/review-2.md",
      "2-areas/review-10.md",
      "people/eve.md",
      "notes/love-thy-neighbor.md",
      "a/café-notes.md",
      "a/Cafe Notes.md",
      "a/Plan.md",
      "a/plan-2.md",
    ];
    const reference = (query: string, self: string | null) => {
      const asked = nameQuery(query);
      return paths
        .filter((path) => path !== self)
        .map((path) => ({ path, band: nameBand(asked, path) }))
        .filter(({ band }) => band >= 0)
        .sort((a, b) =>
          a.band === b.band ? a.path.localeCompare(b.path, undefined, { numeric: true }) : a.band - b.band,
        )
        .slice(0, MAX_CHOICES)
        .map(({ path }) => path);
    };
    for (const query of ["", "n", "note", "review", "review 2", "ev", "Love Thy Neighbor", "cafe", "plan", "zzz"]) {
      for (const self of [null, "a/Plan.md"] as const) {
        expect(noteChoices(query, paths, self).map((choice) => choice.insert)).toEqual(
          reference(query, self).map((path) => path.replace(/\.md$/, "")),
        );
      }
    }
  });
});
