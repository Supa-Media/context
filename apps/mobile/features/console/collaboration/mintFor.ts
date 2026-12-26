import { OtherAccountError } from "../../offline/account";
import { maySend } from "../../offline/filed";
import type { KeyValueStore } from "../../offline/memory";
import type { CollaborationTransport } from "./durable";

export async function mintFor(store: KeyValueStore, transport: CollaborationTransport, rejected?: string): Promise<string> {
  if (!maySend(store)) throw new OtherAccountError();
  const token = await transport.mint(rejected);
  if (!maySend(store)) throw new OtherAccountError();
  return token;
}
