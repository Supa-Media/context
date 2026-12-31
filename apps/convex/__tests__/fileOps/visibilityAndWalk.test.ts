import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { type FileStore, listFolder } from "../../functions/lib/fileOps";
import { PRIVACY_KEY, parsePrivacyManifest } from "../../functions/lib/privacy";
import { gatewayInternals } from "../gatewayFormat.helpers";
import { type MemoryStore } from "../storeStub.helpers";
import { bucket, shareProjects, names } from "./fixtures.helpers";
import { type KeyedBucket, withTreeListing } from "../keyedFixture.fileops2.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";
import { withTreeOf } from "../storeStub.helpers";

describe("changing visibility goes through the manifest", () => {
  const gateway = gatewayInternals();

  test("the manifest it writes is one the gateway itself accepts", async () => {
    const store = bucket();
    await shareProjects(store);
    const parsed = gateway.parsePrivacyManifest(store.snapshot()[PRIVACY_KEY]);
    expect(parsed.rules.find((rule) => rule.prefix === "1-projects")?.vis).toBe("team");
    expect(parsed.overrides.get("1-projects/pay.md")).toBe("private");
  });

  test("and the gateway then hides the note from a team client", async () => {
    const store = bucket();
    await shareProjects(store);
    const parsed = gateway.parsePrivacyManifest(store.snapshot()[PRIVACY_KEY]);
    expect(
      gateway.canSee("1-projects/pay.md", "team", parsed.rules, parsed.overrides),
    ).toBe(false);
    expect(
      gateway.canSee("1-projects/context-lc.md", "team", parsed.rules, parsed.overrides),
    ).toBe(true);
  });

  test("setting a note back to its folder default removes the exception", async () => {
    const store = bucket();
    await shareProjects(store);
    const result = await setVisibility(store, {
      path: "1-projects/pay.md",
      visibility: "team",
      clearance: clearanceOf("private"),
    });
    expect(result.exception).toBe(false);
    const parsed = parsePrivacyManifest(store.snapshot()[PRIVACY_KEY]);
    expect(parsed.overrides.has("1-projects/pay.md")).toBe(false);
  });

  test("a redundant exception is never written in the first place", async () => {
    const store = bucket();
    await setVisibility(store, {
      path: "2-areas/health.md",
      visibility: "private",
      clearance: clearanceOf("private"),
    });
    const parsed = parsePrivacyManifest(store.snapshot()[PRIVACY_KEY]);
    expect(parsed.overrides.size).toBe(0);
  });

  test("the prose around the managed block is preserved", async () => {
    const store = bucket();
    await shareProjects(store);
    const text = store.snapshot()[PRIVACY_KEY];
    expect(text).toContain("# Access map");
    expect(text).toContain("role: privacy-manifest");
  });

  test("a folder default is visible on the folder, and every unexceptional note follows it", async () => {
    const store = bucket();
    await setFolderVisibility(store, {
      path: "2-areas",
      visibility: "team",
      clearance: clearanceOf("private"),
    });
    const listing = await listFolder(store, { path: "2-areas", clearance: clearanceOf("private") });
    expect(listing.folderDefault).toBe("team");
    expect(listing.entries.every((entry) => entry.exception === false)).toBe(true);
    expect(names(await listFolder(store, { path: "2-areas", clearance: clearanceOf("team") }).then((l) => l.entries))).toContain(
      "health.md",
    );
  });

  /**
   * The manifest is the one file the console, the gateway and Obsidian all
   * rewrite. A lost update here is not a lost paragraph — it is a note that was
   * meant to be private and is not.
   */
});

/**
 * REPAIRING A BROKEN privacy.md.
 *
 * The tests above establish that a manifest which does not parse fails closed
 * and that every write to it is refused — which, before `resetPrivacyManifest`,
 * meant a bucket in that state had no way out through this product at all. The
 * gateway is no help either: `write_note` answers "that path is reserved" for
 * `privacy.md`, and `set_folder_visibility` answers "privacy.md is required
 * before folder visibility can be changed". So the console told people to do
 * something neither of its two write paths permits.
 *
 * What follows is the repair, and the four properties that keep it from being
 * a way to flatten somebody's access map: it refuses a manifest that parses, it
 * writes every folder private, it needs owner clearance, and it keeps the file
 * it replaced.
 */
/* -------------------------------------------------------------------------- */
/*                  guards nobody had checked, and one honest comment          */
/* -------------------------------------------------------------------------- */

describe("a walk that says it is truncated and offers nowhere to go", () => {
  /**
   * `truncated` and `cursor` are read from two independent XML tags — see
   * `readTag` in `apps/mcp/src/store/s3.js`, which sets `IsTruncated` from one
   * element and `NextContinuationToken` from another and never checks that
   * they agree. A response carrying the first without the second therefore
   * reaches this module as `{ truncated: true, cursor: undefined }`, and every
   * walk in `fileOps.ts` read that as "finished": `!listing.truncated ||
   * !listing.cursor` is true, so the three walks that refuse broke *and set
   * `complete`*, and the two that report a short listing reported none.
   *
   * That is the row-83 defect reachable a second way. An incomplete walk read
   * as complete is what would let a rule be dropped that was hiding a note
   * the walk never saw.
   *
   * The endpoint is the customer's own, so this is not cross-tenant; it is
   * their own bucket, on a provider or proxy that answers slightly wrong,
   * publishing their own private notes. "Only a nonconforming store does this"
   * is the reasoning that put the bug here, and B2, Wasabi, MinIO and whatever
   * somebody points a self-hosted gateway at are all in scope.
   */
  function stalling(k: KeyedBucket): FileStore {
    return withTreeListing(k, (list) => async (options) => ({
      ...((await list(options)) as object),
      truncated: true,
      cursor: undefined,
    }));
  }

  /** The same stall over a plain bucket, for the cases that still run on one. */
  function stallingPlain(store: MemoryStore & FileStore): FileStore {
    return withTreeOf({
      ...store,
      list: async (options) => ({
        ...(await store.list(options)),
        truncated: true,
        cursor: undefined,
      }),
    });
  }

  test("a listing that could not finish says so", async () => {
    const store = bucket();
    await shareProjects(store);

    const listing = await listFolder(stallingPlain(store), { path: "1-projects", clearance: clearanceOf("team") });

    // A floor is never printed as a total — the rule the note census follows.
    expect(listing.truncated).toBe(true);
  });

});

