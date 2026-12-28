/**
 * What the Computers panel asks of its source: the list, one action, and one
 * look at a typed pairing code. The panel is drawn from this, so a test or the
 * offline fixture hands it fakes (`ComputersList.tsx`).
 */

import type { Read, TexPageSource } from "../../tex/page/texPageSource";
import type { MachineAction, MachinesPage, Pairing } from "../../tex/page/texMachineTypes";
import { sameCode } from "./computersFormat";

export interface ComputersActions {
  /** The person's own workspace's computers. `notYours` where the gateway has none to offer. */
  machines(): Promise<Read<MachinesPage>>;
  act(action: MachineAction): Promise<{ ok: boolean; error?: string }>;
  /**
   * The computer waiting behind a typed code, or null. Each look spends one of
   * the person's limited attempts, so the panel calls this once, on submit,
   * never while the code is being typed.
   */
  findPairing(code: string): Promise<Pairing | null>;
}

/**
 * The panel's actions on the Tex page's own source (`withGatewayMachines`, or
 * the fixture's), for the person's own chat. `setCode` hands the typed code to
 * the source, which looks it up once per code (`texMachineSource.ts`) however
 * often the list is read after.
 */
export function computersActionsOf(source: Pick<TexPageSource, "machines" | "act">, setCode: (code: string | null) => void): ComputersActions {
  return {
    machines: () => source.machines("me"),
    async act(action) {
      const result = await source.act("me", action);
      // An answered code is done with: the list reads go back to carrying none.
      if (action.type === "machine.pair" && result.ok) setCode(null);
      return result;
    },
    async findPairing(code) {
      setCode(code);
      const read = await source.machines("me");
      const pairing = read.kind === "ok" ? read.value.pairing : null;
      if (pairing !== null && sameCode(pairing.code, code)) return pairing;
      setCode(null);
      return null;
    },
  };
}
