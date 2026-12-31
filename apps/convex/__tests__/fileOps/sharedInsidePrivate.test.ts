import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { treeView } from "../../functions/lib/fileOps/walk";
import { listFolder } from "../../functions/lib/fileOps";
import { shareProjects, names } from "./fixtures.helpers";
import { keyedBucket, PARA_SEEDS } from "./keyedFixture.fileops1.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";

/** What the tree draws of a private folder with something shared inside it. */
describe("a folder opened inside a closed one", () => {
  /**
   * A nested `team` rule has to unhide its ancestors for the same reason a
   * nested `team` exception does. Only the exceptions were scanned, so an
   * owner who shared one subfolder out of a private parent got something
   * readable by direct path and absent from the tree — the root listing came
   * back empty. The trailing slash is load-bearing here too.
   */
  test("a shared subfolder of a private folder is reachable from the root", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await f.store.put("2-areas/shared/plan.md", "# Plan\n");
    await f.store.put("2-areas/sha/secret.md", "# Secret\n");
    await setFolderVisibility(f.store, {
      path: "2-areas/shared",
      visibility: "team",
      clearance: clearanceOf("private"),
    });

    const root = await listFolder(treeView(f.store), { path: "", clearance: clearanceOf("team") });
    expect(names(root.entries)).toContain("2-areas");

    const areas = await listFolder(treeView(f.store), { path: "2-areas", clearance: clearanceOf("team") });
    expect(names(areas.entries)).toContain("shared");
    // The prefix boundary: `2-areas/sha` is not unhidden by `2-areas/shared`.
    expect(names(areas.entries)).not.toContain("sha");
    // ...and nothing private inside the parent came with it.
    expect(names(areas.entries)).not.toContain("health.md");
  });

  test("a team exception unhides its own folder and not a name it prefixes", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await f.store.put("2-areas/finance/public.md", "# Public\n");
    await f.store.put("2-areas/fin/secret.md", "# Secret\n");
    await setVisibility(f.store, {
      path: "2-areas/finance/public.md",
      visibility: "team",
      clearance: clearanceOf("private"),
    });

    const listing = await listFolder(treeView(f.store), { path: "2-areas", clearance: clearanceOf("team") });
    expect(names(listing.entries)).toContain("finance");
    expect(names(listing.entries)).not.toContain("fin");
  });
});
