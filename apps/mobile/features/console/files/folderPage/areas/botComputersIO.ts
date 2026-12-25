/**
 * The computers of a bot's workspace, for its card's Computer row: the same list the Computers panel reads
 * (`withGatewayMachines`, `/machines/app/list`), on the console grant. Read only: nothing here pairs a computer or
 * changes one, which is the Computers panel's to do.
 */

import { gatewaySource } from "../../../../tex/page/texPageSource";
import { withGatewayMachines } from "../../../../tex/page/texMachineSource";
import type { RunComputer } from "./botComputers";

type Token = (refresh: false | { rejected: string }) => Promise<string>;

/** Reads the workspace's computers, or null where they couldn't be read (or this gateway has none to offer). */
export function computersReader(endpoint: string, workspaceId: string, token: Token): () => Promise<readonly RunComputer[] | null> {
  const mint = (refresh: boolean | { rejected: string }) => token(refresh === true ? false : refresh);
  const source = withGatewayMachines(gatewaySource({ endpoint, handle: "", token: mint }), {
    endpoint,
    workspaceId,
    token: mint,
    // No code is looked up or answered from a bot's card.
    pairingCode: () => null,
    pairing: { find: async () => null, answer: async () => false },
  });
  return async () => {
    const read = await source.machines("me").catch(() => null);
    return read !== null && read.kind === "ok" ? read.value.machines : null;
  };
}
