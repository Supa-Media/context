import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import { asUser, captureError } from "../fixtures.helpers";
import { fixture } from "./fixtures.helpers";

/** The bots folder holds the workspace's daily total (`lib/filesFns/botsTotalGuard.ts`). */
describe("only an owner removes the bots folder", { timeout: 60_000 }, () => {
  test("an editor cannot, however the path is spelled; an owner can", async () => {
    const f = await fixture();
    for (const path of ["bots", "/bots", "bots/", " /bots"]) {
      const error = await captureError(() => asUser(f.t, f.editor).action(api.functions.folders.removeNewFolder, { workspaceId: f.workspaceId, path }));
      expect(String((error as { message?: string }).message ?? error)).toMatch(/only a workspace owner/i);
    }
    // The owner passes the guard, and is refused only for the folder not being there.
    const owner = await captureError(() => asUser(f.t, f.owner).action(api.functions.folders.removeNewFolder, { workspaceId: f.workspaceId, path: "bots" })).catch(() => null);
    expect(String((owner as { message?: string } | null)?.message ?? "")).not.toMatch(/only a workspace owner/i);
  });
});
