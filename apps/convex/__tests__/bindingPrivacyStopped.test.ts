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
import { putOnObject, stopTreeCopy } from "./treeCopyStop.helpers";
import { fixture } from "./website.helpers";

async function ask(f: Awaited<ReturnType<typeof fixture>>) {
  const plain = await f.t.query(internal.functions.nodesPrivacy.authority, { workspaceId: f.workspaceId });
  const bound = await f.t
    .query(internal.functions.nodesPrivacy.authority, { workspaceId: f.workspaceId, failWhenCopyStopped: true })
    .catch(() => null);
  return { bound, plain };
}

describe("authority failWhenCopyStopped", { timeout: 60_000 }, () => {
  test("kept: flag off, or not on the object, answers exactly what authority does", async () => {
    const f = await fixture();
    await copyTree(f.t, f.workspaceId);
    const a = await ask(f);
    expect(a.bound).toEqual(a.plain);
    await putOnObject(f.t, f.workspaceId);
    const b = await ask(f);
    expect(b.bound).toEqual(b.plain);
    const g = await fixture();
    await copyTree(g.t, g.workspaceId);
    await stopTreeCopy(g.t);
    const c = await ask(g);
    expect(c.bound).toEqual(c.plain);
  });

  test("stopped: on the object with the copy stopped, no rules are sent (fail closed), authority itself is unchanged", async () => {
    const f = await fixture();
    await copyTree(f.t, f.workspaceId);
    await putOnObject(f.t, f.workspaceId);
    await stopTreeCopy(f.t);
    const a = await ask(f);
    expect(a.bound).toBeNull();
    expect(a.plain).not.toBeNull();
  });
});
