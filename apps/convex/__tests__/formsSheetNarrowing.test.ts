/**
 * A form's new answers sheet is the owners' alone on every road that creates one, and a failure to make it so never
 * leaves it at its folder's tier (`docs/decisions/forms/answers-sheet.md`). The sheet is narrowed inside
 * `ensureFormResponseFiles`, before its bytes land, so a console save and an Obsidian plugin's `vault.create` (both
 * `executeOperation`'s `write`) get it alike.
 *
 * Its own file because it replaces `setAccessRow` with a copy that can be told to fail once.
 */

import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { asUser } from "./fixtures.helpers";
import { FORM_BLOCK, RESPONSES, bodyOf, fixture, rewriteForm } from "./keyedFixture.forms.helpers";

const failing = vi.hoisted(() => ({ sheetChanges: 0 }));

vi.mock("../functions/lib/nodes/setAccess", async (importOriginal) => {
  const original = await importOriginal<typeof import("../functions/lib/nodes/setAccess")>();
  return {
    ...original,
    setAccessRow: async (...args: Parameters<typeof original.setAccessRow>) => {
      // A tier change on an answers sheet fails while the count lasts: the database refused it, or the call broke.
      if (args[1].path.endsWith(".csv") && failing.sheetChanges > 0) {
        failing.sheetChanges -= 1;
        throw new Error("narrowing failed");
      }
      return await original.setAccessRow(...args);
    },
  };
});

describe("a new answers sheet is the owners' alone on every road", { timeout: 60_000 }, () => {
  const SHEET = "1-projects/feedback/answers.csv";
  const withSheet = (text: string) => text.replace(`responses: ${RESPONSES}`, `responses: ${SHEET}`);

  // Pass 21 F-C2: the sheet was written at its folder's tier and narrowed after; a failed narrowing left it there,
  // and the retry found it already made, so nothing narrowed it again.
  test("narrowing fails once: no member ever reads the sheet, and the retry leaves it owners-only", async () => {
    const f = await fixture();
    const read = (who: typeof f.owner) =>
      asUser(f.t, who).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: SHEET });

    failing.sheetChanges = 1;
    await rewriteForm(f, withSheet(FORM_BLOCK)).catch(() => {});
    await expect(read(f.member)).rejects.toThrow();

    await rewriteForm(f, withSheet(FORM_BLOCK));
    expect((await bodyOf(f, SHEET))?.startsWith("Id,By,At")).toBe(true);
    await expect(read(f.member)).rejects.toThrow();
    await expect(read(f.owner)).resolves.toMatchObject({ path: SHEET });
  });

  // Pass 21 F-C3: a plugin's save runs the same `write` with no console step after it, so it never narrowed.
  test("an Obsidian plugin's vault.create of a form in a team folder makes an owners-only sheet", async () => {
    const f = await fixture();
    const note = "1-projects/plugin-form.md";
    // Exactly what `executePluginRequest` sends for `vault.create` (`toStorageOperation`).
    await f.t.action(internal.functions.files.runFileOperation, {
      workspaceId: f.workspaceId,
      scope: "private",
      operation: { kind: "write", path: note, text: withSheet(FORM_BLOCK) },
    });
    expect((await bodyOf(f, SHEET))?.startsWith("Id,By,At")).toBe(true);
    await expect(
      asUser(f.t, f.member).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: SHEET }),
    ).rejects.toThrow();
    await expect(
      asUser(f.t, f.owner).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: SHEET }),
    ).resolves.toMatchObject({ path: SHEET });
  });
});
