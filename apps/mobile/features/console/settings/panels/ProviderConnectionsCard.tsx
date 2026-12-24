import { useState } from "react";
import { Linking } from "react-native";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { browserCompletionStore, connectHref, failureMessage, rememberCompletionSecret } from "../../../connect/connectFlow";
import { leaveForConsent } from "../../../connect/leaveForConsent";
import { consoleOrigin } from "../../files/shareOrigin";
import { useArming } from "../../useArming";
import { RowButton, RowControls, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { logoFor } from "../rows/appLogos";

type AppRow = FunctionReturnType<typeof api.functions.connectionSettings.myApps>[number];

/**
 * "Apps Tex uses" (`docs/decisions/connectors.md`): every app Tex reaches
 * through its own connection, and where this person stands in each. Connect
 * mints the same one-use link Tex would text and goes straight on to the
 * app's consent screen, so connecting needs no text. It avoids `expo-router`
 * on purpose: this card mounts in render suites that mock no router.
 * Draws nothing while loading, or for a workspace that connects nothing (a
 * shared one, or one they don't own). The token never reaches this list.
 */
export function ProviderConnectionsCard({ workspaceId }: { workspaceId: string }) {
  const { isAuthenticated } = useConvexAuth();
  const rows = useQuery(
    api.functions.connectionSettings.myApps,
    isAuthenticated ? { workspaceId: workspaceId as Id<"workspaces"> } : "skip",
  );
  if (rows === undefined || rows.length === 0) return null;
  return (
    <SettingsGroup title="Apps Tex uses" aside="Asks before posting" testID="provider-connections">
      {rows.map((row) => (
        <AppLine key={row.app} row={row} workspaceId={workspaceId} />
      ))}
    </SettingsGroup>
  );
}

function AppLine({ row, workspaceId }: { row: AppRow; workspaceId: string }) {
  const mint = useAction(api.functions.connectionSettings.startAppConnect);
  const start = useAction(api.functions.connections.startProviderConnect);
  const disconnect = useMutation(api.functions.connections.disconnectConnection);
  const [failure, setFailure] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const arming = useArming(async () => {
    if (row.connectionId === undefined) return;
    setFailure(null);
    try {
      await disconnect({ connectionId: row.connectionId });
    } catch (error) {
      setFailure(failureMessage(error));
    }
  });
  const connect = async () => {
    setFailure(null);
    setOpening(true);
    try {
      // The same steps as the link Tex texts, without the stop on its page: this is already the person, signed in, pressing Connect.
      const { token } = await mint({ workspaceId: workspaceId as Id<"workspaces">, provider: row.app });
      const store = browserCompletionStore();
      if (store === null) {
        // The phone app has no browser tab for the app's callback to land in, so it opens the link Tex would text, in the browser.
        await Linking.openURL(`${consoleOrigin()}${connectHref(row.app, token)}`);
        return;
      }
      const { authorizeUrl, completionSecret } = await start({ token });
      if (!rememberCompletionSecret(row.app, completionSecret, store)) {
        setFailure("This browser could not keep the connection secret. Try again.");
        return;
      }
      leaveForConsent(authorizeUrl);
    } catch (error) {
      setFailure(failureMessage(error));
    } finally {
      setOpening(false);
    }
  };
  const connected = row.state === "connected" || row.state === "reconnect";
  const state = row.state === "reconnect" ? "Reconnect needed" : connected ? "Connected" : "Not connected";
  const logo = logoFor(row.app);

  return (
    <>
      <SettingsRow
        {...(logo === undefined ? { icon: "link" as const } : { logo })}
        title={row.name}
        value={connected && row.account ? `${state} · ${row.account}` : state}
        testID={`provider-connection-${row.app}`}
        control={
          <RowControls>
            {row.state === "not_connected" || row.state === "reconnect" ? (
              <RowButton
                label={opening ? "Opening" : row.state === "reconnect" ? "Reconnect" : "Connect"}
                disabled={opening}
                accessibilityLabel={`${row.state === "reconnect" ? "Reconnect" : "Connect"} ${row.name}`}
                onPress={() => void connect()}
                testID={`provider-connection-connect-${row.app}`}
              />
            ) : null}
            {connected && row.connectionId !== undefined ? (
              <RowButton
                label={arming.stage === "armed" ? "Confirm" : arming.stage === "working" ? "Removing" : "Remove"}
                confirm={arming.stage !== "idle"}
                disabled={arming.stage === "working"}
                accessibilityLabel={`${arming.stage === "armed" ? "Confirm: disconnect" : "Disconnect"} ${row.name}`}
                onPress={arming.press}
                testID={`provider-connection-disconnect-${row.app}`}
              />
            ) : null}
          </RowControls>
        }
      />
      {failure === null ? null : <RowProblem>{failure}</RowProblem>}
    </>
  );
}
