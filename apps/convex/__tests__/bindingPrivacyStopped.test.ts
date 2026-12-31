/**
 * `/gateway/binding`'s privacy rules once Convex's copy of the tree has stopped (SUPA-93, order step 1 in
 * `projects/off-convex/server-readers.md`): `nodesPrivacy.authority` with `failWhenCopyStopped` is the plain answer while the copy is kept, and
 * `null` for a workspace on its object whose copy has stopped, so the route sends no `privacy` and the gateway fails closed.
 *
 * SABOTAGE (temporary local edit, reverted): drop the `copyStale` check in `authority` → "stopped" fails; make it
 * return null always → "kept" fails.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { copyTree } from "./fixtures.helpers";
import { putOnObject } from "./treeCopyStop.helpers";
import { fixture } from "./website.helpers";

async function ask(f: Awaited<ReturnType<typeof fixture>>) {
  const plain = await f.t.query(internal.functions.nodesPrivacy.authority, { workspaceId: f.workspaceId });
  const bound = await f.t
    .query(internal.functions.nodesPrivacy.authority, { workspaceId: f.workspaceId, failWhenCopyStopped: true })
    .catch(() => null);
  return { bound, plain };
}

describe("authority failWhenCopyStopped", { timeout: 60_000 }, () => {
  test("not on the object: answers exactly what authority does", async () => {
    const f = await fixture();
    await copyTree(f.t, f.workspaceId);
    const a = await ask(f);
    expect(a.bound).toEqual(a.plain);
  });

  test("on the object, no rules are sent (fail closed), authority itself is unchanged", async () => {
    const f = await fixture();
    await copyTree(f.t, f.workspaceId);
    await putOnObject(f.t, f.workspaceId);
    const a = await ask(f);
    expect(a.bound).toBeNull();
    expect(a.plain).not.toBeNull();
  });
});
