import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import { asUser, captureError } from "../fixtures.helpers";
import { fixture } from "./fixtures.helpers";

describe("only an owner changes the bots folder's daily total", { timeout: 60_000 }, () => {
  test("an editor cannot write bots/about.md through equivalent paths; an owner can", async () => {
    const f = await fixture();
    for (const path of ["bots/about.md", "/bots/about.md", "bots//about.md", "bots/about.md/", " /bots/about.md"]) {
      const error = await captureError(() =>
        asUser(f.t, f.editor).action(api.functions.files.writeNote, {
          workspaceId: f.workspaceId,
          path,
          text: "---\ndaily_total: 100\n---\n",
        }),
      );
      expect(String((error as { message?: string }).message ?? error)).toMatch(/only a workspace owner/i);
    }
    const wrote = await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: "bots/about.md",
      text: "---\ndaily_total: 30\n---\n",
    });
    expect(wrote.kind).toBe("written");
    for (const call of [
      () => asUser(f.t, f.editor).action(api.functions.files.moveEntry, { workspaceId: f.workspaceId, from: "bots/about.md", to: "notes/moved.md" }),
      () => asUser(f.t, f.editor).action(api.functions.files.copyEntry, { workspaceId: f.workspaceId, from: "notes/any.md", to: "bots/about.md" }),
      () => asUser(f.t, f.editor).action(api.functions.files.archiveEntry, { workspaceId: f.workspaceId, path: "bots/about.md" }),
      () => asUser(f.t, f.editor).action(api.functions.files.trashEntry, { workspaceId: f.workspaceId, path: "bots/about.md" }),
    ]) {
      const error = await captureError(call);
      expect(String((error as { message?: string }).message ?? error)).toMatch(/only a workspace owner/i);
    }
  });
});
