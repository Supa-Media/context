/**
 * What the Rust desktop app may keep a picture of.
 *
 * Every row but those of the first test is something that must never be on the disk as a
 * picture. Sabotage record: dropping any one condition from `mayPicture` fails
 * the row that names it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "@jest/globals";
import { forgetLastLook } from "../features/console/lastLook/forgetLastLook";
import { mayPicture, type OnScreen } from "../features/console/lastLook/lastLook";

const note: OnScreen = {
  selected: { kind: "file", path: "a.md" },
  opening: null,
  editor: { path: "a.md", encrypted: false, status: "clean" },
  comms: false,
  aside: false,
};

const at = (path: string): Partial<OnScreen> => ({ selected: { kind: "file", path }, editor: { ...note.editor, path } });

describe("a picture of the window", () => {
  test("a note that is drawn and saved", () => {
    expect(mayPicture(note)).toBe(true);
    expect(mayPicture({ ...note, editor: { ...note.editor, status: "saved" } })).toBe(true);
    expect(mayPicture({ ...note, ...at("areas/email/plan.md") })).toBe(true);
  });

  test.each<[string, Partial<OnScreen>]>([
    ["nothing chosen, or still loading", { selected: null }],
    ["another note on its way", { opening: "b.md" }],
    ["a locked or unlocked encrypted note", { editor: { ...note.editor, encrypted: true } }],
    ["a folder, which can hold typing and an area's mail", { selected: { kind: "folder", path: "" }, editor: { path: null, encrypted: false, status: "empty" } }],
    ["a note the editor has not drawn", { editor: { ...note.editor, path: "b.md" } }],
    ["typing that is not saved", { editor: { ...note.editor, status: "dirty" } }],
    ["an area's mail, opened as the note it is", at("areas/ops/mail/ada.md")],
    ["mail at the top", at("mail/ada.md")],
    ["a chat or an email", { comms: true }],
    ["Tex, the vault or a meeting in the right panel", { aside: true }],
    ["a kind of page nobody has added", { selected: { kind: "vault", path: "a.md" } }],
  ])("not %s", (_, change) => {
    expect(mayPicture({ ...note, ...change })).toBe(false);
  });
});

describe("nobody signed in", () => {
  const held = globalThis as { window?: { desktop?: unknown } };
  const before = held.window;
  afterEach(() => {
    if (before === undefined) delete held.window;
    else held.window = before;
  });

  test("the root layout has the picture deleted, whichever way the session ended", () => {
    const layout = readFileSync(join(__dirname, "../app/_layout.tsx"), "utf8");
    expect(layout).toMatch(/if \(isLoading \|\| isAuthenticated\) return;\s+noteNobodySignedIn\(\);[^}]*forgetLastLook\(\);/);
  });

  test("a desktop app that keeps none, and a browser, are asked nothing", () => {
    expect(() => forgetLastLook()).not.toThrow();
  });
});
