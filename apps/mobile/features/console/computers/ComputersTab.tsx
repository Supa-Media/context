import { useMemo, useRef } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { gatewaySource } from "../../tex/page/texPageSource";
import { withGatewayMachines } from "../../tex/page/texMachineSource";
import { placeHref } from "../../tex/page/texPlace";
import { useThisMac } from "../../tex/page/useThisMac";
import { useFlagWhereConnected } from "../../flags/useFlag";
import { ComputersList } from "./ComputersList";
import { computersActionsOf } from "./computersActions";
import { DEDICATED_COMPUTERS_FLAG } from "./dedicatedComputersFlag";

/** The person's own personal workspace, whose computers the panel lists: its id, its handle and the gateway. */
export interface ComputersTarget {
  workspaceId: string;
  handle: string;
  endpoint: string;
  /** The shared workspace these computers work for; absent on the person's own personal one. */
  sharedName?: string;
  /** Go to an address in the app: a computer's full page, behind "All settings". */
  open: (href: string) => void;
}

/**
 * The right panel's Computers tab, live: the same source the Tex page's
 * machine screens read (`withGatewayMachines`), on the console grant, with
 * pairing answered in the control plane. Only the list and its actions are
 * asked for, never the whole Tex page. The panel is unmounted while another
 * tab shows or the rail is folded, so its gentle re-read stops with it.
 */
export function ComputersTab({ workspaceId, handle, endpoint, sharedName, open }: ComputersTarget) {
  const styles = useThemedStyles(makeStyles);
  // Through a ref: the minter changes identity when the sign-in token is refreshed, and the source should not.
  const mint = useConsoleGrant();
  const minting = useRef(mint);
  minting.current = mint;
  const findPairing = useAction(api.functions.texMachines.pendingTexMachinePairing);
  const approvePairing = useAction(api.functions.texMachines.approveTexMachinePairing);
  const declinePairing = useAction(api.functions.texMachines.declineTexMachinePairing);
  const pairingCalls = useRef({ findPairing, approvePairing, declinePairing });
  pairingCalls.current = { findPairing, approvePairing, declinePairing };
  // The code the person typed on Add, handed to the source, which looks it up once.
  const pairingCode = useRef<string | null>(null);
  const thisMac = useThisMac();
  const offerKept = useFlagWhereConnected(DEDICATED_COMPUTERS_FLAG);

  const actions = useMemo(() => {
    const token = async (refresh: boolean | { rejected: string }) => (await minting.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken;
    const source = withGatewayMachines(gatewaySource({ endpoint, handle, token }), {
      endpoint,
      workspaceId,
      token,
      selfHandle: handle,
      pairingCode: () => pairingCode.current,
      pairing: {
        find: (code) => pairingCalls.current.findPairing({ code }),
        answer: async (code, approve) => {
          if (approve) await pairingCalls.current.approvePairing({ code, workspaceId: workspaceId as Id<"workspaces"> });
          else await pairingCalls.current.declinePairing({ code });
          return true;
        },
      },
    });
    return computersActionsOf(source, (code) => {
      pairingCode.current = code;
    });
  }, [endpoint, handle, workspaceId]);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.body} testID="aside-computers-scroll">
      <ComputersList
        key={workspaceId}
        actions={actions}
        // The Mac app's switch and a computer's full page are both the personal workspace's.
        thisMac={sharedName === undefined ? thisMac : null}
        offerKept={offerKept}
        {...(sharedName === undefined ? { onOpenSettings: (machine: string) => open(placeHref(handle, { chat: "me", view: "machine", machine }, [])) } : { sharedName })}
      />
    </ScrollView>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    scroll: { flex: 1 },
    body: { paddingHorizontal: space.x4, paddingTop: space.x2, paddingBottom: space.x4 },
  });
