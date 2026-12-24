/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { dataWith, mountConsole } from "./fixtures";

/**
 * **OVER A NOTE, THE PHONE HAS ONE BAR, AND IT IS AT THE TOP** (Quiet, approved
 * by the owner 2026-12-22): ‹ and the folder, Share, •••. The foot held Share,
 * Move and New note; Share is on the bar, and the other two are rows in •••.
 * Folders and every list keep their search field and New note.
 *
 * SABOTAGE: `consoleBottomBar` ignoring `noteOpen` fails the first; `shareInBar`
 * dropped from the sheet fails the second; `onNewNote` not passed fails the third.
 */
describe("the phone's one bar over a note", () => {
  test("nothing is drawn at the foot of a note", () => {
    const app = mountConsole(dataWith());
    expect(app.find("note-share")).not.toBeNull();
    expect(app.find("note-actions")).not.toBeNull();
    expect(app.find("notes-bar-search")).toBeNull();
    expect(app.find("notes-bar-compose")).toBeNull();
  });

  test("Share opens the share dialog for the note on screen, and ••• does not repeat it", () => {
    const app = mountConsole(dataWith());
    app.press(app.find("note-share"));
    expect(document.body.querySelector('[aria-label="Share plan.md"]')).not.toBeNull();
  });

  test("New note is the first row of •••", () => {
    const app = mountConsole(dataWith());
    app.press(app.find("note-actions"));
    const first = document.body.querySelector('[data-testid^="note-action-"]');
    expect(first?.textContent).toBe("New note");
    expect(document.body.querySelector('[data-testid="note-action-share"]')).toBeNull();
  });

  test("a folder keeps the search field and New note, without a microphone", () => {
    const app = mountConsole(dataWith({}, { kind: "folder", path: "1-projects", name: "1-projects" }));
    expect(app.find("notes-bar-search")).not.toBeNull();
    expect(app.find("notes-bar-compose")).not.toBeNull();
    expect(app.find2("Search by voice")).toBeNull();
  });

  // SABOTAGE: `ConsoleFrame` passing no `onSearch` leaves an open note with no way to search.
  test("Search is one of its rows, and opens search over the note", () => {
    const app = mountConsole(dataWith());
    expect(app.find("palette-input")).toBeNull();
    app.press(app.find("note-actions"));
    app.press(document.body.querySelector('[data-testid="note-action-search"]'));
    expect(app.find("palette-input")).not.toBeNull();
  });

  test("somebody who may only read is told so, and offered neither Share nor New note", () => {
    const app = mountConsole(dataWith({ canEdit: false, canShare: false }));
    expect(app.find("note-says")?.textContent ?? app.find("sync-pill")?.textContent).toBe("View only");
    expect(app.find("note-share")).toBeNull();
    app.press(app.find("note-actions"));
    expect(document.body.querySelector('[data-testid="note-action-new"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="note-action-copy-text"]')).not.toBeNull();
  });
});
