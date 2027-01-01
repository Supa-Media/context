import { vi } from "vitest";
import type { TestConvex } from "./fixtures.helpers";

/** Every change of who a group chat's home names, told to where the home is held (`functions/lib/chatHomes/tell.ts`). */
export async function homeTold(t: TestConvex): Promise<void> {
  await vi.waitFor(async () => {
    const owed = await t.run(async (ctx) => (await ctx.db.query("accessTakeAways").collect()).filter((job) => job.kind === "home"));
    if (owed.length > 0) throw new Error("a home is still to be told");
  }, { timeout: 10_000, interval: 5 });
}
