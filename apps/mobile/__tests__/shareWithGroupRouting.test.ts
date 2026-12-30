/**
 * SHARING A FOLDER WITH A GROUP GOES TO THE FOLDER ACTION.
 *
 * The bug, as an owner met it: open a folder in the console, press Share, pick
 * a group, and get
 *
 *   "Only markdown notes can have their own visibility. Set the folder's
 *    default instead."
 *
 * The sheet knew it was looking at a folder — it has taken `entryKind` since
 * folders were considered — and `shareWithGroup` threw the kind away and called
 * `setNoteGroup` for everything. `setNoteGroup` runs `fileOps.setVisibility`,
 * which refuses a path that is not `.md`, so the refusal came from the very
 * bottom of the stack with advice that could not be followed: the control that
 * sets a folder's default takes the two tiers and has no way to say a name.
 *
 * The legacy hook still needs the correct action for each kind. The console
 * no longer offers a picker for new workspace groups, so both entry points
 * are checked for accidental reintroduction of the old callback.
 */

import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CONSOLE = join(__dirname, "..", "features", "console");

function read(...parts: string[]): string {
  return readFileSync(join(CONSOLE, ...parts), "utf8");
}

/** Comments are stripped so a call site quoted in prose cannot pass for one. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

describe("the share dialog's group callback carries what it is sharing", () => {
  test("the browser contract takes a kind", () => {
    const source = stripComments(read("files", "browser", "contract.ts"));
    expect(source).toMatch(
      /shareWithGroup:\s*\(\s*path:\s*string,\s*kind:\s*"file"\s*\|\s*"folder",\s*group:\s*string\s*\)/,
    );
  });

  /**
   * The self-test for the matcher above: the shape it refuses is the shape the
   * bug had, so a regex that matched anything would be caught here rather than
   * silently passing the real file.
   */
  test("and the matcher would not accept the shape the bug had", () => {
    const buggy = 'shareWithGroup: (path: string, group: string) => void;';
    expect(buggy).not.toMatch(
      /shareWithGroup:\s*\(\s*path:\s*string,\s*kind:\s*"file"\s*\|\s*"folder",\s*group:\s*string\s*\)/,
    );
  });

  test("the hook routes a folder to the folder action and a note to the note one", () => {
    const source = stripComments(read("files", "fileBrowser", "useShareScope.ts"));
    const start = source.indexOf("const shareWithGroup = useCallback(");
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf("}, [", start));

    expect(body).toContain('kind === "folder"');
    expect(body).toContain("setFolderGroupAction");
    expect(body).toContain("setNoteGroupAction");
  });

  test("neither console share entry point offers new group grants", () => {
    for (const parts of [["panes", "browsePane", "BrowseShareDialog.tsx"], ["layout", "barDialogs.tsx"]]) {
      const source = stripComments(read(...parts));
      expect(source).not.toMatch(/\b(?:shareWithGroup|onShareWithGroup|onCreateGroup)\b/);
    }
  });
});
