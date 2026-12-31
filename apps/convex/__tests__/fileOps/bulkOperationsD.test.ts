import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { listFolder } from "../../functions/lib/fileOps";
import { bucket, names, shareProjects } from "./fixtures.helpers";
import { type KeyedBucket } from "../keyedFixture.fileops2.helpers";
import { setFolderVisibility } from "../seededRules.helpers";
import { rowRulesIn } from "./keyedFixture.fileops1.helpers";

/** The rules the keyed workspace's rows give, as `prefix: visibility` lines (exceptions included). */
async function ruleLines(k: KeyedBucket): Promise<string[]> {
  const { rules, overrides } = await rowRulesIn(k.t, k.ws);
  return [...rules.map((rule) => `${rule.prefix}: ${rule.vis}`), ...[...overrides].map(([path, vis]) => `${path}: ${vis}`)];
}

describe('a bulk operation acts only on what the caller can see', () => {

  /**
   * `folderVisibleAtScope` unhides a folder for a nested `team` rule. It must
   * check the visibility, not merely the prefix: a private folder whose only
   * nested rule is *also* private would otherwise appear in a team caller's
   * root listing, which is the name of a folder they were never shown.
   */
  test("a nested private rule does not unhide the folder above it", async () => {
    const store = bucket();
    await shareProjects(store);
    store.seed("3-resources/deep/a.md", "# A\n");
    await setFolderVisibility(store, {
      path: "3-resources/deep",
      visibility: "private",
      clearance: clearanceOf("private"),
    });

    const root = await listFolder(store, { path: "", clearance: clearanceOf("team") });
    expect(names(root.entries)).not.toContain("3-resources");
    // The control: the same shape with a `team` rule does unhide it.
    await setFolderVisibility(store, {
      path: "3-resources/deep",
      visibility: "team",
      clearance: clearanceOf("private"),
    });
    const shared = await listFolder(store, { path: "", clearance: clearanceOf("team") });
    expect(names(shared.entries)).toContain("3-resources");
  });
});

