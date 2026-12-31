/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing, OpenNote } from "../features/console/files/types";
import "./gatewayActions";
import { editChangesTitle, isLinkedTitle, proposeTitle, retitled } from "../features/console/files/linkedTitle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * **THE TITLE IS THE NAME — WHILE THE TWO ARE THE SAME.**
 *
 * The owner asked to rename a note from the page itself (2026-09-26), and the
 * approved design is `linkedTitle.ts`'s one rule. This holds the three things
 * about it a person would notice going wrong:
 *
 *  - **the file moves when you leave the title, not while you are in it** —
 *    every keystroke of a new title is not a rename, and a rename rewrites
 *    links across the context;
 *  - **a note whose title already differs from its name never moves** — a
 *    daily note called `2026-09-12` titled "Friday" is somebody's filing;
 *  - **a title that cannot be a name says so and moves nothing.**
 *
 * `untitledTitleAdoption.test.ts` is the untitled case of the same hook, and
 * the harness is its.
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
const calls: { name: string; args: unknown }[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => {
      calls.push({ name, args });
      return actions[name]!(args);
    };
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";

const FOLDER = "1-projects";
const ROADMAP = `${FOLDER}/Roadmap.md`;
const DAILY = `${FOLDER}/2026-09-12.md`;

function fn(name: string): string {
  return `functions/files:${name}`;
}

let files: Map<string, string>;

function listing(path: string): FolderListing {
  const prefix = path === "" ? "" : `${path}/`;
  const entries = [...files.keys()]
    .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
    .map((key) => ({
      kind: "file" as const,
      path: key,
      name: key.slice(prefix.length),
      visibility: "private" as const,
      inherited: "private" as const,
      exception: false,
      readOnly: false,
    }));
  const folders =
    path === ""
      ? [
          {
            kind: "folder" as unknown as "file",
            path: FOLDER,
            name: FOLDER,
            visibility: "private" as const,
            inherited: "private" as const,
            exception: false,
            readOnly: false,
          },
        ]
      : [];
  return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: [...entries, ...folders] };
}

function read(path: string): OpenNote {
  return {
    path,
    text: files.get(path) ?? "",
    etag: `etag:${path}`,
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

let browser: FileBrowser;

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    return null;
  }
  act(() => {
    root.render(createElement(Probe));
  });
  return () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle() {
  await act(async () => {
    for (let n = 0; n < 12; n += 1) await Promise.resolve();
  });
}

function moves(): { from: string; to: string }[] {
  return calls
    .filter((c) => c.name === fn("moveEntry"))
    .map((c) => {
      const { from, to } = c.args as { from: string; to: string };
      return { from, to };
    });
}

async function open(path: string) {
  await act(async () => {
    browser.toggleFolder(FOLDER);
  });
  await settle();
  await act(async () => {
    browser.select(path);
  });
  await settle();
}

async function type(text: string) {
  await act(async () => {
    browser.setDraft(text);
  });
  await act(async () => {
    browser.save();
  });
  await settle();
}

async function caret(inTitle: boolean) {
  await act(async () => {
    browser.setTitleCaret!(inTitle);
  });
  await settle();
}

describe("a note whose title is its name", () => {
  let unmount: (() => void) | null = null;

  beforeEach(() => {
    calls.length = 0;
    files = new Map([
      [ROADMAP, "# Roadmap\n\nBody.\n"],
      [DAILY, "# Friday\n\nBody.\n"],
      [`${FOLDER}/Taken.md`, "# Taken\n"],
    ]);
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => read((args as { path: string }).path);
    actions[fn("writeNote")] = async (args: never) => {
      const { path, text } = args as { path: string; text: string };
      files.set(path, text);
      return { path, etag: `etag:${path}:${text.length}`, conflictCheck: "conditional" };
    };
    // The server's move, heading step included (`lib/fileOps/followHeading.ts`):
    // the console asks for it and writes no heading of its own.
    actions[fn("moveEntry")] = async (args: never) => {
      const { from, to, followHeading } = args as { from: string; to: string; followHeading?: boolean };
      const text = files.get(from);
      files.delete(from);
      if (text !== undefined) files.set(to, followHeading === true ? retitled(from, to, text) ?? text : text);
      return { path: to };
    };
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  test("follows its title when the caret leaves it, and not before", async () => {
    unmount = mount();
    await settle();
    await open(ROADMAP);

    await caret(true);
    await type("# Q4 plan\n\nBody.\n");
    // Saved, settled, and still in the title: the tab and row mirror it, the
    // file has not moved.
    expect(browser.editor.status === "clean" || browser.editor.status === "saved").toBe(true);
    expect(moves()).toEqual([]);
    expect(browser.titleEdit).toEqual({ path: ROADMAP, label: "Q4 plan", note: null });

    await caret(false);
    expect(moves()).toEqual([{ from: ROADMAP, to: `${FOLDER}/Q4 plan.md` }]);
    expect(browser.editor.path).toBe(`${FOLDER}/Q4 plan.md`);
    expect(browser.toasts[0]?.message).toBe("Renamed to Q4 plan.");
  });

  test("while the rename is in flight the tab keeps the new name, and a refusal gives the old one back", async () => {
    let release: ((ok: boolean) => void) | null = null;
    actions[fn("moveEntry")] = (args: never) =>
      new Promise((resolve, reject) => {
        const { to } = args as { to: string };
        release = (ok) => (ok ? resolve({ path: to }) : reject(new Error("refused")));
      });
    unmount = mount();
    await settle();
    await open(ROADMAP);
    await caret(true);
    await type("# Q4 plan\n\nBody.\n");
    await caret(false);
    // Asked for, not landed: the editor is still on the old path, and the
    // chrome must not flash "Roadmap" in between.
    expect(browser.editor.path).toBe(ROADMAP);
    expect(browser.titleEdit?.label).toBe("Q4 plan");

    await act(async () => {
      release!(false);
    });
    await settle();
    expect(browser.editor.path).toBe(ROADMAP);
    expect(browser.titleEdit?.label ?? null).toBeNull();
  });

  /*
    Reported 2026-10-10 as renaming "bugging out": a title typed, Enter, and
    straight on into the body. The rename is asked for the moment the caret
    leaves the title, and the words typed while it was on its way were
    autosaved to the name the file had just left — a second note at the old
    name — and the editor then opened the renamed note without them.
  */
  describe("typing on while the rename is on its way", () => {
    let release: ((ok: boolean) => void) | null = null;
    beforeEach(() => {
      release = null;
      actions[fn("moveEntry")] = (args: never) =>
        new Promise((resolve, reject) => {
          const { from, to } = args as { from: string; to: string };
          release = (ok) => {
            if (!ok) return reject(new Error("refused"));
            files.set(to, files.get(from)!);
            files.delete(from);
            resolve({ path: to });
          };
        });
    });

    async function renameThenType(body: string) {
      unmount = mount();
      await settle();
      await open(ROADMAP);
      await caret(true);
      await type("# Q4 plan\n\nBody.\n");
      await caret(false);
      expect(moves()).toEqual([{ from: ROADMAP, to: `${FOLDER}/Q4 plan.md` }]);
      await act(async () => {
        browser.setDraft(body);
      });
      // Long enough for the autosave timer to have come due.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2_500));
      });
      await settle();
    }

    async function land(ok: boolean) {
      await act(async () => {
        release!(ok);
      });
      await settle();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2_500));
      });
      await settle();
    }

    test("what was typed goes with the note, and nothing is left at the old name", async () => {
      await renameThenType("# Q4 plan\n\nBody. And more\n");
      // Held: nothing written under the name the file is leaving.
      expect(files.get(ROADMAP)).toBe("# Q4 plan\n\nBody.\n");

      await land(true);
      expect(browser.editor.path).toBe(`${FOLDER}/Q4 plan.md`);
      expect(browser.editor.draft).toBe("# Q4 plan\n\nBody. And more\n");
      expect(files.get(`${FOLDER}/Q4 plan.md`)).toBe("# Q4 plan\n\nBody. And more\n");
      expect(files.has(ROADMAP)).toBe(false);
    }, 15_000);

    test("a refused rename saves what was typed where the note still is", async () => {
      await renameThenType("# Q4 plan\n\nBody. And more\n");
      await land(false);
      expect(browser.editor.path).toBe(ROADMAP);
      expect(files.get(ROADMAP)).toBe("# Q4 plan\n\nBody. And more\n");
    }, 15_000);

    test("somebody who went on to another note is not pulled back, and their words still land", async () => {
      await renameThenType("# Q4 plan\n\nBody. And more\n");
      await act(async () => {
        browser.select(`${FOLDER}/Taken.md`);
      });
      await settle();
      await land(true);
      expect(browser.editor.path).toBe(`${FOLDER}/Taken.md`);
      expect(files.get(`${FOLDER}/Q4 plan.md`)).toBe("# Q4 plan\n\nBody. And more\n");
      expect(files.has(ROADMAP)).toBe(false);
    }, 15_000);
  });

  test("a body edit alone never renames it", async () => {
    unmount = mount();
    await settle();
    await open(ROADMAP);
    await type("# Roadmap\n\nBody, and more.\n");
    expect(moves()).toEqual([]);
    expect(browser.titleEdit).toBeNull();
  });

  test("a title that is taken is said under the title, and nothing moves", async () => {
    unmount = mount();
    await settle();
    await open(ROADMAP);
    await caret(true);
    await type("# Taken\n\nBody.\n");
    expect(browser.titleEdit?.label).toBeNull();
    expect(browser.titleEdit?.note?.tone).toBe("problem");
    await caret(false);
    expect(moves()).toEqual([]);
  });

  test("undo puts the file and the title back together", async () => {
    unmount = mount();
    await settle();
    await open(ROADMAP);
    await caret(true);
    await type("# Q4 plan\n\nBody.\n");
    await caret(false);
    expect(browser.editor.path).toBe(`${FOLDER}/Q4 plan.md`);

    await act(async () => {
      browser.toasts[0]!.undo!();
    });
    await settle();
    expect(files.get(ROADMAP)).toBe("# Roadmap\n\nBody.\n");
    expect(browser.editor.path).toBe(ROADMAP);
    expect(browser.editor.draft).toBe("# Roadmap\n\nBody.\n");
  });

  test("renamed from its row while closed, its title follows", async () => {
    unmount = mount();
    await settle();
    await open(`${FOLDER}/Taken.md`);
    await act(async () => {
      browser.rename(ROADMAP, "Plan");
    });
    await settle();
    expect(files.get(`${FOLDER}/Plan.md`)).toBe("# Plan\n\nBody.\n");
    // One writer for the heading, the move itself: no second write races the editor.
    expect(calls.filter((c) => c.name === fn("writeNote"))).toHaveLength(0);
  });

  test("Rename on its row goes to the title; on anything else it does not", async () => {
    unmount = mount();
    await settle();
    await open(ROADMAP);
    let handled = false;
    await act(async () => {
      handled = browser.focusTitle!(ROADMAP);
    });
    expect(handled).toBe(true);
    expect(browser.titleFocus?.path).toBe(ROADMAP);
    expect(browser.focusTitle!(`${FOLDER}/Taken.md`)).toBe(false);
  });

  test("Rename on an untitled note with no heading opens the dialog rather than doing nothing", async () => {
    // The note is linked by its untitled name, but there is no `# title` for
    // the caret to go to, so claiming the request left Rename doing nothing
    // (owner, 2026-10-14: "I click the rename and nothing happens").
    const untitled = `${FOLDER}/untitled-2026-10-13.md`;
    files.set(untitled, "I've been thinking, and no heading yet.\n");
    unmount = mount();
    await settle();
    await open(untitled);
    expect(browser.focusTitle!(untitled)).toBe(false);
  });
});

describe("a note whose title differs from its name", () => {
  let unmount: (() => void) | null = null;

  beforeEach(() => {
    calls.length = 0;
    files = new Map([[DAILY, "# Friday\n\nBody.\n"]]);
    actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
    actions[fn("readNote")] = async (args: never) => read((args as { path: string }).path);
    actions[fn("writeNote")] = async (args: never) => {
      const { path, text } = args as { path: string; text: string };
      files.set(path, text);
      return { path, etag: `etag:${path}:${text.length}`, conflictCheck: "conditional" };
    };
    actions[fn("moveEntry")] = async () => ({});
  });

  afterEach(() => {
    unmount?.();
    unmount = null;
  });

  /*
    Linked from the first edit (owner, 2026-10-14: "they should just be linked
    together"). It used to keep its name whatever the heading became, which
    made renaming depend on whether the two happened to match already.
  */
  test("opening it moves nothing; editing its title renames the file", async () => {
    unmount = mount();
    await settle();
    await open(DAILY);
    expect(moves()).toEqual([]);
    expect(browser.focusTitle!(DAILY)).toBe(true);
    await caret(true);
    await type("# Saturday\n\nBody.\n");
    await caret(false);
    expect(moves()).toEqual([{ from: DAILY, to: `${FOLDER}/Saturday.md` }]);
  });

  test("a heading somebody else typed is not this person's rename", async () => {
    unmount = mount();
    await settle();
    await open(DAILY);
    // The caret never entered the title: a collaborator's change.
    await type("# Saturday\n\nBody.\n");
    await caret(false);
    expect(moves()).toEqual([]);
  });
});

describe("the rule itself", () => {
  const listings = { [FOLDER]: undefined };

  test("every note's title is linked to its name", () => {
    expect(isLinkedTitle(ROADMAP, "# Roadmap\n")).toBe(true);
    expect(isLinkedTitle(`${FOLDER}/untitled-2026-09-25.md`, "# anything\n")).toBe(true);
    expect(isLinkedTitle(DAILY, "# Friday\n")).toBe(true);
    expect(isLinkedTitle(ROADMAP, "No heading\n")).toBe(true);
  });

  test("a name that is an address is never renamed by its heading, nor retitled", () => {
    for (const path of ["index.md", `${FOLDER}/about.md`, "privacy.md", "todo.md", "website/about.md", "website/index.md", "website/layout.html.md", "website/site.css.md"]) {
      expect(isLinkedTitle(path, "# Something else\n")).toBe(false);
    }
    expect(retitled("website/about.md", "website/team.md", "# About us\n")).toBeNull();
    expect(retitled(`${FOLDER}/about.md`, `${FOLDER}/overview.md`, "# about\n")).toBeNull();
    expect(isLinkedTitle(`${FOLDER}/about the move.md`, "# x\n")).toBe(true);
  });

  test("a sort number is kept, and a drawing keeps both extensions", () => {
    expect(
      proposeTitle({ path: `${FOLDER}/01-intro.md`, draft: "# overview\n", listings, sharesWarning: null }),
    ).toEqual({ kind: "rename", name: "01-overview.md", label: "overview" });
    expect(
      proposeTitle({ path: `${FOLDER}/Plan.excalidraw.md`, draft: "# Map\n", listings, sharesWarning: null }),
    ).toEqual({ kind: "rename", name: "Map.excalidraw.md", label: "Map" });
  });

  test("a taken name is found without case, and said in the tree's own words", () => {
    const row = (name: string) => ({
      kind: "file" as const,
      path: `${FOLDER}/${name}`,
      name,
      visibility: "private" as const,
      inherited: "private" as const,
      exception: false,
      readOnly: false,
    });
    const listings = {
      [FOLDER]: {
        path: FOLDER,
        folderDefault: "private" as const,
        truncated: false,
        manifestUsable: true,
        entries: [row("Roadmap.md"), row("Taken.md")],
      },
    };
    const answer = proposeTitle({ path: ROADMAP, draft: "# taken\n", listings, sharesWarning: null });
    expect(answer.kind).toBe("problem");
    const message = (answer as { message: string }).message.replace(/[\u2068\u2069]/g, "");
    expect(message).not.toMatch(/\.md|1-projects/);
    expect(message).toMatch(/already has Taken\. Pick another title/);
    // Changing only the case of its own title is a rename, not a clash.
    expect(proposeTitle({ path: ROADMAP, draft: "# roadmap\n", listings, sharesWarning: null }).kind).toBe("rename");
  });

  test("a slash or a leading dot is refused rather than repaired", () => {
    for (const title of ["a/b", ".hidden"]) {
      const answer = proposeTitle({ path: ROADMAP, draft: `# ${title}\n`, listings, sharesWarning: null });
      expect(answer.kind).toBe("problem");
    }
  });

  test("a title follows every rename, whatever it said before", () => {
    expect(retitled(ROADMAP, `${FOLDER}/Plan.md`, "---\na: 1\n---\n\n# Roadmap\nx\n")).toBe(
      "---\na: 1\n---\n\n# Plan\nx\n",
    );
    expect(retitled(`${FOLDER}/01-intro.md`, `${FOLDER}/01-start.md`, "# intro\n")).toBe("# start\n");
    expect(retitled(DAILY, `${FOLDER}/x.md`, "# Friday\n")).toBe("# x\n");
    // A heading that said the name without its sort number keeps saying it so.
    expect(retitled(`${FOLDER}/01-intro.md`, `${FOLDER}/01-start.md`, "# Welcome\n")).toBe("# start\n");
    expect(retitled(ROADMAP, `${FOLDER}/Plan.md`, "# Plan\n")).toBeNull();
    expect(retitled(ROADMAP, `${FOLDER}/Plan.md`, "no heading\n")).toBeNull();
  });

  test("a title that follows a rename keeps a CRLF note's line ending", () => {
    expect(retitled(ROADMAP, `${FOLDER}/Plan.md`, "# Roadmap\r\nx\r\n")).toBe("# Plan\r\nx\r\n");
  });

  test("on native, only a local edit that moved the title counts as being in it", () => {
    // Typing the title: the rename waits for the keyboard to go away.
    expect(editChangesTitle("# Roadmap\nbody\n", "# Roadmap 2\nbody\n")).toBe(true);
    // Typing in the body, even of a note a collaborator just retitled: the
    // text before this keystroke already carries their title, so it is not
    // this person's, and this device does not rename for it.
    expect(editChangesTitle("# Their title\nbody\n", "# Their title\nbody!\n")).toBe(false);
    expect(editChangesTitle("---\na: 1\n---\n# Roadmap\n", "---\na: 2\n---\n# Roadmap\n")).toBe(false);
  });

  test("a live share holds the name, and says how to change it anyway", () => {
    const answer = proposeTitle({
      path: ROADMAP,
      draft: "# Q4 plan\n",
      listings,
      sharesWarning: "1 person holds a link to this note. Renaming it breaks it — a share follows the path, not the note.",
    });
    expect(answer).toEqual({
      kind: "held",
      message: "1 person holds a link to this note, so the file keeps its name. Use Rename to change it anyway.",
    });
  });
});

describe("a comment on words in the title is not a new title", () => {
  // Commenting wraps the words in anchors (`comments.cjs`). Read as text, that
  // was a title change, and leaving it would have renamed the file after the
  // markers. The title is the words the reader sees.
  const commented = "# <!--c:tvty-->roadmap<!--/c:tvty-->\n\nBody.\n";

  test("a linked note stays linked once its title carries a comment", () => {
    expect(isLinkedTitle("1-projects/roadmap.md", commented)).toBe(true);
  });

  test("adding the comment proposes no rename", () => {
    expect(
      proposeTitle({ path: "1-projects/roadmap.md", draft: commented, listings: { "1-projects": undefined }, sharesWarning: null }),
    ).toEqual({ kind: "same" });
  });

  test("and it does not count as editing the title", () => {
    expect(editChangesTitle("# roadmap\n\nBody.\n", commented)).toBe(false);
  });
});
