/**
 * The first notes of a workspace whose layout was laid while it was on its object already: until the fix of 2027-01-01
 * their texts went to its bucket and never to its object, where every reader looks. Each the object lacks is copied
 * there from the bucket; one it holds is left as it is, and nothing is ever deleted. Run once for each workspace
 * (`workspaceObjectsMove.sweep`).
 *
 * TEMPORARY: out with `missedTexts.ts`, which says when.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { storeForBinding } from "../../../../mcp/src/store/factory.js";
import { managedEncryptionOption } from "../managedEncryptionFns/storeOption";
import { objectFileKeys } from "../nodes/objectFacts";
import { consoleWorkspaceRouting } from "../rowWatch/consoleRouting";

const AT_ONCE = 6;
/** A workspace with no more notes than this has every one looked at; a larger one only those a layout is made of. */
const SMALL = 200;
const LAID = /(^|\/)(index|about|Start here)\.md$/;
type Looked = { head(key: string): Promise<unknown> };

/** Throws where a text in the bucket did not land in the object, so the workspace is looked at again. */
export async function fillFirstTexts(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<void> {
  const credential = await ctx.runAction(internal.functions.storage.getBindingForGateway, { workspaceId });
  if (credential === null) throw new Error("the workspace's storage cannot be opened");
  const [managedEncryption, routing, files] = await Promise.all([
    managedEncryptionOption(ctx, workspaceId),
    consoleWorkspaceRouting(ctx, workspaceId, { caller: "born" }),
    objectFileKeys(ctx, workspaceId, [""]),
  ]);
  const store = storeForBinding(routing.credential(credential), undefined, { managedEncryption, ...routing.options }) as unknown as Looked;
  // With no word that the object holds everything, a text it lacks is read from the bucket and copied in. The store
  // names each one the bucket had, whether or not the copy landed.
  const inBucket = new Set<unknown>();
  const filling = storeForBinding({ ...routing.credential(credential), notesBackfilledAt: undefined }, undefined, {
    managedEncryption,
    ...routing.options,
    log: (event: string, fields: { key?: unknown }) => void (event === "workspace_note_copied_on_read" && inBucket.add(fields.key)),
  }) as unknown as Looked;
  const notes = [...files].filter(([, key]) => key?.startsWith("notes/") === true);
  const keys = (notes.length > SMALL ? notes.filter(([path]) => LAID.test(path)) : notes).map(([, key]) => key!);
  const count = { looked: keys.length, filled: 0, absent: 0, refused: 0 };
  const worker = async () => {
    for (let key = keys.pop(); key !== undefined; key = keys.pop()) {
      if ((await store.head(key)) !== null) continue;
      const landed = (await filling.head(key)) !== null;
      count[landed ? "filled" : inBucket.has(key) ? "refused" : "absent"] += 1;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  console.log(JSON.stringify({ event: "first_texts_filled", workspaceId, ...count }));
  if (count.refused > 0) throw new Error("a first note's text did not land in the object");
}
