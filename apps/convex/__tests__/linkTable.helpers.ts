import { isFactNote } from "../functions/lib/nodes/facts";
import { attachLinkTable } from "../functions/lib/nodes/linkTable";
import type { FileStore } from "../functions/lib/fileOps";
import { factsOfText } from "./factsStandIn.helpers";
import type { MemoryStore } from "./storeStub.helpers";

/** Every note's links, read by the very parser the workspace's object runs, attached as the map's table. */
export async function withLinkTable<T extends MemoryStore & FileStore>(store: T): Promise<T> {
  const listing = await store.list({ limit: 100_000 });
  const paths = (listing.objects as { key: string }[]).map((object) => object.key).filter(isFactNote);
  const links: string[][] = [];
  for (const path of paths) {
    const object = await store.get(path);
    if (object) for (const [kind, target] of factsOfText(path, await object.text()).links) links.push([path, kind!, target!]);
  }
  attachLinkTable(store, { unparsed: 0, read: async () => ({ paths, links }) });
  return store;
}
