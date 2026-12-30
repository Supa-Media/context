/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

/*
  A starter note's plain line (SUPA-205, projects/context-starter-notes).

  A new workspace opens on a starter note, which carries `starter: web` or
  `starter: tex` in its frontmatter. The reader says so in one muted line under
  the title, with a link that moves the note to the trash (Dev2, 2026-12-29), and
  no pill and no dot (UI guide sections 3 and 7). The mark
  itself is not a property somebody wrote, so a note whose only field is the
  mark opens without the "1 property" row. The file stays byte for byte.
*/
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock("../features/console/files/LiveEditor", () => ({
  /** The details line is drawn into a host the editor puts under the note's title; the stub puts it on the page. */
  LiveEditor: ({ propertyHost }: { propertyHost?: HTMLElement | null }) =>
    (jest.requireActual("react") as typeof import("react")).createElement("div", {
      ref: (node: HTMLElement | null) => {
        if (node !== null && propertyHost != null) node.appendChild(propertyHost);
      },
    }),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const { NoteEditor } =
  require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");
const { starterLineWords, onlyStarterMark } =
  require("../features/console/files/noteEditor/starterLine") as typeof import("../features/console/files/noteEditor/starterLine");
const { withoutVisibility } =
  require("../features/console/files/noteEditor/Properties") as typeof import("../features/console/files/noteEditor/Properties");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

function mount(file: string, width = 1440, more: { canEdit?: boolean; onTrash?: () => void } = {}) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 956, configurable: true });
  window.dispatchEvent(new Event("resize"));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const show = (file: string) =>
    root.render(
      createElement(NoteEditor, {
        state: { ...emptyEditor, status: "clean", path: "What I'm working on.md", baseline: file, draft: file },
        canEdit: true,
        onChange: jest.fn() as (text: string) => void,
        onSave: jest.fn() as () => void,
        onDiscard: jest.fn() as () => void,
        onUseTheirs: jest.fn() as () => void,
        onKeepMine: jest.fn() as () => void,
        ...more,
      }),
    );
  act(() => show(file));
  return Object.assign((testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`), { show });
}

const BODY = "\n# What I'm working on\n\nPut what is on your plate this week here, one line each.\n";

describe("starterLineWords", () => {
  test("web and tex say where the words came from, in plain words", () => {
    const WORK = "What I'm working on.md";
    expect(starterLineWords("---\nstarter: web\n---", WORK)).toBe("Starter note");
    expect(starterLineWords("---\nstarter: tex\n---", WORK)).toBe("Starter note · from your chats with Tex");
    expect(starterLineWords("---\nstarter: tex\n---", "People.md")).toBe("Starter note · from your chats with Tex");
    expect(starterLineWords('---\nstarter: "Tex"\n---', WORK)).toBe("Starter note · from your chats with Tex");
  });

  test("Ask Tex, and a starter moved or renamed, read the plain words (the shared STATUS)", () => {
    expect(starterLineWords("---\nstarter: tex\n---", "Ask Tex.md")).toBe("Starter note");
    expect(starterLineWords("---\nstarter: tex\n---", "projects/What I'm working on.md")).toBe("Starter note");
    expect(starterLineWords("---\nstarter: web\n---", null)).toBe("Starter note");
  });

  test("no mark, or a value we do not know, draws nothing", () => {
    expect(starterLineWords("")).toBeNull();
    expect(starterLineWords("---\nstatus: done\n---")).toBeNull();
    expect(starterLineWords("---\nstarter: yes\n---")).toBeNull();
  });

  test("only the mark is hidden from Properties; other fields still show", () => {
    expect(onlyStarterMark("---\nstarter: web\n---")).toBe(true);
    expect(onlyStarterMark("---\nstarter: web\nupdated: 2026-12-09\n---")).toBe(false);
    expect(onlyStarterMark("")).toBe(false);
    // The note store stamps created/modified on every saved note (#607); a starter with only those is still only a starter.
    expect(onlyStarterMark("---\r\nstarter: tex\r\ncreated: 2026-12-09\r\nmodified: 2026-12-09\r\n---\r\n")).toBe(true);
    expect(onlyStarterMark("---\ncreated: 2026-12-09\nmodified: 2026-12-09\n---")).toBe(false);
    expect(
      withoutVisibility([
        { key: "starter", value: "web" },
        { key: "updated", value: "2026-12-09" },
      ]).map((row) => row.key),
    ).toEqual(["updated"]);
  });
});

describe("the note reader", () => {
  for (const width of [1440, 390]) {
    test(`a starter note reads its plain line and no Properties row (${width})`, () => {
      const find = mount(`---\nstarter: web\n---${BODY}`, width);
      expect(find("note-starter-line")?.textContent).toBe("Starter note");
      expect(find("note-properties")).toBeNull();
    });
  }

  test("a starter as the store saves it (created and modified stamped) still opens with no Properties row", () => {
    const find = mount(`---\nstarter: web\ncreated: 2026-12-09\nmodified: 2026-12-09\n---${BODY}`);
    expect(find("note-starter-line")?.textContent).toBe("Starter note");
    expect(find("note-properties")).toBeNull();
  });

  test("a Tex starter note with another field keeps its Properties row, counting only that field", () => {
    const find = mount(`---\nstarter: tex\nupdated: 2026-12-09\n---${BODY}`);
    expect(find("note-starter-line")?.textContent).toBe("Starter note · from your chats with Tex");
    expect(find("note-properties")?.textContent).toContain("1 property");
  });

  for (const width of [1440, 390]) {
    test(`somebody who can edit it is told so, and the link moves it to the trash (${width})`, () => {
      const onTrash = jest.fn();
      const find = mount(`---\nstarter: web\n---${BODY}`, width, { onTrash });
      expect(find("note-starter-line")?.textContent).toBe("Starter note · Edit it or\u00a0move it to trash");
      act(() => find("note-starter-trash")!.click());
      expect(onTrash).toHaveBeenCalledTimes(1);
    });
  }

  test("somebody who can only read it sees what it is and no link", () => {
    const find = mount(`---\nstarter: web\n---${BODY}`, 1440, { canEdit: false, onTrash: jest.fn() });
    expect(find("note-starter-line")?.textContent).toBe("Starter note");
    expect(find("note-starter-trash")).toBeNull();
  });

  test("it comes before the note's other details, in the same place", () => {
    const find = mount(`---\nstarter: web\nstatus: done\n---${BODY}`, 1440, { onTrash: jest.fn() });
    const line = find("note-starter-line")!;
    const chip = find("note-chip-status")!;
    expect(line.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("and still first when the mark comes to a note already open with its details", () => {
    const find = mount(`---\nstatus: done\n---${BODY}`);
    act(() => find.show(`---\nstarter: web\nstatus: done\n---${BODY}`));
    const chip = find("note-chip-status")!;
    expect(find("note-starter-line")!.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("an ordinary note draws no starter line", () => {
    const find = mount(`---\nstatus: done\n---${BODY}`);
    expect(find("note-starter-line")).toBeNull();
    expect(find("note-chip-status")?.textContent).toBe("Done");
  });
});
