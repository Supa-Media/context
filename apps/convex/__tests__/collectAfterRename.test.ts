/** A public form's answer finds the form's note where it is now, as the link's reads do (`lib/shares/objectEntry.ts`). */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { TURNSTILE_SECRET_ENV_VAR } from "../functions/lib/turnstile";
import { asUser, captureError, errorCode } from "./fixtures.helpers";
import { objectMoved } from "./rowEdits.helpers";
import { FORM_NOTE, FORM_BODY, fixture, link, answer, responsesFile } from "./collectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env[TURNSTILE_SECRET_ENV_VAR];
});

describe("a form whose note was renamed after its link was made", () => {
  // Sabotage: submit at the path the link was made on and this fails.
  test("an answer lands when the form's note was renamed after the link was made", async () => {
    const f = await fixture();
    const { token } = await link(f, "collect");
    await objectMoved(f.t, f.workspaceId, f.owner, FORM_NOTE, "1-projects/intake/questions.md");
    await answer(f, token);
    expect(await responsesFile(f)).toContain("Jordan");
  });

  // By the note's id alone: the ledger of moves is emptied. Sabotage: drop `objectEntry` from `collectTarget` and this fails.
  test("an answer follows the form by its note's id, and lands nowhere once that note is gone", async () => {
    const f = await fixture();
    const { token, shareId } = await link(f, "collect");
    await vi.waitFor(async () => expect((await f.t.run(async (ctx) => await ctx.db.get(shareId)))?.entryNoteId).toBeDefined());
    await objectMoved(f.t, f.workspaceId, f.owner, FORM_NOTE, "1-projects/intake/questions.md");
    await f.t.run(async (ctx) => {
      for (const row of await ctx.db.query("forwardingEntries").collect()) await ctx.db.delete(row._id);
    });
    await answer(f, token);
    expect(await responsesFile(f)).toContain("Jordan");

    // Another form at the old path is another note: the link that named the first may not write through it.
    await asUser(f.t, f.owner).action(api.functions.files.writeNote, { workspaceId: f.workspaceId, path: FORM_NOTE, text: FORM_BODY });
    await f.t.run(async (ctx) => {
      for (const row of await ctx.db.query("nodes").collect()) if (row.path === "1-projects/intake/questions.md") await ctx.db.patch(row._id, { goneAt: 2 });
    });
    expect(errorCode(await captureError(() => answer(f, token, [{ field: "who", value: "Riley" }])))).toBe("LINK_NOT_COLLECTING");
    expect(await responsesFile(f)).not.toContain("Riley");
  });
});
