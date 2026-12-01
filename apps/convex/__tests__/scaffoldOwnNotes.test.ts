/**
 * A new account's bucket is laid out although Context wrote its own notes there first.
 *
 * Every workspace is keyed, so any note lists at the root as the one prefix `notes/`. A new account gets the
 * `activity.md` log and Tex's first notes within seconds, while its first check still waits out the new key, and the
 * layout used to read `notes/` as somebody's context and write nothing: every sign-up had no folders (2026-12-01).
 * `hasExistingContext` now leaves out the keys Context wrote itself (`ownKeys`, from `productNoteKeys`), and a single
 * note of the person's still refuses.
 *
 * Sabotage (checked): skip the `notes/` branch in `hasExistingContext` and the first case fails.
 */

import { describe, expect, test } from "vitest";
import { hasExistingContext } from "../functions/lib/scaffold/detect";
import { scaffoldContext } from "../functions/lib/scaffold/run";
import type { ScaffoldStore } from "../functions/lib/scaffold/store";

/** A keyed bucket: `raw` holds its keys; writes land in `raw` under the name they were given. */
function keyedStore(raw: string[]): ScaffoldStore & { raw: string[] } {
  const object = (body: string) => ({
    etag: "e",
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer,
  });
  const store = {
    raw,
    get: async (key: string) => (raw.includes(key) ? object("x") : null),
    put: async (key: string) => {
      raw.push(key);
      return { etag: "e" };
    },
    list: async ({ prefix = "", delimiter }: { prefix?: string; delimiter?: string } = {}) => {
      const under = raw.filter((key) => key.startsWith(prefix)).sort();
      if (delimiter === undefined) return { objects: under.map((key) => ({ key })) };
      const objects: { key: string }[] = [];
      const prefixes = new Set<string>();
      for (const key of under) {
        const rest = key.slice(prefix.length);
        const cut = rest.indexOf(delimiter);
        if (cut < 0) objects.push({ key });
        else prefixes.add(`${prefix}${rest.slice(0, cut + 1)}`);
      }
      return { objects, delimitedPrefixes: [...prefixes] };
    },
  };
  return store as unknown as ScaffoldStore & { raw: string[] };
}

const ACTIVITY = "notes/n-activity.md";
const TEX_ABOUT = "notes/n-tex-about.md";

describe("a new account's first layout", () => {
  test("is written over the activity log and Tex's first notes", async () => {
    const store = keyedStore([ACTIVITY, TEX_ABOUT, ".context/probes/x"]);
    const ownKeys = new Set([ACTIVITY, TEX_ABOUT]);
    expect(await hasExistingContext(store, { ownKeys })).toBe(false);

    const result = await scaffoldContext(store, { structureTemplate: "para", ownKeys });
    expect(result.reason).toBe("created");
    expect(store.raw).toEqual(expect.arrayContaining(["inbox/about.md", "projects/about.md", "archive/about.md"]));
  });

  test("without the keys, the same bucket is somebody's context, as before", async () => {
    const store = keyedStore([ACTIVITY, TEX_ABOUT]);
    expect(await hasExistingContext(store)).toBe(true);
    const result = await scaffoldContext(store, { structureTemplate: "para" });
    expect(result.reason).toBe("existing-context");
  });

  test("one note of the person's still refuses it", async () => {
    const store = keyedStore([ACTIVITY, TEX_ABOUT, "notes/n-theirs.md"]);
    const before = [...store.raw];
    const result = await scaffoldContext(store, { structureTemplate: "para", ownKeys: new Set([ACTIVITY, TEX_ABOUT]) });
    expect(result.reason).toBe("existing-context");
    expect(store.raw).toEqual(before);
  });

  test("never touches a note already at a folder's path, and a second run changes nothing", async () => {
    const ownKeys = new Set([ACTIVITY, TEX_ABOUT]);
    const theirs = keyedStore([ACTIVITY, TEX_ABOUT, "inbox/about.md"]);
    const before = [...theirs.raw];
    expect((await scaffoldContext(theirs, { structureTemplate: "para", ownKeys })).reason).toBe("existing-context");
    expect(theirs.raw).toEqual(before);

    const fresh = keyedStore([ACTIVITY, TEX_ABOUT]);
    expect((await scaffoldContext(fresh, { structureTemplate: "para", ownKeys })).reason).toBe("created");
    const laidOut = [...fresh.raw];
    const again = await scaffoldContext(fresh, { structureTemplate: "para", ownKeys });
    expect(again.written).toEqual([]);
    expect(fresh.raw).toEqual(laidOut);
  });

  test("passes over Tex's note copies under tex/ by their exact keys, and nothing else there", async () => {
    const texKey = "tex/person:w1/notes/n-1.md";
    const ownKeys = new Set([ACTIVITY, texKey, "activity.md"]);
    const store = keyedStore([ACTIVITY, texKey, "activity.md"]);
    expect(await hasExistingContext(store, { ownKeys })).toBe(false);

    const mixed = keyedStore([ACTIVITY, texKey, "tex/person:w1/notes/n-2.md"]);
    expect(await hasExistingContext(mixed, { ownKeys })).toBe(true);
    const foreignTop = keyedStore([ACTIVITY, "tex.md"]);
    expect(await hasExistingContext(foreignTop, { ownKeys })).toBe(true);
  });

  test("says which key made the bucket somebody's", async () => {
    const seen: string[] = [];
    const store = keyedStore([ACTIVITY, "notes/n-theirs.md"]);
    await hasExistingContext(store, { ownKeys: new Set([ACTIVITY]), witness: (what) => seen.push(what) });
    expect(seen[0]).toBe("notes/n-theirs.md");
  });

  test("a rendered privacy.md is not a file, and a real one in the bucket still refuses", async () => {
    const ownKeys = new Set([ACTIVITY]);
    const rendered = keyedStore([ACTIVITY]);
    const get = rendered.get;
    rendered.get = async (key: string) =>
      key === "privacy.md" ? ((await get("notes/n-activity.md")) as Awaited<ReturnType<typeof get>>) : get(key);
    expect(await hasExistingContext(rendered, { ownKeys })).toBe(false);
    expect(await hasExistingContext(rendered)).toBe(true);

    const real = keyedStore([ACTIVITY, "privacy.md"]);
    const seen: string[] = [];
    expect(await hasExistingContext(real, { ownKeys, witness: (what) => seen.push(what) })).toBe(true);
    expect(seen[0]).toBe("privacy.md");
  });
});
