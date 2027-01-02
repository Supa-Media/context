/**
 * @jest-environment jsdom
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act } from "react";
import { dataWith, emptyEditor, FILE, mountConsole, NOTE } from "./fixtures";

/**
 * **"We should be able to rename a note from the note header itself. Very
 * frustrating to have to go through multiple steps to rename a note"**
 * (owner, 2026-10-14).
 *
 * A note with no title of its own shows its name above the body as a field, the
 * way Obsidian's inline title is. It renames through `rename`, the dialog's own
 * path; `noteName.test.ts` holds the arithmetic.
 */

/** A note named by nothing but its file: no front matter title, no `# H1`. */
const BARE = "Just a first paragraph, no heading.\n";
const HEADED = "# plan\n\nThe body.\n";

function withText(text: string, over: Parameters<typeof dataWith>[0] = {}) {
  return dataWith({
    editor: { ...emptyEditor, status: "clean", path: NOTE, baseline: text, draft: text },
    ...over,
  });
}

const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

function type(input: HTMLInputElement, value: string) {
  act(() => {
    input.focus();
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function key(input: HTMLInputElement, name: string) {
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  });
}

function leave(input: HTMLInputElement) {
  act(() => input.blur());
}

describe("the bar over a note is a path of folders, and the name is the page's", () => {
  /*
    The path ended in the note's name as a field until 2026-12-22 (Quiet): the
    name was then on the tab, on the path and on the page. It is the page's
    title now, and ••• → Rename for a note whose title is its own heading.
  */
  test("no name on the path, and the folders before it are still the way up", () => {
    const app = mountConsole(withText(FILE), 1440);
    expect(app.find("breadcrumb-leaf-name")).toBeNull();
    expect(app.container.querySelector('[aria-label="Open 1-projects"]')).not.toBeNull();
  });

  test("••• on the bar offers Rename to whoever may edit, and to nobody else", () => {
    const editor = mountConsole(withText(HEADED), 1440);
    editor.press(editor.find("note-actions"));
    expect(document.body.querySelector('[data-testid="note-action-rename"]')).not.toBeNull();
  });

  test("somebody who may not edit is offered no Rename", () => {
    const reader = mountConsole(withText(HEADED, { canEdit: false }), 1440);
    reader.press(reader.find("note-actions"));
    expect(document.body.querySelector('[data-testid="note-action-copy-text"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="note-action-rename"]')).toBeNull();
  });
});

describe("the name above the body is a field", () => {
  test("Escape puts the name back and renames nothing", () => {
    const rename = jest.fn();
    const app = mountConsole(withText(BARE, { rename }), 1440);
    const field = app.find("note-inline-title") as HTMLInputElement;
    type(field, "Roadmap");
    key(field, "Escape");
    leave(field);
    expect(rename).not.toHaveBeenCalled();
    expect(field.value).toBe("plan");
  });

  test("leaving it unchanged, or empty, renames nothing", () => {
    const rename = jest.fn();
    const app = mountConsole(withText(BARE, { rename }), 1440);
    const field = app.find("note-inline-title") as HTMLInputElement;
    type(field, "plan");
    leave(field);
    type(field, "   ");
    leave(field);
    expect(rename).not.toHaveBeenCalled();
    expect(field.value).toBe("plan");
  });
});

describe("a note with no title of its own shows its name above the body", () => {
  test("on a pointer layout, as a field that renames the note", () => {
    const rename = jest.fn();
    const app = mountConsole(withText(BARE, { rename }), 1440);
    const title = app.find("note-inline-title") as HTMLInputElement | null;
    expect(title).not.toBeNull();
    expect(title!.value).toBe("plan");
    type(title!, "Thinking about community");
    leave(title!);
    expect(rename).toHaveBeenCalledWith(NOTE, "Thinking about community.md");
  });

  test("on a phone too", () => {
    const rename = jest.fn();
    const app = mountConsole(withText(BARE, { rename }), 390);
    const title = app.find("note-inline-title") as HTMLInputElement | null;
    expect(title).not.toBeNull();
    expect(title!.tagName).toBe("INPUT");
    type(title!, "Weekly sync");
    leave(title!);
    expect(rename).toHaveBeenCalledWith(NOTE, "Weekly sync.md");
  });

  test("a note whose heading names it keeps the heading as its title, with no second one", () => {
    const app = mountConsole(withText(HEADED), 1440);
    expect(app.find("note-inline-title")).toBeNull();
  });

  test.each([390, 1440])("a note with a title and its own opening heading draws one header (%i)", (width) => {
    const app = mountConsole(withText("---\ntitle: The plan\n---\n\n# The plan (PLAN-7)\n\nThe body.\n"), width);
    expect(app.find("note-inline-title")).toBeNull();
  });

  test("a note titled in its front matter keeps that title as text on a phone", () => {
    const app = mountConsole(withText(FILE), 390);
    const title = app.find("note-inline-title");
    expect(title).not.toBeNull();
    expect(title!.tagName).not.toBe("INPUT");
    expect(title!.textContent).toBe("The storage binding");
  });
});
