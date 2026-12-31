/**
 * How a person who is not a member of the pinned workspace (`@context-lc`, which every account may read) is let in at
 * the gateway: with their own workspace's grant, and the pinned workspace named in the address. A grant is minted for
 * members alone, and the gateway already reaches the pin for every connection (`session.workspaces`, their `reach`).
 *
 * Found out only when the mint says "no such workspace", so nobody else's read waits on the list, then remembered for
 * this client. Everything it leads to is still judged by the gateway for this reader.
 */

import { isNotMember } from "../../offline/folderTransport";
import type { MyWorkspace } from "./readRoute";

type Refresh = false | { rejected: string };
export type Mint = (workspaceId: string, refresh: Refresh) => Promise<string>;
export type ReadAddress = { slug: string | null; token: (refresh: Refresh) => Promise<string> };
/** `key` is the client a found reach is remembered for. */
export type ReachDeps = { key: object | null | undefined; mint: Mint; workspaces: () => Promise<MyWorkspace[]> };
type Reach = { workspaceId: string; slug: string; through: string };

const held = new WeakMap<object, Reach>();

export async function throughReach<T>(
  deps: ReachDeps,
  at: { workspaceId: string; slug: string | null },
  read: (address: ReadAddress) => Promise<T>,
): Promise<T> {
  const by = (reach: Reach) => read({ slug: reach.slug, token: (refresh) => deps.mint(reach.through, refresh) });
  const known = deps.key ? held.get(deps.key) : undefined;
  if (known?.workspaceId === at.workspaceId) {
    try {
      return await by(known);
    } catch (error) {
      if (!isNotMember(error)) throw error;
      // Somebody else has signed in since.
      held.delete(deps.key!);
    }
  }
  try {
    return await read({ slug: at.slug, token: (refresh) => deps.mint(at.workspaceId, refresh) });
  } catch (error) {
    if (!isNotMember(error)) throw error;
    const all = await deps.workspaces().catch(() => []);
    const pin = all.find((one) => one.workspaceId === at.workspaceId && one.pinned === true);
    const own = all.find((one) => one.pinned !== true && one.kind === "personal") ?? all.find((one) => one.pinned !== true);
    if (pin === undefined || own === undefined) throw error;
    const reach = { workspaceId: pin.workspaceId, slug: pin.slug, through: own.workspaceId };
    if (deps.key) held.set(deps.key, reach);
    return await by(reach);
  }
}
